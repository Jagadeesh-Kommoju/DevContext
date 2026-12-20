import { safeReadTextFile } from "../utils/index.js";
import { classifyScript, formatPackageManagerRun, parsePackageManifest } from "./package-json.js";
import type {
  CommandInfo,
  DetectedConflict,
  DetectedFact,
  DetectorContext,
  DetectorPlugin,
  DetectorWarning,
  FactCategory,
  UnknownItem,
  WorkspaceMember,
} from "./types.js";

interface DependencyRule {
  pkg: string;
  name: string;
  category: FactCategory;
}

const DEPENDENCY_RULES: readonly DependencyRule[] = [
  // Frameworks
  { pkg: "next", name: "Next.js", category: "framework" },
  { pkg: "react", name: "React", category: "framework" },
  { pkg: "react-native", name: "React Native", category: "framework" },
  { pkg: "expo", name: "Expo", category: "framework" },
  { pkg: "vue", name: "Vue", category: "framework" },
  { pkg: "nuxt", name: "Nuxt", category: "framework" },
  { pkg: "svelte", name: "Svelte", category: "framework" },
  { pkg: "@sveltejs/kit", name: "SvelteKit", category: "framework" },
  { pkg: "@angular/core", name: "Angular", category: "framework" },
  { pkg: "astro", name: "Astro", category: "framework" },
  { pkg: "@remix-run/react", name: "Remix", category: "framework" },
  { pkg: "express", name: "Express", category: "framework" },
  { pkg: "fastify", name: "Fastify", category: "framework" },
  { pkg: "@nestjs/core", name: "NestJS", category: "framework" },
  { pkg: "hono", name: "Hono", category: "framework" },
  { pkg: "koa", name: "Koa", category: "framework" },
  // Build & Quality Tools
  { pkg: "typescript", name: "TypeScript", category: "build-tool" },
  { pkg: "vite", name: "Vite", category: "build-tool" },
  { pkg: "esbuild", name: "esbuild", category: "build-tool" },
  { pkg: "tsup", name: "tsup", category: "build-tool" },
  { pkg: "rollup", name: "Rollup", category: "build-tool" },
  { pkg: "webpack", name: "Webpack", category: "build-tool" },
  { pkg: "turbo", name: "Turborepo", category: "build-tool" },
  { pkg: "nx", name: "Nx", category: "build-tool" },
  { pkg: "eslint", name: "ESLint", category: "build-tool" },
  { pkg: "prettier", name: "Prettier", category: "build-tool" },
  { pkg: "@biomejs/biome", name: "Biome", category: "build-tool" },
  { pkg: "oxlint", name: "Oxlint", category: "build-tool" },
  // Testing Frameworks
  { pkg: "vitest", name: "Vitest", category: "testing" },
  { pkg: "jest", name: "Jest", category: "testing" },
  { pkg: "mocha", name: "Mocha", category: "testing" },
  { pkg: "@playwright/test", name: "Playwright", category: "testing" },
  { pkg: "cypress", name: "Cypress", category: "testing" },
  { pkg: "@testing-library/react", name: "React Testing Library", category: "testing" },
  // Databases & ORMs
  { pkg: "prisma", name: "Prisma", category: "orm" },
  { pkg: "@prisma/client", name: "Prisma Client", category: "orm" },
  { pkg: "drizzle-orm", name: "Drizzle ORM", category: "orm" },
  { pkg: "typeorm", name: "TypeORM", category: "orm" },
  { pkg: "sequelize", name: "Sequelize", category: "orm" },
  { pkg: "mongoose", name: "Mongoose", category: "orm" },
  { pkg: "pg", name: "PostgreSQL (pg)", category: "database" },
  { pkg: "mysql2", name: "MySQL (mysql2)", category: "database" },
  { pkg: "better-sqlite3", name: "SQLite (better-sqlite3)", category: "database" },
  { pkg: "@libsql/client", name: "libSQL", category: "database" },
  { pkg: "redis", name: "Redis", category: "database" },
  { pkg: "ioredis", name: "Redis (ioredis)", category: "database" },
  { pkg: "@supabase/supabase-js", name: "Supabase", category: "database" },
  { pkg: "firebase", name: "Firebase", category: "database" },
  { pkg: "firebase-admin", name: "Firebase Admin", category: "database" },
  // Key libraries worth surfacing
  { pkg: "zod", name: "Zod", category: "dependency" },
  { pkg: "commander", name: "Commander.js", category: "dependency" },
  { pkg: "tailwindcss", name: "Tailwind CSS", category: "dependency" },
];

