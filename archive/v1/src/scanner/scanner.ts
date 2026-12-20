import * as fs from "node:fs/promises";
import * as path from "node:path";
import { DEFAULT_CACHE_REL_PATH } from "../config/index.js";
import {
  DEFAULT_MAX_FILE_BYTES,
  isPathInside,
  isSensitivePath,
  mapWithConcurrency,
  normalizeRelPath,
  sha256,
  throwIfAborted,
} from "../utils/index.js";
import { SCAN_CACHE_VERSION, loadScanCache, saveScanCache } from "./cache.js";
import type { ScanCache, ScanCacheEntry } from "./cache.js";
import { loadIgnoreMatcher } from "./ignore.js";
import type { ScannedFile, ScanOptions, ScanResult, ScanWarning, SkipCounts } from "./types.js";

const DEFAULT_MAX_FILES = 100_000;
const DEFAULT_CONCURRENCY = 16;

const KNOWN_BINARY_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".ico",
  ".bmp",
  ".tiff",
  ".pdf",
  ".zip",
  ".tar",
  ".gz",
  ".7z",
  ".rar",
  ".wasm",
  ".exe",
  ".dll",
  ".so",
  ".dylib",
  ".bin",
  ".woff",
  ".woff2",
  ".ttf",
  ".otf",
  ".eot",
  ".mp3",
  ".wav",
  ".ogg",
  ".mp4",
  ".webm",
  ".mov",
  ".avi",
  ".sqlite",
  ".db",
  ".class",
  ".pyc",
]);

/** Files whose content hashes drive incremental context freshness & drift checks. */
const KEY_HASH_BASENAMES = new Set([
  "package.json",
  "package-lock.json",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "yarn.lock",
  "bun.lock",
  "bun.lockb",
  "tsconfig.json",
  "pyproject.toml",
  "requirements.txt",
  "go.mod",
  "Cargo.toml",
  "composer.json",
  "pubspec.yaml",
  "Dockerfile",
  "docker-compose.yml",
  "docker-compose.yaml",
  "compose.yml",
  "compose.yaml",
  "AGENTS.md",
  "AGENTS.override.md",
  "CLAUDE.md",
  "GEMINI.md",
  ".cursorrules",
  "copilot-instructions.md",
  "prisma.schema",
  "schema.prisma",
]);

function shouldHashFile(relPath: string, basename: string): boolean {
  if (KEY_HASH_BASENAMES.has(basename)) {
    return true;
  }
  const lower = relPath.toLowerCase();
  return (
    lower.endsWith(".instructions.md") ||
    lower.endsWith(".mdc") ||
    lower.startsWith(".claude/rules/") ||
    lower.startsWith(".agents/rules/") ||
    lower.startsWith(".agent/rules/") ||
    lower.startsWith(".github/workflows/") ||
    (basename.startsWith("tsconfig.") && basename.endsWith(".json")) ||
    basename.startsWith("vite.config.") ||
    basename.startsWith("next.config.") ||
    basename.startsWith("eslint.config.") ||
    basename.startsWith("vitest.config.") ||
    basename.startsWith("jest.config.") ||
    basename.startsWith("drizzle.config.")
  );
}

interface PendingFile {
  relPath: string;
  fullPath: string;
  basename: string;
  extension: string;
}

