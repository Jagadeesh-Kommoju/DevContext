import * as fs from "node:fs/promises";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createBuiltinAdapters, resolveAdapters } from "../../src/adapters/index.js";
import { createDefaultConfig } from "../../src/config/index.js";
import { buildProjectContext, saveContext } from "../../src/context/index.js";
import { runDetectors } from "../../src/detectors/index.js";
import { addDecision, listDecisions } from "../../src/memory/index.js";
import { evaluateRules } from "../../src/rules/index.js";
import { scanRepository } from "../../src/scanner/index.js";
import { detectDrift, runVerification } from "../../src/verification/index.js";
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

describe("integration: drift detection & verification engine", () => {
  it("detects stale context, removed deps, PM change, missing scripts/paths, cross-file contradictions, ADR conflicts, and secrets", async () => {
    const fakeToken = `ghp_${"abcdefghijklmnopqrstuvwxyz123456"}`;
    const repo = await makeRepo({
      "package.json": JSON.stringify({
        name: "drift-demo",
        packageManager: "npm@11.0.0",
        scripts: { build: "tsc" },
        dependencies: { express: "^5.0.0" },
        devDependencies: { vitest: "^5.0.0" },
      }),
      "package-lock.json": "{}",
      "AGENTS.md": [
        "# Instructions",
        "- Run `pnpm run deploy-legacy` to ship.",
        "- Edit `src/deleted-module/handler.ts` for routes.",
        "- Tests use Jest.",
        "- Do not use Prisma here.",
        `- Leaked: ${fakeToken}`,
      ].join("\n"),
      "CLAUDE.md": [
        "# Claude",
        "- Run `npm run build` to compile.",
        "- Tests use Vitest.",
        '<!-- devcontext:start id="claude-code" -->',
        "broken unclosed marker",
      ].join("\n"),
      "README.md": "# Drift Demo\nRun `npm run missing-readme-script`.\n",
      "src/index.ts": "export const ok = true;\n",
    });

    await addDecision(repo, ".devcontext/decisions", {
      title: "Use pnpm everywhere",
      context: "Standardize package manager.",
      decision: "Always use pnpm for installs and scripts.",
      relatedFiles: ["src/moved-file.ts"],
    });

    // Save an outdated context snapshot claiming yarn and removed dep `lodash`.
    const config = createDefaultConfig({ adapters: ["agents-md", "claude-code"] });
    const initialScan = await scanRepository(repo);
    const initialDet = await runDetectors(repo, initialScan);
    const initialCtx = buildProjectContext({
      repoRoot: repo,
      generatorVersion: "0.1.0",
      config,
      scan: initialScan,
      detection: initialDet,
      decisions: [],
      evaluatedRules: evaluateRules(initialDet.facts, config),
      conventions: [],
      knowledgeNotes: [],
    });
    const staleCtx = {
      ...initialCtx,
      repoFingerprint: "0".repeat(64),
      project: { ...initialCtx.project, packageManager: "yarn" },
      manifestSnapshot: {
        dependencies: { lodash: "^4.17.21" },
        devDependencies: {},
        scripts: { build: "tsc" },
        packageManager: "yarn",
      },
    };
    await saveContext(repo, staleCtx);

    const scan = await scanRepository(repo);
    const detection = await runDetectors(repo, scan);
    const decisions = await listDecisions(repo, ".devcontext/decisions");
    const freshCtx = buildProjectContext({
      repoRoot: repo,
      generatorVersion: "0.1.0",
      config,
      scan,
      detection,
      decisions,
      evaluatedRules: evaluateRules(detection.facts, config),
      conventions: [],
      knowledgeNotes: [],
    });
    const adapters = resolveAdapters(config.adapters.enabled, createBuiltinAdapters());

    const findings = await detectDrift({
      repoRoot: repo,
      scan,
      detection,
      storedContext: staleCtx,
      freshContext: freshCtx,
      decisions,
      adapters,
      enabledAdapterIds: config.adapters.enabled,
    });

    const codes = new Set(findings.map((f) => f.code));
    expect(codes.has("DRIFT-STALE-CONTEXT")).toBe(true);
    expect(codes.has("DRIFT-PACKAGE-MANAGER-CHANGED")).toBe(true);
    expect(codes.has("DRIFT-REMOVED-DEP")).toBe(true);
    expect(codes.has("DRIFT-MISSING-SCRIPT")).toBe(true);
    expect(codes.has("DRIFT-MISSING-PATH")).toBe(true);
    expect(codes.has("DRIFT-POSSIBLE-REMOVED-TECH")).toBe(true);
    expect(codes.has("DRIFT-CROSS-FILE-PM")).toBe(true);
    expect(codes.has("DRIFT-CROSS-FILE-TEST-RUNNER")).toBe(true);
    expect(codes.has("DRIFT-ADR-MISSING-FILE")).toBe(true);
    expect(codes.has("DRIFT-ADR-CONFIG-CONFLICT")).toBe(true);
    expect(codes.has("DRIFT-SECRET-EXPOSED")).toBe(true);
    expect(codes.has("DRIFT-MARKER-CONFLICT")).toBe(true);

    // Ensure secret value NEVER appears in findings!
    expect(JSON.stringify(findings)).not.toContain(fakeToken);
    // Ensure negated Prisma mention did NOT trigger false positive!
    expect(findings.some((f) => f.observed.includes("Prisma"))).toBe(false);
  });

  it("never runs repository scripts without explicit opt-in and prints command before opt-in execution", async () => {
    const markerFile = "ran-script.txt";
    const repo = await makeRepo({
      "package.json": JSON.stringify({
        name: "verify-demo",
        scripts: {
          test: `node -e "require('fs').writeFileSync('${markerFile}', 'yes')"`,
          build: `node -e "process.exit(1)"`,
        },
      }),
      "package-lock.json": "{}",
      "README.md": "# Verify Demo\n",
      "src/index.ts": "export const x = 1;\n",
    });

    const config = createDefaultConfig({ adapters: ["agents-md"] });
    const scan = await scanRepository(repo);
    const detection = await runDetectors(repo, scan);
    const ctx = buildProjectContext({
      repoRoot: repo,
      generatorVersion: "0.1.0",
      config,
      scan,
      detection,
      decisions: [],
      evaluatedRules: evaluateRules(detection.facts, config),
      conventions: [],
      knowledgeNotes: [],
    });
    const adapters = resolveAdapters(["agents-md"]);
    const findings = await detectDrift({
      repoRoot: repo,
      scan,
      detection,
      freshContext: ctx,
      decisions: [],
      adapters,
      enabledAdapterIds: ["agents-md"],
    });

    // Without executeCommands: SKIPPED, file NOT created
    const skippedReport = await runVerification({
      repoRoot: repo,
      scan,
      detection,
      driftFindings: findings,
      adapters,
      enabledAdapterIds: ["agents-md"],
      executeCommands: false,
    });
    expect(skippedReport.checks.find((c) => c.id === "cmd-tests")?.status).toBe("SKIPPED");
    expect(skippedReport.checks.find((c) => c.id === "cmd-typecheck")?.status).toBe(
      "NOT_APPLICABLE",
    );
    expect(skippedReport.checks.find((c) => c.id === "ctx-freshness")?.status).toBe("UNKNOWN");
    await expect(fs.access(path.join(repo, markerFile))).rejects.toThrow();

    // With executeCommands: announces before running, PASS on exit 0, FAIL on exit 1
    const announced: string[] = [];
    const execReport = await runVerification({
      repoRoot: repo,
      scan,
      detection,
      driftFindings: findings,
      adapters,
      enabledAdapterIds: ["agents-md"],
      executeCommands: true,
      onBeforeExecute: (cmd) => announced.push(cmd),
    });
    expect(announced.length).toBe(2);
    expect(execReport.checks.find((c) => c.id === "cmd-tests")?.status).toBe("PASS");
    expect(execReport.checks.find((c) => c.id === "cmd-build")?.status).toBe("FAIL");
    expect(execReport.hasFailures).toBe(true);
    expect(await fs.readFile(path.join(repo, markerFile), "utf8")).toBe("yes");
  });
});