const LOCKFILE_MAP: { file: string; pm: "npm" | "pnpm" | "yarn" | "bun" }[] = [
  { file: "pnpm-lock.yaml", pm: "pnpm" },
  { file: "package-lock.json", pm: "npm" },
  { file: "yarn.lock", pm: "yarn" },
  { file: "bun.lock", pm: "bun" },
  { file: "bun.lockb", pm: "bun" },
];

const AI_INSTRUCTION_PATTERNS = [
  "AGENTS.md",
  "AGENTS.override.md",
  "CLAUDE.md",
  "CLAUDE.local.md",
  "GEMINI.md",
  ".agents/AGENTS.md",
  ".agents/GEMINI.md",
  ".cursorrules",
  ".github/copilot-instructions.md",
];

const DEPLOYMENT_FILES: { file: string; name: string }[] = [
  { file: "vercel.json", name: "Vercel" },
  { file: "netlify.toml", name: "Netlify" },
  { file: "fly.toml", name: "Fly.io" },
  { file: "render.yaml", name: "Render" },
  { file: "wrangler.toml", name: "Cloudflare Workers" },
  { file: "wrangler.jsonc", name: "Cloudflare Workers" },
  { file: "firebase.json", name: "Firebase Hosting/Project" },
  { file: "apphosting.yaml", name: "Firebase App Hosting" },
  { file: "railway.json", name: "Railway" },
  { file: "serverless.yml", name: "Serverless Framework" },
];

const COMMON_ENTRY_CANDIDATES = [
  "src/index.ts",
  "src/index.js",
  "src/main.ts",
  "src/main.js",
  "src/app.ts",
  "src/app.js",
  "src/server.ts",
  "src/server.js",
  "src/cli/index.ts",
  "src/app/layout.tsx",
  "app/layout.tsx",
  "pages/_app.tsx",
  "App.tsx",
  "index.ts",
  "index.js",
];

function stripJsonComments(input: string): string {
  // Remove // and /* */ comments while preserving string literals safely.
  let out = "";
  let inString = false;
  let escape = false;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    const next = input[i + 1];
    if (inString) {
      out += ch;
      if (escape) {
        escape = false;
      } else if (ch === "\\") {
        escape = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }
    if (ch === "/" && next === "/") {
      while (i < input.length && input[i] !== "\n") {
        i += 1;
      }
      out += "\n";
      continue;
    }
    if (ch === "/" && next === "*") {
      i += 2;
      while (i < input.length && !(input[i] === "*" && input[i + 1] === "/")) {
        i += 1;
      }
      i += 1;
      continue;
    }
    out += ch;
  }
  // Remove trailing commas before } or ]
  return out.replace(/,\s*([}\]])/g, "$1");
}

function parsePackageManagerField(raw: string): "npm" | "pnpm" | "yarn" | "bun" | undefined {
  const name = raw.split("@")[0]?.trim().toLowerCase();
  if (name === "npm" || name === "pnpm" || name === "yarn" || name === "bun") {
    return name;
  }
  return undefined;
}

function slugId(prefix: string, name: string): string {
  return `${prefix}:${name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")}`;
}