export async function scanRepository(
  repoRootInput: string,
  options: ScanOptions = {},
): Promise<ScanResult> {
  const startedAt = Date.now();
  const repoRoot = path.resolve(repoRootInput);
  const realRoot = await fs.realpath(repoRoot);
  const maxFileBytes = options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES;
  const maxFiles = options.maxFiles ?? DEFAULT_MAX_FILES;
  const concurrency = options.concurrency ?? DEFAULT_CONCURRENCY;
  const incremental = options.incremental ?? false;
  const cacheRelPath = options.cacheRelPath ?? DEFAULT_CACHE_REL_PATH;

  throwIfAborted(options.signal);

  const ignoreMatcher = await loadIgnoreMatcher(repoRoot, options.extraIgnore);
  const previousCache: ScanCache | undefined = incremental
    ? await loadScanCache(repoRoot, cacheRelPath)
    : undefined;

  const skipped: SkipCounts = {
    ignored: 0,
    sensitive: 0,
    symlink: 0,
    symlinkLoop: 0,
    symlinkEscape: 0,
    binary: 0,
    tooLarge: 0,
    unreadable: 0,
    limitReached: false,
  };
  const warnings: ScanWarning[] = [];
  const directories: string[] = [];
  const pendingFiles: PendingFile[] = [];
  const visitedDirs = new Set<string>([realRoot]);

  // Iterative DFS prevents call-stack overflow on deeply nested repositories.
  const dirStack: { absDir: string; relDir: string }[] = [{ absDir: realRoot, relDir: "" }];

  while (dirStack.length > 0) {
    throwIfAborted(options.signal);
    const current = dirStack.pop();
    if (!current) {
      break;
    }

    let entries;
    try {
      entries = await fs.readdir(current.absDir, { withFileTypes: true });
    } catch (error) {
      skipped.unreadable += 1;
      warnings.push({
        path: current.relDir || ".",
        reason: "unreadable-dir",
        detail: error instanceof Error ? error.message : String(error),
      });
      continue;
    }

    // Deterministic order across operating systems and filesystems.
    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      throwIfAborted(options.signal);
      const relPath = current.relDir === "" ? entry.name : `${current.relDir}/${entry.name}`;
      const normalizedRel = normalizeRelPath(relPath);
      const fullPath = path.join(current.absDir, entry.name);

      if (entry.isSymbolicLink()) {
        // Never follow symlinks blindly: check containment & loop risk, and skip.
        try {
          const targetReal = await fs.realpath(fullPath);
          if (!isPathInside(realRoot, targetReal)) {
            skipped.symlinkEscape += 1;
            warnings.push({
              path: normalizedRel,
              reason: "symlink-escape",
              detail: "Skipped symbolic link pointing outside repository root.",
            });
          } else if (visitedDirs.has(targetReal)) {
            skipped.symlinkLoop += 1;
            warnings.push({
              path: normalizedRel,
              reason: "symlink-loop",
              detail: "Skipped symbolic link causing a directory cycle.",
            });
          } else {
            skipped.symlink += 1;
          }
        } catch {
          skipped.symlink += 1;
        }
        continue;
      }

      if (entry.isDirectory()) {
        if (ignoreMatcher.isIgnored(normalizedRel, true)) {
          skipped.ignored += 1;
          continue;
        }
        if (isSensitivePath(`${normalizedRel}/placeholder`)) {
          skipped.sensitive += 1;
          continue;
        }
        directories.push(normalizedRel);
        if (visitedDirs.has(fullPath)) {
          skipped.symlinkLoop += 1;
          continue;
        }
        visitedDirs.add(fullPath);
        dirStack.push({ absDir: fullPath, relDir: normalizedRel });
        continue;
      }

      if (!entry.isFile()) {
        continue;
      }

      if (ignoreMatcher.isIgnored(normalizedRel, false)) {
        skipped.ignored += 1;
        continue;
      }

      if (isSensitivePath(normalizedRel)) {
        skipped.sensitive += 1;
        continue;
      }

      if (pendingFiles.length >= maxFiles) {
        skipped.limitReached = true;
        warnings.push({
          path: normalizedRel,
          reason: "max-files-reached",
          detail: `Stopped indexing additional files after reaching limit of ${maxFiles}.`,
        });
        break;
      }

      const ext = path.extname(entry.name).toLowerCase();
      if (KNOWN_BINARY_EXTENSIONS.has(ext)) {
        skipped.binary += 1;
        continue;
      }

      pendingFiles.push({
        relPath: normalizedRel,
        fullPath,
        basename: entry.name,
        extension: ext,
      });
    }

    if (skipped.limitReached) {
      break;
    }
  }

  let cacheHits = 0;
  let cacheMisses = 0;

  const processed = await mapWithConcurrency<PendingFile, ScannedFile | undefined>(
    pendingFiles,
    concurrency,
    async (pending) => {
      let stat;
      try {
        stat = await fs.stat(pending.fullPath);
      } catch (error) {
        skipped.unreadable += 1;
        warnings.push({
          path: pending.relPath,
          reason: "unreadable-file",
          detail: error instanceof Error ? error.message : String(error),
        });
        return undefined;
      }

      if (stat.size > maxFileBytes) {
        skipped.tooLarge += 1;
        return undefined;
      }

      const cached = previousCache?.entries[pending.relPath];
      const needsHash = shouldHashFile(pending.relPath, pending.basename);

      if (
        cached &&
        cached.sizeBytes === stat.size &&
        Math.abs(cached.mtimeMs - stat.mtimeMs) < 1 &&
        (!needsHash || cached.sha256 !== undefined)
      ) {
        cacheHits += 1;
        return {
          relPath: pending.relPath,
          sizeBytes: stat.size,
          mtimeMs: stat.mtimeMs,
          extension: pending.extension,
          basename: pending.basename,
          sha256: cached.sha256,
          reusedFromCache: true,
        };
      }

      cacheMisses += 1;
      let fileHash: string | undefined;

      if (needsHash) {
        try {
          const buf = await fs.readFile(pending.fullPath);
          if (buf.length > maxFileBytes) {
            skipped.tooLarge += 1;
            return undefined;
          }
          fileHash = sha256(buf);
        } catch (error) {
          skipped.unreadable += 1;
          warnings.push({
            path: pending.relPath,
            reason: "unreadable-file",
            detail: error instanceof Error ? error.message : String(error),
          });
          return undefined;
        }
      }

      return {
        relPath: pending.relPath,
        sizeBytes: stat.size,
        mtimeMs: stat.mtimeMs,
        extension: pending.extension,
        basename: pending.basename,
        sha256: fileHash,
        reusedFromCache: false,
      };
    },
    options.signal,
  );

  const files: ScannedFile[] = [];
  const fileSet = new Set<string>();
  const extensionCounts: Record<string, number> = {};
  const nextCacheEntries: Record<string, ScanCacheEntry> = {};

  for (const item of processed) {
    if (!item) {
      continue;
    }
    files.push(item);
    fileSet.add(item.relPath);
    const extKey = item.extension || "(no-ext)";
    extensionCounts[extKey] = (extensionCounts[extKey] ?? 0) + 1;
    nextCacheEntries[item.relPath] = {
      sizeBytes: item.sizeBytes,
      mtimeMs: item.mtimeMs,
      sha256: item.sha256,
      extension: item.extension,
    };
  }

  files.sort((a, b) => a.relPath.localeCompare(b.relPath));
  directories.sort((a, b) => a.localeCompare(b));
  const dirSet = new Set<string>(directories);

  const fingerprintInput = files
    .filter(
      (f) => f.relPath !== ".devcontext/context.json" && f.relPath !== ".devcontext/config.yaml",
    )
    .map((f) => `${f.relPath}:${f.sizeBytes}:${f.sha256 ?? ""}`)
    .join("\n");
  const fingerprint = sha256(fingerprintInput);

  if (options.saveCache) {
    const cacheToSave: ScanCache = {
      version: SCAN_CACHE_VERSION,
      createdAt: new Date().toISOString(),
      entries: nextCacheEntries,
      directories,
    };
    try {
      await saveScanCache(realRoot, cacheRelPath, cacheToSave);
    } catch (error) {
      warnings.push({
        path: cacheRelPath,
        reason: "cache-write-failed",
        detail: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return {
    repoRoot: realRoot,
    scannedAt: new Date().toISOString(),
    durationMs: Date.now() - startedAt,
    incremental,
    files,
    directories,
    fileSet,
    dirSet,
    extensionCounts,
    skipped,
    warnings,
    cacheHits,
    cacheMisses,
    fingerprint,
  };
}
