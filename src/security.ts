import { constants as fsConstants } from "node:fs";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { DevContextError, EXIT, MAX_SOURCE_BYTES } from "./types.js";

export const ALLOWED_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
]);

const REFUSED_SEGMENTS = new Set([
  ".git",
  ".hg",
  ".svn",
  "node_modules",
  ".ssh",
  ".aws",
  ".gnupg",
  ".gcloud",
  ".azure",
  ".devcontext",
  ".next",
  "dist",
  "build",
  "coverage",
]);

const REFUSED_BASENAME_EXACT = new Set([
  ".env",
  ".npmrc",
  ".pypirc",
  ".netrc",
  ".git-credentials",
  ".htpasswd",
  ".pgpass",
  "id_rsa",
  "id_dsa",
  "id_ecdsa",
  "id_ed25519",
  "credentials.json",
  "secrets.json",
  "secret.json",
  "secrets.yaml",
  "secrets.yml",
  "token.json",
  "tokens.json",
  "package.json",
  "package-lock.json",
  "pnpm-lock.yaml",
  "yarn.lock",
  "tsconfig.json",
  "eslint.config.mjs",
  "eslint.config.js",
  "eslint.config.cjs",
]);

const REFUSED_EXTENSIONS = new Set([
  ".pem",
  ".key",
  ".p12",
  ".pfx",
  ".jks",
  ".keystore",
  ".kdbx",
  ".ovpn",
  ".ppk",
  ".env",
  ".json",
  ".yaml",
  ".yml",
  ".toml",
  ".ini",
  ".cfg",
  ".conf",
  ".sh",
  ".ps1",
  ".bat",
  ".cmd",
]);

const WINDOWS_RESERVED_NAMES = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;

const IDENTIFIER_PATTERN = /^[A-Za-z_$][A-Za-z0-9_$]{0,63}$/;

export function isValidIdentifier(name: string): boolean {
  return IDENTIFIER_PATTERN.test(name);
}

export function normalizePosixRel(input: string): string {
  return input.replace(/\\/g, "/");
}

/**
 * Strips/escapes ANSI sequences, C0/C1 control characters, and Unicode bidi overrides
 * so untrusted filenames, comments, or paths cannot spoof terminal output.
 */
export function escapeTerminal(input: string): string {
  let out = "";
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    // C0 controls (except space) and DEL and C1 controls
    if (code < 0x20 || (code >= 0x7f && code <= 0x9f)) {
      if (code === 0x0a) {
        out += "\\n";
      } else if (code === 0x0d) {
        out += "\\r";
      } else if (code === 0x09) {
        out += "\\t";
      } else {
        out += `\\x${code.toString(16).padStart(2, "0")}`;
      }
      continue;
    }
    // Bidi control characters (Trojan Source defense)
    if (
      (code >= 0x202a && code <= 0x202e) ||
      (code >= 0x2066 && code <= 0x2069) ||
      code === 0x200e ||
      code === 0x200f
    ) {
      out += `\\u${code.toString(16).padStart(4, "0")}`;
      continue;
    }
    out += input[i] ?? "";
  }
  return out;
}

