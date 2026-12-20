import ignore from "ignore";
import type { Ignore } from "ignore";
import { normalizeRelPath, safeReadTextFile } from "../utils/index.js";

/**
 * Default directories excluded unconditionally to protect performance and avoid build artifacts.
 */
export const DEFAULT_EXCLUDED_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  "out",
  ".next",
  ".nuxt",
  ".svelte-kit",
  ".turbo",
  ".cache",
  ".parcel-cache",
  ".output",
  "coverage",
  ".nyc_output",
  ".venv",
  "venv",
  "__pycache__",
  ".pytest_cache",
  ".mypy_cache",
  "target",
  "vendor",
  ".gradle",
  "Pods",
  ".dart_tool",
  "DerivedData",
  ".devcontext/backups",
  ".devcontext/cache",
]);

export interface IgnoreMatcher {
  isIgnored(relPath: string, isDir: boolean): boolean;
  sources: string[];
}

export async function loadIgnoreMatcher(
  repoRoot: string,
  extraPatterns: readonly string[] = [],
): Promise<IgnoreMatcher> {
  const ig: Ignore = ignore();
  const sources: string[] = [];

  for (const name of [".gitignore", ".devcontextignore"]) {
    const read = await safeReadTextFile(repoRoot, name, { maxBytes: 256_000 });
    if (read.ok) {
      ig.add(read.content);
      sources.push(name);
    }
  }

  if (extraPatterns.length > 0) {
    ig.add(extraPatterns.slice());
    sources.push("config:scanner.extraIgnore");
  }

  return {
    sources,
    isIgnored(relPath: string, isDir: boolean): boolean {
      const normalized = normalizeRelPath(relPath);
      if (normalized === "" || normalized === ".") {
        return false;
      }

      if (DEFAULT_EXCLUDED_DIRS.has(normalized)) {
        return true;
      }

      const segments = normalized.split("/");
      const base = segments[segments.length - 1] ?? "";
      if (isDir && DEFAULT_EXCLUDED_DIRS.has(base)) {
        return true;
      }

      for (const excluded of DEFAULT_EXCLUDED_DIRS) {
        if (
          excluded.includes("/") &&
          (normalized === excluded || normalized.startsWith(`${excluded}/`))
        ) {
          return true;
        }
        if (!excluded.includes("/") && segments.includes(excluded)) {
          return true;
        }
      }

      // Check with trailing slash for directories to respect gitignore dir rules.
      return ig.ignores(isDir ? `${normalized}/` : normalized);
    },
  };
}
