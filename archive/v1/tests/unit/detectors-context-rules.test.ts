import { afterEach, describe, expect, it } from "vitest";
import { createDefaultConfig } from "../../src/config/index.js";
import {
  buildProjectContext,
  loadContext,
  migrateContextPayload,
  saveContext,
  serializeContext,
} from "../../src/context/index.js";
import { runDetectors } from "../../src/detectors/index.js";
import {
  BUILTIN_RULES,
  detectRuleContradictions,
  evaluateRules,
  loadCustomRules,
} from "../../src/rules/index.js";
import { scanRepository } from "../../src/scanner/index.js";
import { DevContextError } from "../../src/utils/index.js";
import { createTempRepo, removeDir } from "../helpers.js";

const tempDirs: string[] = [];
async function makeRepo(files: Record<string, string> = {}): Promise<string> {
  const dir = await createTempRepo(files);
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await removeDir(dir);
    }
  }
});

describe("detectors across repository archetypes", () => {
  it("handles empty repository honestly with unknowns", async () => {
    const repo = await makeRepo();
    const scan = await scanRepository(repo);
    const det = await runDetectors(repo, scan);
    expect(det.facts).toHaveLength(0);
    expect(det.unknowns.some((u) => u.id === "unknown:readme")).toBe(true);
  });

  it("detects Next.js + React + TypeScript strict + pnpm + Docker + CI with evidence", async () => {
    const repo = await makeRepo({
      "package.json": JSON.stringify({
        name: "web-app",
        version: "1.2.3",
        type: "module",
        packageManager: "pnpm@10.0.0",
        engines: { node: ">=22.12.0" },
        scripts: {
          dev: "next dev",
          build: "next build",
          test: "vitest run",
          typecheck: "tsc --noEmit",
        },
        dependencies: { next: "^15.0.0", react: "^19.0.0", zod: "^4.0.0" },
        devDependencies: { typescript: "^6.0.0", vitest: "^5.0.0", eslint: "^10.0.0" },
      }),
      "pnpm-lock.yaml": "lockfileVersion: '9.0'\n",
      "tsconfig.json":
        '{\n  // comment allowed\n  "compilerOptions": { "strict": true, "target": "ES2023", }\n}\n',
      Dockerfile: "FROM node:24-alpine\n",
      ".github/workflows/ci.yml": "name: CI\n",
      "src/app/layout.tsx": "export default function Layout() { return null; }\n",
      "README.md": "# Web App\n",
      "AGENTS.md": "# Custom\n",
    });

    const scan = await scanRepository(repo);
    const det = await runDetectors(repo, scan);
    expect(det.detectedPackageManager).toBe("pnpm");
    expect(det.facts.some((f) => f.name === "Next.js")).toBe(true);
    expect(det.facts.some((f) => f.name === "React")).toBe(true);
    expect(det.facts.some((f) => f.name === "Vitest")).toBe(true);
    expect(det.facts.some((f) => f.id === "conv:ts-strict" && f.value === "enabled")).toBe(true);
    expect(det.facts.some((f) => f.category === "docker")).toBe(true);
    expect(det.facts.some((f) => f.category === "ci")).toBe(true);
    expect(det.existingInstructionFiles).toContain("AGENTS.md");

    for (const fact of det.facts) {
      expect(fact.evidence.length).toBeGreaterThanOrEqual(1);
    }
  });

  it("detects backend API, React Native, monorepo, and reports non-JS/TS honestly", async () => {
    const apiRepo = await makeRepo({
      "package.json": JSON.stringify({
        name: "api-svc",
        dependencies: { express: "^5.0.0", "@prisma/client": "^6.0.0", pg: "^8.0.0" },
        scripts: { start: "node dist/server.js" },
      }),
      "prisma/schema.prisma": 'datasource db { provider = "postgresql" }\n',
      "package-lock.json": "{}",
      "src/server.ts": "console.log('hi');",
    });
    const apiDet = await runDetectors(apiRepo, await scanRepository(apiRepo));
    expect(apiDet.facts.some((f) => f.name === "Express")).toBe(true);
    expect(apiDet.facts.some((f) => f.name === "Prisma schema")).toBe(true);
    expect(apiDet.facts.some((f) => f.name === "PostgreSQL (pg)")).toBe(true);

    const rnRepo = await makeRepo({
      "package.json": JSON.stringify({
        name: "mobile-app",
        dependencies: { "react-native": "0.78.0", expo: "^53.0.0" },
      }),
      "App.tsx": "export default () => null;",
    });
    const rnDet = await runDetectors(rnRepo, await scanRepository(rnRepo));
    expect(rnDet.facts.some((f) => f.name === "React Native")).toBe(true);
    expect(rnDet.facts.some((f) => f.name === "Expo")).toBe(true);

    const monoRepo = await makeRepo({
      "package.json": JSON.stringify({ name: "mono", workspaces: ["packages/*"] }),
      "pnpm-workspace.yaml": "packages:\n  - packages/*\n",
      "turbo.json": "{}",
      "packages/web/package.json": JSON.stringify({
        name: "@mono/web",
        dependencies: { react: "^19.0.0" },
        scripts: { build: "vite build" },
      }),
    });
    const monoDet = await runDetectors(monoRepo, await scanRepository(monoRepo));
    expect(monoDet.facts.some((f) => f.category === "monorepo")).toBe(true);
    expect(monoDet.workspaceMembers).toHaveLength(1);
    expect(monoDet.workspaceMembers[0]?.name).toBe("@mono/web");

    const polyRepo = await makeRepo({
      "pyproject.toml": "[project]\nname = 'svc'\n",
      "go.mod": "module example.com/svc\n",
      "Cargo.toml": "[package]\nname = 'svc'\n",
      "pubspec.yaml": "name: app\n",
      "main.py": "print('hi')\n",
      "main.go": "package main\n",
    });
    const polyDet = await runDetectors(polyRepo, await scanRepository(polyRepo));
    expect(polyDet.facts.some((f) => f.id === "lang:python" && f.supportLevel === "basic")).toBe(
      true,
    );
    expect(polyDet.facts.some((f) => f.id === "lang:go" && f.supportLevel === "basic")).toBe(true);
    expect(polyDet.facts.some((f) => f.id === "lang:rust" && f.supportLevel === "basic")).toBe(
      true,
    );
    expect(polyDet.facts.some((f) => f.id === "lang:dart" && f.supportLevel === "basic")).toBe(
      true,
    );
    expect(polyDet.unsupportedTechnologies.length).toBeGreaterThanOrEqual(4);
  });

  it("handles malformed package.json and lockfile conflicts gracefully", async () => {
    const badRepo = await makeRepo({ "package.json": "{ broken" });
    const badDet = await runDetectors(badRepo, await scanRepository(badRepo));
    expect(badDet.warnings.length).toBeGreaterThanOrEqual(1);
    expect(badDet.unknowns.some((u) => u.id === "unknown:package-json")).toBe(true);

    const conflictRepo = await makeRepo({
      "package.json": JSON.stringify({ name: "c", packageManager: "pnpm@10.0.0" }),
      "package-lock.json": "{}",
      "yarn.lock": "",
    });
    const cDet = await runDetectors(conflictRepo, await scanRepository(conflictRepo));
    expect(cDet.conflicts.some((c) => c.id === "conflict:multiple-lockfiles")).toBe(true);
    expect(cDet.conflicts.some((c) => c.id === "conflict:package-manager-mismatch")).toBe(true);
  });
});

