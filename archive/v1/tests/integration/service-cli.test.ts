import * as fs from "node:fs/promises";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createProgram } from "../../src/cli/program.js";
import type { CliIo } from "../../src/cli/program.js";
import { DevContextService } from "../../src/core/index.js";
import {
  formatDriftReport,
  formatScanSummary,
  formatVerificationReport,
} from "../../src/reporting/index.js";
import { ExitCode, createTheme } from "../../src/utils/index.js";
import { createTempRepo, pathExists, removeDir } from "../helpers.js";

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

function captureIo(opts?: { isTTY?: boolean; answers?: string[] }): {
  io: CliIo;
  stdout: () => string;
  stderr: () => string;
} {
  let out = "";
  let err = "";
  const queue = [...(opts?.answers ?? [])];
  return {
    io: {
      stdout: (t) => {
        out += t;
      },
      stderr: (t) => {
        err += t;
      },
      isTTY: Boolean(opts?.isTTY),
      prompt: () => Promise.resolve(queue.shift() ?? ""),
    },
    stdout: () => out,
    stderr: () => err,
  };
}

async function execCli(
  repo: string,
  args: string[],
  ioOpts?: { isTTY?: boolean; answers?: string[] },
): Promise<{ code: number; stdout: string; stderr: string }> {
  const cap = captureIo(ioOpts);
  const { program, getExitCode } = createProgram(new DevContextService(), cap.io, repo);
  try {
    await program.parseAsync(["node", "devcontext", ...args]);
    return { code: getExitCode(), stdout: cap.stdout(), stderr: cap.stderr() };
  } catch (error) {
    const err = error as { code?: string };
    if (err.code === "commander.helpDisplayed" || err.code === "commander.version") {
      return { code: ExitCode.Success, stdout: cap.stdout(), stderr: cap.stderr() };
    }
    return { code: ExitCode.Error, stdout: cap.stdout(), stderr: cap.stderr() };
  }
}

