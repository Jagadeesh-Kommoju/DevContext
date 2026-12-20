import { safeReadJsonFile } from "../utils/index.js";
import type { CommandInfo, PackageManifestSummary } from "./types.js";

function toStringRecord(input: unknown): Record<string, string> {
  if (input === null || typeof input !== "object" || Array.isArray(input)) {
    return {};
  }
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    if (typeof value === "string") {
      out[key] = value;
    }
  }
  return out;
}

function extractWorkspaces(input: unknown): string[] {
  if (Array.isArray(input)) {
    return input.filter((item): item is string => typeof item === "string");
  }
  if (input !== null && typeof input === "object") {
    const packages = (input as Record<string, unknown>).packages;
    if (Array.isArray(packages)) {
      return packages.filter((item): item is string => typeof item === "string");
    }
  }
  return [];
}

function extractEntryPoints(pkg: Record<string, unknown>): string[] {
  const entries = new Set<string>();
  if (typeof pkg.main === "string") {
    entries.add(pkg.main);
  }
  if (typeof pkg.module === "string") {
    entries.add(pkg.module);
  }
  if (typeof pkg.types === "string") {
    entries.add(pkg.types);
  }
  if (typeof pkg.bin === "string") {
    entries.add(pkg.bin);
  } else if (pkg.bin !== null && typeof pkg.bin === "object" && !Array.isArray(pkg.bin)) {
    for (const val of Object.values(pkg.bin as Record<string, unknown>)) {
      if (typeof val === "string") {
        entries.add(val);
      }
    }
  }
  return Array.from(entries).sort();
}

export async function parsePackageManifest(
  repoRoot: string,
  relPath = "package.json",
): Promise<PackageManifestSummary | undefined> {
  const read = await safeReadJsonFile(repoRoot, relPath);
  if (!read.ok) {
    if (read.reason === "missing") {
      return undefined;
    }
    return {
      relPath,
      engines: {},
      scripts: {},
      dependencies: {},
      devDependencies: {},
      peerDependencies: {},
      workspaces: [],
      entryPoints: [],
      parseError: `${read.reason}: ${read.detail}`,
    };
  }

  if (read.data === null || typeof read.data !== "object" || Array.isArray(read.data)) {
    return {
      relPath,
      engines: {},
      scripts: {},
      dependencies: {},
      devDependencies: {},
      peerDependencies: {},
      workspaces: [],
      entryPoints: [],
      parseError: "package.json root value must be a JSON object.",
    };
  }

  const pkg = read.data as Record<string, unknown>;
  return {
    relPath,
    name: typeof pkg.name === "string" ? pkg.name : undefined,
    version: typeof pkg.version === "string" ? pkg.version : undefined,
    description: typeof pkg.description === "string" ? pkg.description : undefined,
    license: typeof pkg.license === "string" ? pkg.license : undefined,
    type: typeof pkg.type === "string" ? pkg.type : undefined,
    packageManager: typeof pkg.packageManager === "string" ? pkg.packageManager : undefined,
    engines: toStringRecord(pkg.engines),
    scripts: toStringRecord(pkg.scripts),
    dependencies: toStringRecord(pkg.dependencies),
    devDependencies: toStringRecord(pkg.devDependencies),
    peerDependencies: toStringRecord(pkg.peerDependencies),
    workspaces: extractWorkspaces(pkg.workspaces),
    entryPoints: extractEntryPoints(pkg),
  };
}

export function classifyScript(name: string): CommandInfo["category"] {
  const lower = name.toLowerCase();
  if (lower === "dev" || lower === "develop" || lower.startsWith("dev:")) {
    return "dev";
  }
  if (lower === "build" || lower === "compile" || lower.startsWith("build:")) {
    return "build";
  }
  if (
    lower === "test" ||
    lower.startsWith("test:") ||
    lower === "unit" ||
    lower === "e2e" ||
    lower === "vitest" ||
    lower === "jest"
  ) {
    return "test";
  }
  if (lower === "lint" || lower.startsWith("lint:") || lower === "eslint") {
    return "lint";
  }
  if (
    lower === "typecheck" ||
    lower === "type-check" ||
    lower === "check-types" ||
    lower === "tsc"
  ) {
    return "typecheck";
  }
  if (lower === "format" || lower === "format:check" || lower === "fmt" || lower === "prettier") {
    return "format";
  }
  if (lower === "start" || lower === "serve" || lower === "preview") {
    return "start";
  }
  return "other";
}

export function formatPackageManagerRun(
  pm: "npm" | "pnpm" | "yarn" | "bun" | undefined,
  scriptName: string,
): string {
  const tool = pm ?? "npm";
  if (scriptName === "test" && tool !== "yarn") {
    return `${tool} test`;
  }
  if (tool === "yarn") {
    return `yarn ${scriptName}`;
  }
  return `${tool} run ${scriptName}`;
}