describe("context model and serialization", () => {
  it("builds, deterministically serializes, saves, reloads, and rejects unknown schema versions", async () => {
    const repo = await makeRepo({
      "package.json": JSON.stringify({ name: "ctx-test", version: "0.1.0" }),
      "src/index.ts": "export const hi = 1;",
    });
    const config = createDefaultConfig();
    const scan = await scanRepository(repo);
    const detection = await runDetectors(repo, scan);
    const evaluatedRules = evaluateRules(detection.facts, config);
    const ctx = buildProjectContext({
      repoRoot: repo,
      generatorVersion: "0.1.0",
      config,
      scan,
      detection,
      decisions: [],
      evaluatedRules,
      conventions: ["Always keep SQL queries parameterized."],
      knowledgeNotes: ["Known limitation: Windows symlink tests require privilege."],
    });

    expect(ctx.databaseConventions).toHaveLength(1);
    expect(ctx.knownLimitations).toHaveLength(1);
    const ser1 = serializeContext(ctx);
    const ser2 = serializeContext(ctx);
    expect(ser1).toBe(ser2);

    await saveContext(repo, ctx);
    const reloaded = await loadContext(repo);
    expect(reloaded?.project.name).toBe("ctx-test");
    expect(() => migrateContextPayload({ schemaVersion: 99 })).toThrow(DevContextError);
    expect(() => migrateContextPayload({ schemaVersion: 0 })).toThrow(DevContextError);
  });
});

describe("rules engine", () => {
  it("covers all 16 rule categories and detects contradictions", async () => {
    const categories = new Set(BUILTIN_RULES.map((r) => r.category));
    expect(categories.size).toBe(16);

    const repo = await makeRepo({
      ".devcontext/rules/custom.yaml": [
        "rules:",
        "  - id: custom-ts-nostrict",
        "    title: Disable strict mode",
        "    description: Keep strict off for migration.",
        "    reason: Legacy code migration.",
        "    category: typescript",
        "    applicableTechnologies: [typescript]",
        "    severity: warning",
        "    evidenceRequired: tsconfig.json",
        "    verificationMethod: manual",
        "    remediation: Re-enable after migration.",
        "    automaticallyVerifiable: false",
        "    advisoryOnly: true",
        "    conflictKey: ts-strict-mode",
        "    stance: strict-off",
      ].join("\n"),
    });

    const loaded = await loadCustomRules(repo, ".devcontext/rules");
    expect(loaded.warnings).toHaveLength(0);
    expect(loaded.rules).toHaveLength(1);

    const config = createDefaultConfig();
    const facts = [
      {
        id: "lang:typescript",
        category: "language" as const,
        name: "TypeScript",
        value: "1 file(s)",
        confidence: "high" as const,
        supportLevel: "full" as const,
        evidence: [
          {
            kind: "file" as const,
            source: "scan",
            detail: "1 ts file",
            confidence: "high" as const,
          },
        ],
      },
    ];
    const evaluated = evaluateRules(facts, config, loaded.rules, loaded.sources);
    expect(evaluated.contradictions.some((c) => c.conflictKey === "ts-strict-mode")).toBe(true);
    expect(detectRuleContradictions(evaluated.activeRules)).toHaveLength(1);
  });
});
