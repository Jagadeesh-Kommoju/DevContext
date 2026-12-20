import { randomBytes } from "node:crypto";
import { constants as fsConstants } from "node:fs";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { DevContextError, throwIfAborted } from "./errors.js";

export const DEFAULT_MAX_FILE_BYTES = 1_048_576; // 1 MiB
const BINARY_SAMPLE_BYTES = 8192;

export function toPosixPath(filePath: string): string {
  return filePath.replace(/\\/g, "/");
}

export function normalizeRelPath(relPath: string): string {
  const posix = toPosixPath(relPath).replace(/^\.\//, "").replace(/\/+/g, "/");
  return posix.endsWith("/") && posix.length > 1 ? posix.slice(0, -1) : posix;
}

export function assertNoNullByte(input: string): void {
  if (input.includes("\0")) {
    throw new DevContextError("INVALID_PATH", "Path contains a null byte.", {
      suggestion: "Remove invalid characters from the file path.",
    });
  }
}

export function isPathInside(rootDir: string, candidatePath: string): boolean {
  const resolvedRoot = path.resolve(rootDir);
  const resolvedCandidate = path.resolve(candidatePath);
  const rel = path.relative(resolvedRoot, resolvedCandidate);
  if (rel === "") {
    return true;
  }
  return !rel.startsWith("..") && !path.isAbsolute(rel);
}

/**
 * Resolves a user- or repository-supplied path and verifies it stays strictly within `repoRoot`.
 * Also verifies existing path ancestors resolve inside `repoRootReal` when realpath is available.
 */
export async function resolveContainedPath(repoRoot: string, targetPath: string): Promise<string> {
  assertNoNullByte(targetPath);
  const resolvedRoot = path.resolve(repoRoot);
  const candidate = path.isAbsolute(targetPath)
    ? path.resolve(targetPath)
    : path.resolve(resolvedRoot, targetPath);

  if (!isPathInside(resolvedRoot, candidate)) {
    throw new DevContextError(
      "PATH_TRAVERSAL",
      `Refusing to access path outside repository root: ${targetPath}`,
      {
        suggestion: "Ensure all configured paths stay inside the repository root directory.",
      },
    );
  }

  let realRoot: string;
  try {
    realRoot = await fs.realpath(resolvedRoot);
  } catch (error) {
    throw new DevContextError(
      "INVALID_ROOT",
      `Repository root does not exist or cannot be accessed: ${resolvedRoot}`,
      { cause: error },
    );
  }

  // Walk upward until we find the deepest existing path to check symlink containment.
  let probe = candidate;
  const missingTail: string[] = [];
  while (!isPathInside(resolvedRoot, probe) ? false : probe !== resolvedRoot) {
    try {
      const realProbe = await fs.realpath(probe);
      if (!isPathInside(realRoot, realProbe)) {
        throw new DevContextError(
          "SYMLINK_ESCAPE",
          `Refusing to traverse symbolic link pointing outside repository root: ${targetPath}`,
          {
            suggestion: "Replace external symlinks with repository-local paths or ignore them.",
          },
        );
      }
      return path.resolve(realProbe, ...missingTail.reverse());
    } catch (error) {
      if (error instanceof DevContextError) {
        throw error;
      }
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "ENOENT") {
        missingTail.push(path.basename(probe));
        const parent = path.dirname(probe);
        if (parent === probe) {
          break;
        }
        probe = parent;
        continue;
      }
      // ELOOP or permission error: fail closed.
      throw new DevContextError(
        "UNSAFE_PATH",
        `Cannot safely resolve path: ${targetPath} (${code ?? "unknown error"})`,
        { cause: error },
      );
    }
  }

  const reconstructed = path.resolve(realRoot, ...missingTail.reverse());
  if (!isPathInside(realRoot, reconstructed)) {
    throw new DevContextError(
      "PATH_TRAVERSAL",
      `Resolved path escapes repository root: ${targetPath}`,
    );
  }
  return reconstructed;
}

export async function isPathSymlink(filePath: string): Promise<boolean> {
  try {
    const stat = await fs.lstat(filePath);
    return stat.isSymbolicLink();
  } catch {
    return false;
  }
}

export async function fileExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath, fsConstants.F_OK);
    return true;
  } catch {
    return false;
  }
}

export function isProbablyBinary(buffer: Buffer): boolean {
  const sampleLength = Math.min(buffer.length, BINARY_SAMPLE_BYTES);
  if (sampleLength === 0) {
    return false;
  }
  let suspiciousCount = 0;
  for (let i = 0; i < sampleLength; i += 1) {
    const byte = buffer[i];
    if (byte === 0) {
      return true;
    }
    if (byte !== undefined && byte < 32 && byte !== 9 && byte !== 10 && byte !== 13) {
      suspiciousCount += 1;
    }
  }
  return suspiciousCount / sampleLength > 0.1;
}

export type SafeReadResult =
  | { ok: true; content: string; sizeBytes: number }
  | {
      ok: false;
      reason: "missing" | "too-large" | "binary" | "not-file" | "symlink" | "unreadable";
      detail: string;
    };