describe("integration: in-process CLI & core service & formatters", () => {
  it("supports interactive onboarding approve and cancel flows", async () => {
    const repo = await makeRepo({
      "package.json": JSON.stringify({
        name: "onboard-app",
        type: "module",
        scripts: { test: "vitest run", build: "tsc", lint: "eslint ." },
        devDependencies: { typescript: "^6.0.0", vitest: "^5.0.0", eslint: "^10.0.0" },
      }),
      "package-lock.json": "{}",
      "AGENTS.md": "# Existing\n",
      "src/index.ts": "export const a = 1;\n",
    });

    // Cancel path
    const cancelled = await execCli(repo, ["init"], {
      isTTY: true,
      answers: ["agents-md,cursor", "n"],
    });
    expect(cancelled.code).toBe(ExitCode.Cancelled);
    expect(await pathExists(path.join(repo, ".devcontext/config.yaml"))).toBe(false);

    // Approve path
    const approved = await execCli(repo, ["init"], {
      isTTY: true,
      answers: ["agents-md,claude-code,cursor", "y"],
    });
    expect(approved.code).toBe(ExitCode.Success);
    expect(approved.stdout).toContain("DevContext initialized");
    expect(await pathExists(path.join(repo, ".cursor/rules/devcontext.mdc"))).toBe(true);
  });

  it("exercises scan, status, generate, diff, sync, check, verify, doctor, explain, rules, memory, adapters, restore", async () => {
    const repo = await makeRepo({
      "package.json": JSON.stringify({
        name: "full-flow",
        version: "0.2.0",
        type: "module",
        scripts: {
          build: 'node -e "process.exit(0)"',
          test: 'node -e "process.exit(0)"',
          lint: 'node -e "process.exit(0)"',
          typecheck: 'node -e "process.exit(0)"',
        },
        dependencies: { express: "^5.0.0", zod: "^4.0.0" },
        devDependencies: { typescript: "^6.0.0", vitest: "^5.0.0" },
      }),
      "package-lock.json": "{}",
      "tsconfig.json": JSON.stringify({ compilerOptions: { strict: false } }),
      "README.md": "# Full Flow\n",
      "src/index.ts": "export const v = 1;\n",
    });

    expect((await execCli(repo, ["doctor"])).code).toBe(0);
    expect((await execCli(repo, ["scan"])).stdout).toContain("full-flow");
    expect((await execCli(repo, ["generate", "--dry-run"])).stdout).toContain("[DRY-RUN]");
    expect((await execCli(repo, ["generate"])).code).toBe(0);
    expect(
      (
        await execCli(repo, [
          "init",
          "--yes",
          "--adapters",
          "agents-md,claude-code,antigravity,cursor,github-copilot,codex",
        ])
      ).code,
    ).toBe(0);
    expect((await execCli(repo, ["status"])).stdout).toContain("fresh");
    expect((await execCli(repo, ["diff"])).stdout).toContain("up to date");
    expect((await execCli(repo, ["sync", "--dry-run"])).stdout).toContain("[DRY-RUN]");
    expect((await execCli(repo, ["sync"])).code).toBe(0);
    expect((await execCli(repo, ["check"])).stdout).toContain("PASS");

    // Memory full lifecycle
    expect(
      (
        await execCli(repo, [
          "memory",
          "add",
          "--title",
          "Use Express",
          "--context",
          "Simple HTTP API",
          "--decision",
          "Adopt Express 5",
          "--alternative",
          "Fastify",
          "--consequence",
          "Familiar middleware ecosystem",
          "--file",
          "src/index.ts",
          "--tag",
          "api",
        ])
      ).code,
    ).toBe(0);
    expect((await execCli(repo, ["memory", "list"])).stdout).toContain("ADR-0001");
    expect((await execCli(repo, ["memory", "search", "Express"])).stdout).toContain("ADR-0001");
    expect((await execCli(repo, ["memory", "review", "ADR-0001"])).stdout).toContain(
      "Adopt Express 5",
    );
    expect(
      (await execCli(repo, ["memory", "update", "ADR-0001", "--status", "accepted"])).code,
    ).toBe(0);
    expect(
      (
        await execCli(repo, [
          "memory",
          "supersede",
          "ADR-0001",
          "--title",
          "Use Fastify",
          "--context",
          "Need schema speed",
          "--decision",
          "Migrate to Fastify",
        ])
      ).code,
    ).toBe(0);
    expect((await execCli(repo, ["memory", "list"])).stdout).toContain("superseded");

    // Rules, conflicts, explain
    expect((await execCli(repo, ["rules", "list"])).stdout).toContain("Active rules");
    expect((await execCli(repo, ["rules", "conflicts"])).code).toBe(0);
    expect((await execCli(repo, ["explain"])).stdout).toContain("Available fact IDs");
    expect((await execCli(repo, ["explain", "lang:typescript"])).stdout).toContain("Evidence:");
    expect((await execCli(repo, ["explain", "ts-001"])).stdout).toContain("strict mode");

    // Adapters
    expect((await execCli(repo, ["adapters", "list"])).stdout).toContain("claude-code");
    expect((await execCli(repo, ["adapters", "detect"])).stdout).toContain("managed: yes");
    expect((await execCli(repo, ["adapters", "validate"])).code).toBe(0);
    expect((await execCli(repo, ["adapters", "matrix"])).stdout).toContain("GitHub Copilot");

    // Sync after ADR creation/superseding so context freshness returns to PASS
    expect((await execCli(repo, ["sync"])).code).toBe(0);

    // Drift + verify text formatters + restore --dry-run / --list / restore
    expect((await execCli(repo, ["verify"])).stdout).toContain("SKIPPED");
    expect((await execCli(repo, ["verify", "--execute"])).stdout).toContain("PASS=10");
    expect((await execCli(repo, ["restore", "--list"])).code).toBe(0);
    expect((await execCli(repo, ["restore", "--dry-run"])).stdout).toContain("[DRY-RUN]");
    expect((await execCli(repo, ["restore", "--force"])).code).toBe(0);

    // Output file writing
    expect((await execCli(repo, ["scan", "--output", ".devcontext/reports/scan.txt"])).code).toBe(
      0,
    );
    expect(await pathExists(path.join(repo, ".devcontext/reports/scan.txt"))).toBe(true);

    // Formatters directly with findings/warnings/conflicts/unknowns/unsupported
    const service = new DevContextService();
    const { snapshot, findings, report } = await service.verify(repo);
    const theme = createTheme(false);
    const scanText = formatScanSummary(
      {
        ...snapshot.context,
        conflicts: [
          {
            id: "c1",
            title: "Sample conflict",
            description: "desc",
            severity: "warning",
            sources: [],
          },
        ],
        unsupportedTechnologies: ["Python: basic only"],
      },
      theme,
    );
    expect(scanText).toContain("Conflicts");
    expect(scanText).toContain("Unsupported");
    expect(formatDriftReport(findings, theme)).toContain("drift");
    expect(formatVerificationReport(report, theme)).toContain("Verification Report");
  });

  it("handles doctor failure on invalid config and invalid CLI options cleanly", async () => {
    const repo = await makeRepo({
      ".devcontext/config.yaml": "schemaVersion: 77\n",
    });
    expect((await execCli(repo, ["doctor"])).code).toBe(ExitCode.CheckFailed);
    expect((await execCli(repo, ["init", "--adapters", "bad-adapter"])).code).toBe(ExitCode.Error);
    expect(
      (
        await execCli(repo, [
          "memory",
          "add",
          "--title",
          "t",
          "--context",
          "c",
          "--decision",
          "d",
          "--status",
          "bogus",
        ])
      ).code,
    ).toBe(ExitCode.Error);

    // Check custom rule contradiction exit code 2
    const conflictRepo = await makeRepo({
      "package.json": JSON.stringify({ name: "rule-conflict" }),
      "src/a.ts": "export const a = 1;\n",
      ".devcontext/rules/override.yaml": [
        "rules:",
        "  - id: r-nostrict",
        "    title: Disable strict",
        "    description: No strict",
        "    reason: Test",
        "    category: typescript",
        "    applicableTechnologies: [typescript]",
        "    severity: warning",
        "    evidenceRequired: tsconfig",
        "    verificationMethod: manual",
        "    remediation: fix",
        "    automaticallyVerifiable: false",
        "    advisoryOnly: true",
        "    conflictKey: ts-strict-mode",
        "    stance: strict-off",
      ].join("\n"),
    });
    await fs.writeFile(
      path.join(conflictRepo, "tsconfig.json"),
      JSON.stringify({ compilerOptions: { strict: true } }),
      "utf8",
    );
    expect((await execCli(conflictRepo, ["rules", "conflicts"])).code).toBe(ExitCode.CheckFailed);
    expect((await execCli(conflictRepo, ["explain", "DRIFT-001"])).code).toBe(ExitCode.Success);
  });
});
