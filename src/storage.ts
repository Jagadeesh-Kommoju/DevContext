import { randomBytes } from "node:crypto";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { generateHmacKey } from "./approval.js";
import { parseJsonStrict, validateStoreDocument } from "./schema.js";
import { DevContextError, EXIT, MAX_STATE_BYTES, STORE_SCHEMA_VERSION } from "./types.js";
import type { StoreDocument } from "./types.js";

const LOCK_TIMEOUT_MS = 3000;
const STALE_LOCK_AGE_MS = 30_000;

export function resolveStateDir(overrideDir?: string): string {
  const raw = overrideDir ?? process.env.DEVCONTEXT_STATE_DIR;
  if (raw !== undefined && raw !== "") {
    if (!path.isAbsolute(raw)) {
      throw new DevContextError(
        "INVALID_PATH",
        "DEVCONTEXT_STATE_DIR must be an absolute path.",
        EXIT.INVALID_USAGE,
      );
    }
    return path.resolve(raw);
  }

  if (process.platform === "win32") {
    const base = process.env.LOCALAPPDATA ?? path.join(os.homedir(), "AppData", "Local");
    return path.join(base, "DevContext");
  }
  if (process.platform === "darwin") {
    return path.join(os.homedir(), "Library", "Application Support", "DevContext");
  }
  const xdg = process.env.XDG_DATA_HOME ?? path.join(os.homedir(), ".local", "share");
  return path.join(xdg, "devcontext");
}

async function ensurePrivateDir(dir: string): Promise<void> {
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  const stat = await fs.lstat(dir);
  if (stat.isSymbolicLink() || !stat.isDirectory()) {
    throw new DevContextError(
      "SYMLINK_REFUSED",
      "State directory must be a regular directory, not a symbolic link.",
      EXIT.INCOMPLETE_OR_SAFETY,
    );
  }
  // Best-effort POSIX permission hardening (no-op ACL semantics on Windows; documented gap).
  if (process.platform !== "win32") {
    await fs.chmod(dir, 0o700).catch(() => undefined);
  }
}

export async function loadOrCreateHmacKey(
  stateDir: string,
  createIfMissing = true,
): Promise<Buffer | undefined> {
  const keyPath = path.join(stateDir, "hmac.key");
  try {
    const stat = await fs.lstat(keyPath);
    if (stat.isSymbolicLink() || !stat.isFile() || stat.size !== 32) {
      throw new DevContextError(
        "STATE_CORRUPT",
        "Per-user hmac.key is invalid or replaced by a symlink.",
        EXIT.INCOMPLETE_OR_SAFETY,
      );
    }
    return await fs.readFile(keyPath);
  } catch (error) {
    if (error instanceof DevContextError) {
      throw error;
    }
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "ENOENT") {
      throw new DevContextError(
        "IO_ERROR",
        "Cannot read per-user HMAC key.",
        EXIT.INCOMPLETE_OR_SAFETY,
      );
    }
  }

  if (!createIfMissing) {
    return undefined;
  }

  await ensurePrivateDir(stateDir);
  const key = generateHmacKey();
  const tmpPath = path.join(stateDir, `.hmac-tmp-${process.pid}-${randomBytes(4).toString("hex")}`);
  let handle: fs.FileHandle | undefined;
  try {
    handle = await fs.open(tmpPath, "wx", 0o600);
    await handle.writeFile(key);
    await handle.sync();
    await handle.close();
    handle = undefined;
    try {
      await fs.link(tmpPath, keyPath);
      await fs.unlink(tmpPath).catch(() => undefined);
      return key;
    } catch {
      // Another process may have created hmac.key concurrently.
      await fs.unlink(tmpPath).catch(() => undefined);
      return await fs.readFile(keyPath);
    }
  } catch (error) {
    await handle?.close().catch(() => undefined);
    await fs.unlink(tmpPath).catch(() => undefined);
    throw new DevContextError(
      "IO_ERROR",
      `Failed to initialize HMAC key: ${error instanceof Error ? error.message : String(error)}`,
      EXIT.INCOMPLETE_OR_SAFETY,
    );
  }
}

export function projectStoreFilePath(stateDir: string, projectBindingId: string): string {
  if (!/^[0-9a-f]{64}$/.test(projectBindingId)) {
    throw new DevContextError(
      "INVALID_SCHEMA",
      "Invalid projectBindingId.",
      EXIT.INCOMPLETE_OR_SAFETY,
    );
  }
  return path.join(stateDir, "projects", `${projectBindingId}.json`);
}

async function acquireLock(lockPath: string): Promise<fs.FileHandle> {
  const deadline = Date.now() + LOCK_TIMEOUT_MS;
  while (Date.now() < deadline) {
    try {
      const handle = await fs.open(lockPath, "wx", 0o600);
      await handle.writeFile(JSON.stringify({ pid: process.pid, at: Date.now() }), "utf8");
      return handle;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "EEXIST") {
        throw new DevContextError(
          "STATE_LOCKED",
          "Failed to acquire state lock.",
          EXIT.INCOMPLETE_OR_SAFETY,
        );
      }
      // Recover clearly stale lock files only.
      try {
        const raw = await fs.readFile(lockPath, "utf8");
        const parsed = JSON.parse(raw) as { at?: number };
        if (typeof parsed.at === "number" && Date.now() - parsed.at > STALE_LOCK_AGE_MS) {
          await fs.unlink(lockPath).catch(() => undefined);
          continue;
        }
      } catch {
        // Active writer or unreadable lock; wait and retry.
      }
      await new Promise((r) => setTimeout(r, 40));
    }
  }
  throw new DevContextError(
    "STATE_LOCKED",
    "State store is locked by another process. Retry after it finishes.",
    EXIT.INCOMPLETE_OR_SAFETY,
  );
}