export async function safeReadTextFile(
  repoRoot: string,
  targetPath: string,
  options?: { maxBytes?: number; allowSymlinkInsideRepo?: boolean },
): Promise<SafeReadResult> {
  const maxBytes = options?.maxBytes ?? DEFAULT_MAX_FILE_BYTES;
  let safePath: string;
  try {
    if (!options?.allowSymlinkInsideRepo) {
      const candidate = path.isAbsolute(targetPath)
        ? path.resolve(targetPath)
        : path.resolve(repoRoot, targetPath);
      if (isPathInside(repoRoot, candidate) && (await isPathSymlink(candidate))) {
        return { ok: false, reason: "symlink", detail: "Skipping symbolic link." };
      }
    }
    safePath = await resolveContainedPath(repoRoot, targetPath);
  } catch (error) {
    return {
      ok: false,
      reason: "unreadable",
      detail: error instanceof Error ? error.message : String(error),
    };
  }

  let stat;
  try {
    stat = await fs.stat(safePath);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") {
      return { ok: false, reason: "missing", detail: "File does not exist." };
    }
    return { ok: false, reason: "unreadable", detail: `Cannot stat file (${code ?? "error"}).` };
  }

  if (!stat.isFile()) {
    return { ok: false, reason: "not-file", detail: "Path is not a regular file." };
  }

  if (stat.size > maxBytes) {
    return {
      ok: false,
      reason: "too-large",
      detail: `File size ${stat.size} bytes exceeds limit of ${maxBytes} bytes.`,
    };
  }

  try {
    const buffer = await fs.readFile(safePath);
    if (buffer.length > maxBytes) {
      return {
        ok: false,
        reason: "too-large",
        detail: `File grew beyond limit of ${maxBytes} bytes during read.`,
      };
    }
    if (isProbablyBinary(buffer)) {
      return { ok: false, reason: "binary", detail: "File appears to be binary." };
    }
    return { ok: true, content: buffer.toString("utf8"), sizeBytes: buffer.length };
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return {
      ok: false,
      reason: "unreadable",
      detail: `Cannot read file (${code ?? "error"}).`,
    };
  }
}

export async function safeWriteFileAtomic(
  repoRoot: string,
  targetPath: string,
  content: string,
): Promise<string> {
  const candidate = path.isAbsolute(targetPath)
    ? path.resolve(targetPath)
    : path.resolve(repoRoot, targetPath);

  if (!isPathInside(repoRoot, candidate)) {
    throw new DevContextError(
      "PATH_TRAVERSAL",
      `Refusing to write outside repository root: ${targetPath}`,
    );
  }

  if (await isPathSymlink(candidate)) {
    throw new DevContextError(
      "SYMLINK_WRITE_REFUSED",
      `Refusing to overwrite symbolic link: ${targetPath}`,
      {
        suggestion: "Manage symbolic links manually or remove the symlink before running sync.",
      },
    );
  }

  const safePath = await resolveContainedPath(repoRoot, targetPath);
  const dir = path.dirname(safePath);
  await fs.mkdir(dir, { recursive: true });

  const tmpName = `.devcontext-tmp-${process.pid}-${randomBytes(6).toString("hex")}`;
  const tmpPath = path.join(dir, tmpName);

  let handle: fs.FileHandle | undefined;
  try {
    handle = await fs.open(tmpPath, "wx", 0o644);
    await handle.writeFile(content, "utf8");
    await handle.sync();
    await handle.close();
    handle = undefined;

    await renameWithRetry(tmpPath, safePath);
    return safePath;
  } catch (error) {
    if (handle !== undefined) {
      await handle.close().catch(() => undefined);
    }
    await fs.unlink(tmpPath).catch(() => undefined);
    throw new DevContextError("WRITE_FAILED", `Failed to write file safely: ${targetPath}`, {
      cause: error,
      suggestion: "Check directory permissions and available disk space, then retry.",
    });
  }
}

async function renameWithRetry(fromPath: string, toPath: string): Promise<void> {
  const maxAttempts = 4;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      await fs.rename(fromPath, toPath);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      const retryable = code === "EPERM" || code === "EBUSY" || code === "EACCES";
      if (!retryable || attempt === maxAttempts) {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, attempt * 25));
    }
  }
}

export async function safeReadJsonFile(
  repoRoot: string,
  targetPath: string,
  maxBytes = DEFAULT_MAX_FILE_BYTES,
): Promise<
  { ok: true; data: unknown; raw: string } | { ok: false; reason: string; detail: string }
> {
  const read = await safeReadTextFile(repoRoot, targetPath, { maxBytes });
  if (!read.ok) {
    return { ok: false, reason: read.reason, detail: read.detail };
  }
  try {
    const cleaned = read.content.replace(/^\uFEFF/, "");
    return { ok: true, data: JSON.parse(cleaned), raw: read.content };
  } catch (error) {
    return {
      ok: false,
      reason: "invalid-json",
      detail: error instanceof Error ? error.message : String(error),
    };
  }
}

export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
  signal?: AbortSignal,
): Promise<R[]> {
  if (items.length === 0) {
    return [];
  }
  const safeLimit = Math.max(1, Math.min(concurrency, items.length));
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  async function runWorker(): Promise<void> {
    while (true) {
      throwIfAborted(signal);
      const current = nextIndex;
      if (current >= items.length) {
        return;
      }
      nextIndex += 1;
      const item = items[current];
      if (item !== undefined) {
        results[current] = await worker(item, current);
      }
    }
  }

  await Promise.all(Array.from({ length: safeLimit }, () => runWorker()));
  return results;
}