const SECRET_RULES: { label: string; pattern: RegExp }[] = [
  {
    label: "private-key",
    pattern: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/g,
  },
  { label: "aws-key", pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { label: "github-token", pattern: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g },
  { label: "github-pat", pattern: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g },
  { label: "api-key-sk", pattern: /\bsk-[A-Za-z0-9_-]{20,}\b/g },
  { label: "slack-token", pattern: /\bxox[baprs]-[A-Za-z0-9-]{16,}\b/g },
  { label: "google-key", pattern: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { label: "synthetic-marker", pattern: /\bDEVCTX_SECRET_[A-Za-z0-9_-]{4,}\b/g },
  {
    label: "url-creds",
    pattern:
      /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|https?):\/\/[^/\s:@]+:[^/\s@]{4,}@/gi,
  },
  {
    label: "credential-assignment",
    pattern:
      /\b(?:password|passwd|api[_-]?key|secret[_-]?key|access[_-]?token|auth[_-]?token|client[_-]?secret)\s*[:=]\s*["'][^"'\r\n]{8,}["']/gi,
  },
];

export function hasSecretLikeContent(text: string): boolean {
  for (const rule of SECRET_RULES) {
    rule.pattern.lastIndex = 0;
    if (rule.pattern.test(text)) {
      return true;
    }
  }
  return false;
}

export function redactSensitiveText(text: string): string {
  let result = text;
  for (const rule of SECRET_RULES) {
    rule.pattern.lastIndex = 0;
    if (rule.label === "credential-assignment") {
      result = result.replace(rule.pattern, (m) => {
        const idx = m.search(/[:=]/);
        return idx === -1 ? "[REDACTED]" : `${m.slice(0, idx + 1)} "[REDACTED]"`;
      });
    } else if (rule.label === "url-creds") {
      result = result.replace(rule.pattern, (m) => {
        const proto = m.indexOf("://");
        const colon = m.indexOf(":", proto + 3);
        return `${m.slice(0, colon + 1)}[REDACTED]@`;
      });
    } else {
      result = result.replace(rule.pattern, `[REDACTED:${rule.label}]`);
    }
  }
  return result;
}

export interface ProjectRootInfo {
  realPath: string;
  dev: bigint;
  ino: bigint;
}

export async function validateProjectRoot(inputDir: string): Promise<ProjectRootInfo> {
  if (inputDir.includes("\0")) {
    throw new DevContextError(
      "INVALID_PATH",
      "Project path contains a null byte.",
      EXIT.INVALID_USAGE,
    );
  }
  const abs = path.resolve(inputDir);
  let lstat;
  try {
    lstat = await fs.lstat(abs, { bigint: true });
  } catch {
    throw new DevContextError(
      "FILE_MISSING",
      `Project directory does not exist or cannot be accessed: ${escapeTerminal(abs)}`,
      EXIT.INCOMPLETE_OR_SAFETY,
    );
  }
  if (lstat.isSymbolicLink()) {
    throw new DevContextError(
      "SYMLINK_REFUSED",
      "Refusing to bind a symbolic link or junction as project root.",
      EXIT.INCOMPLETE_OR_SAFETY,
    );
  }
  if (!lstat.isDirectory()) {
    throw new DevContextError(
      "INVALID_PATH",
      "Project path must be a regular directory.",
      EXIT.INVALID_USAGE,
    );
  }
  const realPath = await fs.realpath(abs);
  const realStat = await fs.lstat(realPath, { bigint: true });
  return {
    realPath,
    dev: realStat.dev,
    ino: realStat.ino,
  };
}

export function isPathStrictlyInside(rootReal: string, candidate: string): boolean {
  const rel = path.relative(rootReal, candidate);
  if (rel === "") {
    return false;
  }
  return !rel.startsWith("..") && !path.isAbsolute(rel);
}

/**
 * Validates a developer-supplied relative source path strictly:
 * - rejects absolute POSIX/Windows/UNC/drive-relative paths
 * - rejects `..` traversal, null bytes, control chars, Windows ADS (`:`), reserved device names, trailing dots/spaces
 * - enforces small source extension allowlist and secret/config denylist
 */
export function validateRelativeSourceSyntax(rawPath: string): string {
  if (rawPath.length === 0 || rawPath.length > 260) {
    throw new DevContextError(
      "INVALID_PATH",
      "Relative file path must be between 1 and 260 characters.",
      EXIT.INVALID_USAGE,
    );
  }
  for (let i = 0; i < rawPath.length; i += 1) {
    const code = rawPath.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) {
      throw new DevContextError(
        "INVALID_PATH",
        "Relative file path contains forbidden control characters.",
        EXIT.INVALID_USAGE,
      );
    }
  }
  // Reject POSIX root, Windows drive absolute/relative (`C:\`, `C:foo`), UNC (`\\server`), or alternate data streams (`:`)
  if (
    rawPath.startsWith("/") ||
    rawPath.startsWith("\\") ||
    /^[A-Za-z]:/.test(rawPath) ||
    rawPath.includes(":")
  ) {
    throw new DevContextError(
      "REFUSED_PATH",
      `Refusing absolute, drive-qualified, or stream path: ${escapeTerminal(rawPath)}`,
      EXIT.INCOMPLETE_OR_SAFETY,
    );
  }

  const posix = normalizePosixRel(rawPath).replace(/^\.\//, "");
  if (posix === "" || posix.endsWith("/") || posix.includes("//")) {
    throw new DevContextError(
      "INVALID_PATH",
      `Malformed relative source path: ${escapeTerminal(rawPath)}`,
      EXIT.INVALID_USAGE,
    );
  }

  const segments = posix.split("/");
  for (const seg of segments) {
    if (seg === "" || seg === "." || seg === "..") {
      throw new DevContextError(
        "REFUSED_PATH",
        `Refusing traversal or dot segment in path: ${escapeTerminal(rawPath)}`,
        EXIT.INCOMPLETE_OR_SAFETY,
      );
    }
    if (seg.endsWith(".") || seg.endsWith(" ")) {
      throw new DevContextError(
        "REFUSED_PATH",
        `Refusing Windows-ambiguous trailing dot/space in path segment: ${escapeTerminal(rawPath)}`,
        EXIT.INCOMPLETE_OR_SAFETY,
      );
    }
    if (WINDOWS_RESERVED_NAMES.test(seg)) {
      throw new DevContextError(
        "REFUSED_PATH",
        `Refusing reserved Windows device name in path: ${escapeTerminal(rawPath)}`,
        EXIT.INCOMPLETE_OR_SAFETY,
      );
    }
    const lowerSeg = seg.toLowerCase();
    if (REFUSED_SEGMENTS.has(lowerSeg)) {
      throw new DevContextError(
        "REFUSED_PATH",
        `Refusing restricted directory "${escapeTerminal(seg)}" in path.`,
        EXIT.INCOMPLETE_OR_SAFETY,
      );
    }
  }

  const base = (segments[segments.length - 1] ?? "").toLowerCase();
  if (
    REFUSED_BASENAME_EXACT.has(base) ||
    base.startsWith(".env") ||
    base.startsWith("service-account") ||
    base.includes("secret") ||
    base.includes("credential") ||
    base.startsWith("tsconfig.")
  ) {
    throw new DevContextError(
      "REFUSED_PATH",
      `Refusing sensitive or configuration file: ${escapeTerminal(posix)}`,
      EXIT.INCOMPLETE_OR_SAFETY,
    );
  }

  const ext = path.extname(base);
  if (REFUSED_EXTENSIONS.has(ext) || !ALLOWED_EXTENSIONS.has(ext)) {
    throw new DevContextError(
      "UNSUPPORTED_FILE",
      `File extension "${escapeTerminal(ext || "(none)")}" is not in the source allowlist (${Array.from(ALLOWED_EXTENSIONS).join(", ")}).`,
      EXIT.INCOMPLETE_OR_SAFETY,
    );
  }

  return posix;
}

export interface SafeFileRead {
  relPath: string;
  content: string;
  sizeBytes: number;
}

/**
 * Safely reads an explicitly selected regular source file strictly inside `projectRoot.realPath`:
 * - Checks every intermediate directory segment and final target with `lstat` to reject symlinks/junctions.
 * - Verifies `realpath` containment inside `projectRoot.realPath`.
 * - Opens with `O_NOFOLLOW` where available and confirms `handle.stat()` matches `lstat` dev/ino.
 * - Bounds read to `maxBytes` and rejects binary data (null bytes).
 */
export async function readSelectedSourceFile(
  projectRoot: ProjectRootInfo,
  rawRelPath: string,
  maxBytes = MAX_SOURCE_BYTES,
): Promise<SafeFileRead> {
  const relPath = validateRelativeSourceSyntax(rawRelPath);
  const segments = relPath.split("/");

  // Walk every segment from root via lstat to catch junctions/symlinks at any level.
  let current = projectRoot.realPath;
  let finalLstat;
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i] ?? "";
    current = path.join(current, seg);
    let st;
    try {
      st = await fs.lstat(current, { bigint: true });
    } catch {
      throw new DevContextError(
        "FILE_MISSING",
        `Selected file or parent directory does not exist: ${escapeTerminal(relPath)}`,
        EXIT.INCOMPLETE_OR_SAFETY,
      );
    }
    if (st.isSymbolicLink()) {
      throw new DevContextError(
        "SYMLINK_REFUSED",
        `Refusing symbolic link or junction at path segment: ${escapeTerminal(relPath)}`,
        EXIT.INCOMPLETE_OR_SAFETY,
      );
    }
    if (i < segments.length - 1 && !st.isDirectory()) {
      throw new DevContextError(
        "INVALID_PATH",
        `Intermediate path segment is not a directory: ${escapeTerminal(relPath)}`,
        EXIT.INCOMPLETE_OR_SAFETY,
      );
    }
    finalLstat = st;
  }

  if (!finalLstat || !finalLstat.isFile()) {
    throw new DevContextError(
      "REFUSED_PATH",
      `Selected path is not a regular file: ${escapeTerminal(relPath)}`,
      EXIT.INCOMPLETE_OR_SAFETY,
    );
  }

  const realTarget = await fs.realpath(current);
  if (!isPathStrictlyInside(projectRoot.realPath, realTarget)) {
    throw new DevContextError(
      "SYMLINK_REFUSED",
      `Resolved path escapes bound project root: ${escapeTerminal(relPath)}`,
      EXIT.INCOMPLETE_OR_SAFETY,
    );
  }

  if (finalLstat.size > BigInt(maxBytes)) {
    throw new DevContextError(
      "FILE_TOO_LARGE",
      `File exceeds maximum allowed size (${maxBytes} bytes): ${escapeTerminal(relPath)}`,
      EXIT.INCOMPLETE_OR_SAFETY,
    );
  }

  const noFollow =
    typeof (fsConstants as Record<string, number>).O_NOFOLLOW === "number"
      ? ((fsConstants as Record<string, number>).O_NOFOLLOW ?? 0)
      : 0;
  let handle: fs.FileHandle | undefined;
  try {
    handle = await fs.open(realTarget, fsConstants.O_RDONLY | noFollow);
    const fstat = await handle.stat({ bigint: true });
    if (!fstat.isFile() || fstat.dev !== finalLstat.dev || fstat.ino !== finalLstat.ino) {
      throw new DevContextError(
        "FILE_CHANGED_DURING_READ",
        `File identity changed during open: ${escapeTerminal(relPath)}`,
        EXIT.INCOMPLETE_OR_SAFETY,
      );
    }
    if (fstat.size > BigInt(maxBytes)) {
      throw new DevContextError(
        "FILE_TOO_LARGE",
        `File exceeds maximum allowed size (${maxBytes} bytes): ${escapeTerminal(relPath)}`,
        EXIT.INCOMPLETE_OR_SAFETY,
      );
    }

    const buf = Buffer.alloc(maxBytes + 1);
    const { bytesRead } = await handle.read(buf, 0, maxBytes + 1, 0);
    if (bytesRead > maxBytes) {
      throw new DevContextError(
        "FILE_TOO_LARGE",
        `File grew beyond maximum allowed size (${maxBytes} bytes) during read.`,
        EXIT.INCOMPLETE_OR_SAFETY,
      );
    }
    const slice = buf.subarray(0, bytesRead);
    if (slice.includes(0)) {
      throw new DevContextError(
        "BINARY_FILE",
        `Refusing binary file: ${escapeTerminal(relPath)}`,
        EXIT.INCOMPLETE_OR_SAFETY,
      );
    }
    return {
      relPath,
      content: slice.toString("utf8"),
      sizeBytes: bytesRead,
    };
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

/**
 * Resolves a `--before` / `--after` / `--baseline` argument strictly as a relative path inside the project.
 */
export async function readSelectedFileArg(
  projectRoot: ProjectRootInfo,
  fileArg: string,
  maxBytes = MAX_SOURCE_BYTES,
): Promise<SafeFileRead> {
  return readSelectedSourceFile(projectRoot, fileArg, maxBytes);
}