export const jsTsDetector: DetectorPlugin = {
  id: "js-ts-detector",
  description: "Deep detection for JavaScript, TypeScript, and Node.js repositories.",
  supportedLanguages: ["javascript", "typescript"],

  async detect(ctx: DetectorContext) {
    const facts: DetectedFact[] = [];
    const conflicts: DetectedConflict[] = [];
    const unknowns: UnknownItem[] = [];
    const commands: CommandInfo[] = [];
    const warnings: DetectorWarning[] = [];
    const workspaceMembers: WorkspaceMember[] = [];
    const existingInstructionFiles: string[] = [];

    const { scan, manifest, repoRoot } = ctx;
    const ext = scan.extensionCounts;
    const tsCount =
      (ext[".ts"] ?? 0) + (ext[".tsx"] ?? 0) + (ext[".mts"] ?? 0) + (ext[".cts"] ?? 0);
    const jsCount =
      (ext[".js"] ?? 0) + (ext[".jsx"] ?? 0) + (ext[".mjs"] ?? 0) + (ext[".cjs"] ?? 0);

    // 1. Languages
    if (tsCount > 0) {
      facts.push({
        id: "lang:typescript",
        category: "language",
        name: "TypeScript",
        value: `${tsCount} file(s)`,
        confidence: "high",
        supportLevel: "full",
        evidence: [
          {
            kind: "file",
            source: "repository scan",
            detail: `Detected ${tsCount} TypeScript source file(s) (.ts/.tsx/.mts/.cts).`,
            confidence: "high",
          },
        ],
      });
    }
    if (jsCount > 0) {
      facts.push({
        id: "lang:javascript",
        category: "language",
        name: "JavaScript",
        value: `${jsCount} file(s)`,
        confidence: "high",
        supportLevel: "full",
        evidence: [
          {
            kind: "file",
            source: "repository scan",
            detail: `Detected ${jsCount} JavaScript source file(s) (.js/.jsx/.mjs/.cjs).`,
            confidence: "high",
          },
        ],
      });
    }

    // 2. Manifest warnings & metadata
    if (manifest?.parseError) {
      warnings.push({
        detector: "js-ts-detector",
        file: manifest.relPath,
        message: `Malformed package.json: ${manifest.parseError}`,
      });
      unknowns.push({
        id: "unknown:package-json",
        topic: "Node.js project metadata & dependencies",
        reason: `package.json could not be parsed (${manifest.parseError}).`,
        suggestion: "Fix JSON syntax errors in package.json and re-run `devcontext scan`.",
      });
    } else if (manifest) {
      if (manifest.name) {
        facts.push({
          id: "meta:name",
          category: "metadata",
          name: "Package name",
          value: manifest.name,
          version: manifest.version,
          confidence: "high",
          supportLevel: "full",
          evidence: [
            {
              kind: "manifest",
              source: "package.json",
              location: "name",
              detail: `package.json defines name "${manifest.name}"${manifest.version ? ` (version ${manifest.version})` : ""}.`,
              confidence: "high",
            },
          ],
        });
      }
      if (manifest.type) {
        facts.push({
          id: "conv:module-system",
          category: "convention",
          name: "Node module system",
          value: manifest.type === "module" ? "ESM (type: module)" : "CommonJS",
          confidence: "high",
          supportLevel: "full",
          evidence: [
            {
              kind: "manifest",
              source: "package.json",
              location: "type",
              detail: `package.json sets "type": "${manifest.type}".`,
              confidence: "high",
            },
          ],
        });
      }
      if (manifest.license) {
        facts.push({
          id: "meta:license",
          category: "metadata",
          name: "License",
          value: manifest.license,
          confidence: "high",
          supportLevel: "full",
          evidence: [
            {
              kind: "manifest",
              source: "package.json",
              location: "license",
              detail: `package.json declares license "${manifest.license}".`,
              confidence: "high",
            },
          ],
        });
      }
    }

    // 3. Package manager detection + conflict checks
    const lockfilesFound = LOCKFILE_MAP.filter((entry) => scan.fileSet.has(entry.file));
    const fieldPm = manifest?.packageManager
      ? parsePackageManagerField(manifest.packageManager)
      : undefined;
    let detectedPackageManager: "npm" | "pnpm" | "yarn" | "bun" | undefined =
      fieldPm ?? lockfilesFound[0]?.pm;

    if (lockfilesFound.length > 0 || fieldPm) {
      const pmEvidence = [];
      for (const lock of lockfilesFound) {
        pmEvidence.push({
          kind: "file" as const,
          source: lock.file,
          detail: `Lockfile ${lock.file} indicates ${lock.pm}.`,
          confidence: "high" as const,
        });
      }
      if (fieldPm && manifest?.packageManager) {
        pmEvidence.push({
          kind: "manifest" as const,
          source: "package.json",
          location: "packageManager",
          detail: `package.json specifies "packageManager": "${manifest.packageManager}".`,
          confidence: "high" as const,
        });
      }
      if (detectedPackageManager) {
        facts.push({
          id: `pm:${detectedPackageManager}`,
          category: "package-manager",
          name: "Package manager",
          value: detectedPackageManager,
          version: manifest?.packageManager,
          confidence: lockfilesFound.length <= 1 ? "high" : "medium",
          supportLevel: "full",
          evidence: pmEvidence,
        });
      }
      const distinctLockPms = new Set(lockfilesFound.map((l) => l.pm));
      if (distinctLockPms.size > 1) {
        conflicts.push({
          id: "conflict:multiple-lockfiles",
          title: "Multiple package-manager lockfiles detected",
          description: `Found lockfiles for multiple package managers: ${lockfilesFound.map((l) => l.file).join(", ")}.`,
          sources: pmEvidence,
          severity: "warning",
        });
      }
      if (fieldPm && distinctLockPms.size > 0 && !distinctLockPms.has(fieldPm)) {
        conflicts.push({
          id: "conflict:package-manager-mismatch",
          title: "packageManager field disagrees with lockfile",
          description: `package.json specifies "${fieldPm}", but lockfile(s) indicate ${Array.from(distinctLockPms).join(", ")}.`,
          sources: pmEvidence,
          severity: "error",
        });
        detectedPackageManager = fieldPm;
      }
    } else if (manifest && !manifest.parseError) {
      unknowns.push({
        id: "unknown:package-manager",
        topic: "Package manager",
        reason: "No lockfile or packageManager field found in repository root.",
        suggestion:
          "Commit the chosen lockfile (package-lock.json, pnpm-lock.yaml, yarn.lock, or bun.lock).",
      });
    }

    // 4. Runtime versions
    if (manifest?.engines?.node) {
      facts.push({
        id: "runtime:node",
        category: "runtime",
        name: "Node.js",
        value: manifest.engines.node,
        version: manifest.engines.node,
        confidence: "high",
        supportLevel: "full",
        evidence: [
          {
            kind: "manifest",
            source: "package.json",
            location: "engines.node",
            detail: `package.json specifies engines.node "${manifest.engines.node}".`,
            confidence: "high",
          },
        ],
      });
    }
    for (const versionFile of [".nvmrc", ".node-version"]) {
      if (scan.fileSet.has(versionFile)) {
        const read = await safeReadTextFile(repoRoot, versionFile, { maxBytes: 4096 });
        if (read.ok) {
          const ver = read.content.trim().split(/\r?\n/)[0]?.trim() ?? "";
          if (ver) {
            facts.push({
              id: `runtime:node:${versionFile}`,
              category: "runtime",
              name: "Node.js version pin",
              value: ver,
              version: ver,
              confidence: "high",
              supportLevel: "full",
              evidence: [
                {
                  kind: "config",
                  source: versionFile,
                  detail: `${versionFile} pins Node.js version "${ver}".`,
                  confidence: "high",
                },
              ],
            });
          }
        }
      }
    }
    if (scan.fileSet.has("deno.json") || scan.fileSet.has("deno.jsonc")) {
      const source = scan.fileSet.has("deno.json") ? "deno.json" : "deno.jsonc";
      facts.push({
        id: "runtime:deno",
        category: "runtime",
        name: "Deno",
        value: "configured",
        confidence: "high",
        supportLevel: "basic",
        evidence: [{ kind: "config", source, detail: `Found ${source}.`, confidence: "high" }],
      });
    }

    // 5. Dependencies -> frameworks, build tools, testing, DB, ORM
    const allDeps: Record<string, { version: string; section: string }> = {};
    if (manifest && !manifest.parseError) {
      for (const [k, v] of Object.entries(manifest.dependencies)) {
        allDeps[k] = { version: v, section: "dependencies" };
      }
      for (const [k, v] of Object.entries(manifest.devDependencies)) {
        if (!allDeps[k]) {
          allDeps[k] = { version: v, section: "devDependencies" };
        }
      }
      for (const [k, v] of Object.entries(manifest.peerDependencies)) {
        if (!allDeps[k]) {
          allDeps[k] = { version: v, section: "peerDependencies" };
        }
      }

      for (const rule of DEPENDENCY_RULES) {
        const dep = allDeps[rule.pkg];
        if (!dep) {
          continue;
        }
        facts.push({
          id: slugId(rule.category, rule.name),
          category: rule.category,
          name: rule.name,
          value: rule.pkg,
          version: dep.version,
          confidence: "high",
          supportLevel: "full",
          evidence: [
            {
              kind: "manifest",
              source: "package.json",
              location: `${dep.section}.${rule.pkg}`,
              detail: `Declared in package.json ${dep.section} as "${rule.pkg}": "${dep.version}".`,
              confidence: "high",
            },
          ],
        });
      }

      // Commands
      for (const [name, script] of Object.entries(manifest.scripts).sort(([a], [b]) =>
        a.localeCompare(b),
      )) {
        const category = classifyScript(name);
        const invoked = formatPackageManagerRun(detectedPackageManager, name);
        commands.push({
          name,
          command: invoked,
          source: `package.json#scripts.${name}`,
          category,
        });
        if (category !== "other") {
          facts.push({
            id: slugId("cmd", name),
            category: "command",
            name: `${category} script (${name})`,
            value: invoked,
            confidence: "high",
            supportLevel: "full",
            evidence: [
              {
                kind: "manifest",
                source: "package.json",
                location: `scripts.${name}`,
                detail: `Script "${name}" runs "${script}".`,
                confidence: "high",
              },
            ],
          });
        }
      }

      // Entry points from package.json
      for (const ep of manifest.entryPoints) {
        facts.push({
          id: slugId("entry", ep),
          category: "entry-point",
          name: "Package entry point",
          value: ep,
          confidence: "high",
          supportLevel: "full",
          evidence: [
            {
              kind: "manifest",
              source: "package.json",
              detail: `Declared as entry point/binary in package.json: ${ep}.`,
              confidence: "high",
            },
          ],
        });
      }
    }

    // Common entry point files on disk
    for (const candidate of COMMON_ENTRY_CANDIDATES) {
      if (
        scan.fileSet.has(candidate) &&
        !facts.some((f) => f.category === "entry-point" && f.value === candidate)
      ) {
        facts.push({
          id: slugId("entry-file", candidate),
          category: "entry-point",
          name: "Entry file",
          value: candidate,
          confidence: "medium",
          supportLevel: "full",
          evidence: [
            {
              kind: "file",
              source: candidate,
              detail: `Common entry-point file exists at ${candidate}.`,
              confidence: "medium",
            },
          ],
        });
      }
    }

    // 6. tsconfig.json inspection
    let tsConfig:
      | {
          strict?: boolean;
          noUncheckedIndexedAccess?: boolean;
          module?: string;
          target?: string;
          source: string;
        }
      | undefined;

    if (scan.fileSet.has("tsconfig.json")) {
      const read = await safeReadTextFile(repoRoot, "tsconfig.json", { maxBytes: 256_000 });
      if (read.ok) {
        try {
          const parsed = JSON.parse(
            stripJsonComments(read.content.replace(/^\uFEFF/, "")),
          ) as Record<string, unknown>;
          const opts =
            parsed.compilerOptions !== null && typeof parsed.compilerOptions === "object"
              ? (parsed.compilerOptions as Record<string, unknown>)
              : {};
          tsConfig = {
            strict: typeof opts.strict === "boolean" ? opts.strict : undefined,
            noUncheckedIndexedAccess:
              typeof opts.noUncheckedIndexedAccess === "boolean"
                ? opts.noUncheckedIndexedAccess
                : undefined,
            module: typeof opts.module === "string" ? opts.module : undefined,
            target: typeof opts.target === "string" ? opts.target : undefined,
            source: "tsconfig.json",
          };
          if (tsConfig.strict === true) {
            facts.push({
              id: "conv:ts-strict",
              category: "convention",
              name: "TypeScript strict mode",
              value: "enabled",
              confidence: "high",
              supportLevel: "full",
              evidence: [
                {
                  kind: "config",
                  source: "tsconfig.json",
                  location: "compilerOptions.strict",
                  detail: "tsconfig.json sets compilerOptions.strict = true.",
                  confidence: "high",
                },
              ],
            });
          } else if (tsConfig.strict === false) {
            facts.push({
              id: "conv:ts-strict",
              category: "convention",
              name: "TypeScript strict mode",
              value: "disabled",
              confidence: "high",
              supportLevel: "full",
              evidence: [
                {
                  kind: "config",
                  source: "tsconfig.json",
                  location: "compilerOptions.strict",
                  detail: "tsconfig.json sets compilerOptions.strict = false.",
                  confidence: "high",
                },
              ],
            });
          }
        } catch (error) {
          warnings.push({
            detector: "js-ts-detector",
            file: "tsconfig.json",
            message: `Could not parse tsconfig.json: ${error instanceof Error ? error.message : String(error)}`,
          });
        }
      }
    }

    // 7. Config-file based DB/ORM/Docker/Deployment/CI detection
    if (scan.fileSet.has("prisma/schema.prisma") || scan.fileSet.has("schema.prisma")) {
      const source = scan.fileSet.has("prisma/schema.prisma")
        ? "prisma/schema.prisma"
        : "schema.prisma";
      facts.push({
        id: "orm:prisma-schema",
        category: "orm",
        name: "Prisma schema",
        value: source,
        confidence: "high",
        supportLevel: "full",
        evidence: [
          {
            kind: "config",
            source,
            detail: `Found Prisma schema at ${source}.`,
            confidence: "high",
          },
        ],
      });
    }
    if (
      scan.files.some((f) => f.basename.startsWith("drizzle.config.")) &&
      !facts.some((f) => f.id === "orm:drizzle-orm")
    ) {
      const match = scan.files.find((f) => f.basename.startsWith("drizzle.config."));
      if (match) {
        facts.push({
          id: "orm:drizzle-config",
          category: "orm",
          name: "Drizzle config",
          value: match.relPath,
          confidence: "high",
          supportLevel: "full",
          evidence: [
            {
              kind: "config",
              source: match.relPath,
              detail: `Found ${match.relPath}.`,
              confidence: "high",
            },
          ],
        });
      }
    }

    for (const f of scan.files) {
      if (
        f.basename === "Dockerfile" ||
        f.basename.startsWith("Dockerfile.") ||
        f.basename === "docker-compose.yml" ||
        f.basename === "docker-compose.yaml" ||
        f.basename === "compose.yml" ||
        f.basename === "compose.yaml"
      ) {
        facts.push({
          id: slugId("docker", f.relPath),
          category: "docker",
          name: "Docker configuration",
          value: f.relPath,
          confidence: "high",
          supportLevel: "full",
          evidence: [
            {
              kind: "file",
              source: f.relPath,
              detail: `Found Docker file ${f.relPath}.`,
              confidence: "high",
            },
          ],
        });
      }
    }

    for (const dep of DEPLOYMENT_FILES) {
      if (scan.fileSet.has(dep.file)) {
        facts.push({
          id: slugId("deploy", dep.name),
          category: "deployment",
          name: dep.name,
          value: dep.file,
          confidence: "high",
          supportLevel: "full",
          evidence: [
            {
              kind: "config",
              source: dep.file,
              detail: `Found deployment config ${dep.file}.`,
              confidence: "high",
            },
          ],
        });
      }
    }

    const ghWorkflows = scan.files.filter(
      (f) =>
        f.relPath.startsWith(".github/workflows/") &&
        (f.extension === ".yml" || f.extension === ".yaml"),
    );
    for (const wf of ghWorkflows) {
      facts.push({
        id: slugId("ci-gh", wf.relPath),
        category: "ci",
        name: "GitHub Actions workflow",
        value: wf.relPath,
        confidence: "high",
        supportLevel: "full",
        evidence: [
          {
            kind: "config",
            source: wf.relPath,
            detail: `CI workflow at ${wf.relPath}.`,
            confidence: "high",
          },
        ],
      });
    }
    for (const ciFile of [
      { file: ".gitlab-ci.yml", name: "GitLab CI" },
      { file: ".circleci/config.yml", name: "CircleCI" },
      { file: "azure-pipelines.yml", name: "Azure Pipelines" },
      { file: "Jenkinsfile", name: "Jenkins" },
    ]) {
      if (scan.fileSet.has(ciFile.file)) {
        facts.push({
          id: slugId("ci", ciFile.name),
          category: "ci",
          name: ciFile.name,
          value: ciFile.file,
          confidence: "high",
          supportLevel: "full",
          evidence: [
            {
              kind: "config",
              source: ciFile.file,
              detail: `Found ${ciFile.file}.`,
              confidence: "high",
            },
          ],
        });
      }
    }

    // 8. Monorepo detection & member manifests
    const isPnpmWorkspace = scan.fileSet.has("pnpm-workspace.yaml");
    const hasPkgWorkspaces = (manifest?.workspaces.length ?? 0) > 0;
    const isTurbo = scan.fileSet.has("turbo.json");
    const isNx = scan.fileSet.has("nx.json");
    const isLerna = scan.fileSet.has("lerna.json");

    if (isPnpmWorkspace || hasPkgWorkspaces || isTurbo || isNx || isLerna) {
      const monoEvidence = [];
      if (isPnpmWorkspace) {
        monoEvidence.push({
          kind: "file" as const,
          source: "pnpm-workspace.yaml",
          detail: "Found pnpm-workspace.yaml.",
          confidence: "high" as const,
        });
      }
      if (hasPkgWorkspaces) {
        monoEvidence.push({
          kind: "manifest" as const,
          source: "package.json",
          location: "workspaces",
          detail: `Workspaces configured: ${manifest?.workspaces.join(", ")}.`,
          confidence: "high" as const,
        });
      }
      if (isTurbo) {
        monoEvidence.push({
          kind: "file" as const,
          source: "turbo.json",
          detail: "Found turbo.json.",
          confidence: "high" as const,
        });
      }
      if (isNx) {
        monoEvidence.push({
          kind: "file" as const,
          source: "nx.json",
          detail: "Found nx.json.",
          confidence: "high" as const,
        });
      }
      if (isLerna) {
        monoEvidence.push({
          kind: "file" as const,
          source: "lerna.json",
          detail: "Found lerna.json.",
          confidence: "high" as const,
        });
      }

      facts.push({
        id: "monorepo:detected",
        category: "monorepo",
        name: "Monorepo workspace",
        value: isPnpmWorkspace
          ? "pnpm workspaces"
          : isTurbo
            ? "Turborepo"
            : isNx
              ? "Nx"
              : isLerna
                ? "Lerna"
                : "package.json workspaces",
        confidence: "high",
        supportLevel: "full",
        evidence: monoEvidence,
      });

      // Bounded inspection of nested package.json files (max 40).
      const nestedPkgFiles = scan.files
        .filter((f) => f.basename === "package.json" && f.relPath !== "package.json")
        .slice(0, 40);
      for (const nested of nestedPkgFiles) {
        const sub = await parsePackageManifest(repoRoot, nested.relPath);
        if (!sub || sub.parseError) {
          continue;
        }
        const subDeps = { ...sub.dependencies, ...sub.devDependencies };
        const fw = DEPENDENCY_RULES.filter(
          (r) => r.category === "framework" && r.pkg in subDeps,
        ).map((r) => r.name);
        const dirRel = nested.relPath.slice(0, -"/package.json".length);
        workspaceMembers.push({
          name: sub.name ?? dirRel,
          relPath: dirRel,
          private: false,
          frameworks: fw,
          scripts: Object.keys(sub.scripts).sort(),
        });
      }
    }

    // 9. Existing AI instruction files
    for (const candidate of AI_INSTRUCTION_PATTERNS) {
      if (scan.fileSet.has(candidate)) {
        existingInstructionFiles.push(candidate);
      }
    }
    for (const f of scan.files) {
      if (
        (f.relPath.startsWith(".claude/rules/") && f.extension === ".md") ||
        (f.relPath.startsWith(".agents/rules/") && f.extension === ".md") ||
        (f.relPath.startsWith(".agent/rules/") && f.extension === ".md") ||
        (f.relPath.startsWith(".cursor/rules/") && f.extension === ".mdc") ||
        (f.relPath.startsWith(".github/instructions/") && f.relPath.endsWith(".instructions.md"))
      ) {
        if (!existingInstructionFiles.includes(f.relPath)) {
          existingInstructionFiles.push(f.relPath);
        }
      }
    }
    existingInstructionFiles.sort();
    for (const file of existingInstructionFiles) {
      facts.push({
        id: slugId("ai", file),
        category: "ai-instructions",
        name: "Existing AI instruction file",
        value: file,
        confidence: "high",
        supportLevel: "full",
        evidence: [
          {
            kind: "file",
            source: file,
            detail: `Found existing instruction file ${file}.`,
            confidence: "high",
          },
        ],
      });
    }

    // 10. Documentation files
    for (const docFile of [
      "README.md",
      "CONTRIBUTING.md",
      "SECURITY.md",
      "CHANGELOG.md",
      "ARCHITECTURE.md",
    ]) {
      if (scan.fileSet.has(docFile)) {
        facts.push({
          id: slugId("doc", docFile),
          category: "documentation",
          name: docFile,
          value: docFile,
          confidence: "high",
          supportLevel: "full",
          evidence: [
            { kind: "file", source: docFile, detail: `Found ${docFile}.`, confidence: "high" },
          ],
        });
      }
    }

    // 11. Honest unknowns when key signals are absent
    if (manifest && !manifest.parseError && !facts.some((f) => f.category === "testing")) {
      unknowns.push({
        id: "unknown:testing",
        topic: "Testing framework",
        reason: "No known JS/TS testing framework detected in package.json dependencies.",
        suggestion:
          "Confirm how tests are executed or record a decision via `devcontext memory add`.",
      });
    }
    if (!scan.fileSet.has("README.md")) {
      unknowns.push({
        id: "unknown:readme",
        topic: "Project purpose & overview",
        reason: "No README.md found at repository root.",
        suggestion:
          "Add a concise README.md or set `project.description` in `.devcontext/config.yaml`.",
      });
    }

    return {
      facts,
      conflicts,
      unknowns,
      commands,
      workspaceMembers,
      existingInstructionFiles,
      warnings,
      tsConfig,
      detectedPackageManager,
    };
  },
};