export async function withStateLock<T>(stateDir: string, fn: () => Promise<T>): Promise<T> {
  await ensurePrivateDir(stateDir);
  const lockPath = path.join(stateDir, "state.lock");
  const handle = await acquireLock(lockPath);
  try {
    return await fn();
  } finally {
    await handle.close().catch(() => undefined);
    await fs.unlink(lockPath).catch(() => undefined);
  }
}

export async function readProjectStore(
  stateDir: string,
  projectBindingId: string,
): Promise<StoreDocument> {
  const filePath = projectStoreFilePath(stateDir, projectBindingId);
  let stat;
  try {
    stat = await fs.lstat(filePath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return {
        schemaVersion: STORE_SCHEMA_VERSION,
        projectBindingId,
        lessons: [],
      };
    }
    throw new DevContextError(
      "IO_ERROR",
      "Cannot stat project state file.",
      EXIT.INCOMPLETE_OR_SAFETY,
    );
  }
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new DevContextError(
      "SYMLINK_REFUSED",
      "Project state file must be a regular file.",
      EXIT.INCOMPLETE_OR_SAFETY,
    );
  }
  if (stat.size > MAX_STATE_BYTES) {
    throw new DevContextError(
      "STATE_CORRUPT",
      "Project state file exceeds size limit.",
      EXIT.INCOMPLETE_OR_SAFETY,
    );
  }

  const raw = await fs.readFile(filePath, "utf8");
  const parsed = parseJsonStrict(raw, "project state store");
  const doc = validateStoreDocument(parsed);
  if (doc.projectBindingId !== projectBindingId) {
    throw new DevContextError(
      "APPROVAL_INVALID",
      "State store projectBindingId does not match the bound project (possible copied state file).",
      EXIT.INCOMPLETE_OR_SAFETY,
    );
  }
  return doc;
}

export async function writeProjectStoreAtomic(
  stateDir: string,
  doc: StoreDocument,
): Promise<string> {
  const validated = validateStoreDocument(doc);
  const serialized = `${JSON.stringify(validated, null, 2)}\n`;
  if (Buffer.byteLength(serialized, "utf8") > MAX_STATE_BYTES) {
    throw new DevContextError(
      "STATE_CORRUPT",
      "Serialized state store exceeds maximum allowed size.",
      EXIT.INCOMPLETE_OR_SAFETY,
    );
  }

  const projectsDir = path.join(stateDir, "projects");
  await ensurePrivateDir(stateDir);
  await ensurePrivateDir(projectsDir);

  const target = projectStoreFilePath(stateDir, validated.projectBindingId);
  try {
    const existing = await fs.lstat(target);
    if (existing.isSymbolicLink()) {
      throw new DevContextError(
        "SYMLINK_REFUSED",
        "Refusing to overwrite symbolic link state file.",
        EXIT.INCOMPLETE_OR_SAFETY,
      );
    }
  } catch (error) {
    if (error instanceof DevContextError) {
      throw error;
    }
  }

  const tmp = path.join(projectsDir, `.tmp-${process.pid}-${randomBytes(6).toString("hex")}`);
  let handle: fs.FileHandle | undefined;
  try {
    handle = await fs.open(tmp, "wx", 0o600);
    await handle.writeFile(serialized, "utf8");
    await handle.sync();
    await handle.close();
    handle = undefined;

    for (let attempt = 1; attempt <= 4; attempt += 1) {
      try {
        await fs.rename(tmp, target);
        break;
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code;
        if ((code !== "EPERM" && code !== "EBUSY") || attempt === 4) {
          throw err;
        }
        await new Promise((r) => setTimeout(r, attempt * 25));
      }
    }
    return target;
  } catch (error) {
    await handle?.close().catch(() => undefined);
    await fs.unlink(tmp).catch(() => undefined);
    throw new DevContextError(
      "IO_ERROR",
      `Failed atomic state write: ${error instanceof Error ? error.message : String(error)}`,
      EXIT.INCOMPLETE_OR_SAFETY,
    );
  }
}

export async function deleteProjectStore(
  stateDir: string,
  projectBindingId: string,
): Promise<boolean> {
  const target = projectStoreFilePath(stateDir, projectBindingId);
  try {
    await fs.unlink(target);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return false;
    }
    throw new DevContextError(
      "IO_ERROR",
      "Failed to delete project store.",
      EXIT.INCOMPLETE_OR_SAFETY,
    );
  }
}

export async function deleteAllState(stateDir: string): Promise<boolean> {
  try {
    await fs.rm(stateDir, { recursive: true, force: true });
    return true;
  } catch {
    throw new DevContextError(
      "IO_ERROR",
      "Failed to remove state directory.",
      EXIT.INCOMPLETE_OR_SAFETY,
    );
  }
}
