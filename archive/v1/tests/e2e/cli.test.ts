import { execFile } from "node:child_process";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import { createTempRepo, pathExists, readText, removeDir } from "../helpers.js";

const execFileAsync = promisify(execFile);
const CLI_ENTRY = path.resolve(process.cwd(), "dist/cli/index.js");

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

async function runBin(
  cwd: string,
  args: string[],
): Promise<{ code: number; stdout: string; stderr: string }> {
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [CLI_ENTRY, ...args], {
      cwd,
      env: { ...process.env, NO_COLOR: "1" },
      timeout: 15000,
    });
    return { code: 0, stdout, stderr };
  } catch (error) {
    const err = error as { code?: number; stdout?: string; stderr?: string };
    return {
      code: typeof err.code === "number" ? err.code : 1,
      stdout: err.stdout ?? "",
      stderr: err.stderr ?? "",
    };
  }
}

describe("e2e: devcontext CLI binary", () => {
  it("supports --help and --version", async () => {
    const repo = await makeRepo();
    const help = await runBin(repo, ["--help"]);
    expect(help.code).toBe(0);
    expect(help.stdout).toContain("devcontext");
    expect(help.stdout).toContain("check");
    expect(help.stdout).toContain("restore");

    const ver = await runBin(repo, ["--version"]);
    expect(ver.code).toBe(0);
    expect(ver.stdout.trim()).toBe("0.1.0");
  });

  it("runs complete offline workflow: init --dry-run, init, scan, status, diff, sync, memory, explain, rules, adapters, verify, check, doctor, restore", async () => {
    const repo = await makeRepo({
      "package.json": JSON.stringify({
        name: "e2e-app",
        version: "1.0.0",
        type: "module",
        scripts: {
          test: 'node -e "process.exit(0)"',
          build: 'node -e "process.exit(0)"',
        },
        devDependencies: { typescript: "^6.0.0" },
      }),
      "package-lock.json": "{}",
      "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true } }),
      "README.md": "# E2E App\n",
      "AGENTS.md": "# Existing Team Rules\n\nKeep me safe.\n",
      "src/index.ts": "export const hello = 'world';\n",
    });

    // 1. init --dry-run modifies nothing
    const dryInit = await runBin(repo, ["--dry-run", "--json", "--offline", "init", "--yes"]);
    expect(dryInit.code).toBe(0);
    const dryJson = JSON.parse(dryInit.stdout) as { dryRun: boolean };
    expect(dryJson.dryRun).toBe(true);
    expect(await pathExists(path.join(repo, ".devcontext/config.yaml"))).toBe(false);
    expect(await readText(repo, "AGENTS.md")).toBe("# Existing Team Rules\n\nKeep me safe.\n");

    // 2. Real init
    const initRes = await runBin(repo, [
      "--yes",
      "--json",
      "init",
      "--adapters",
      "agents-md,claude-code,antigravity",
    ]);
    expect(initRes.code).toBe(0);
    expect(await pathExists(path.join(repo, ".devcontext/config.yaml"))).toBe(true);
    expect(await pathExists(path.join(repo, ".devcontext/context.json"))).toBe(true);
    expect(await readText(repo, "AGENTS.md")).toContain("Keep me safe.");
    expect(await pathExists(path.join(repo, "CLAUDE.md"))).toBe(true);
    expect(await pathExists(path.join(repo, ".agents/rules/devcontext.md"))).toBe(true);

    // 3. scan --json (also tests global flag placed after subcommand!)
    const scanRes = await runBin(repo, ["scan", "--json"]);
    expect(scanRes.code).toBe(0);
    const scanJson = JSON.parse(scanRes.stdout) as { facts: { id: string }[] };
    expect(scanJson.facts.length).toBeGreaterThan(0);

    // 4. status
    const statusRes = await runBin(repo, ["--json", "status"]);
    expect(statusRes.code).toBe(0);
    const statusJson = JSON.parse(statusRes.stdout) as { contextFresh: boolean };
    expect(statusJson.contextFresh).toBe(true);

    // 5. diff shows clean state after init
    const diffRes = await runBin(repo, ["diff"]);
    expect(diffRes.code).toBe(0);
    expect(diffRes.stdout).toContain("up to date");

    // 6. Repeated sync is idempotent (changedCount: 0)
    const syncRes = await runBin(repo, ["--json", "sync"]);
    expect(syncRes.code).toBe(0);
    const syncJson = JSON.parse(syncRes.stdout) as { changedCount: number };
    expect(syncJson.changedCount).toBe(0);

    // 7. memory add / search / review
    const memAdd = await runBin(repo, [
      "--json",
      "memory",
      "add",
      "--title",
      "Keep zero runtime DB",
      "--context",
      "Tool must work offline.",
      "--decision",
      "Store state in Git-tracked files.",
    ]);
    expect(memAdd.code).toBe(0);
    const memSearch = await runBin(repo, ["--json", "memory", "search", "offline"]);
    expect(memSearch.code).toBe(0);
    expect(memSearch.stdout).toContain("ADR-0001");
    const memReview = await runBin(repo, ["memory", "review", "ADR-0001"]);
    expect(memReview.code).toBe(0);
    expect(memReview.stdout).toContain("Keep zero runtime DB");

    // 8. check detects outdated AGENTS.md after adding ADR, sync fixes it
    const checkDrift = await runBin(repo, ["--json", "check"]);
    expect(checkDrift.code).toBe(0);
    expect(checkDrift.stdout).toContain("DRIFT-ADAPTER-OUTDATED");

    const syncAfterAdr = await runBin(repo, ["sync"]);
    expect(syncAfterAdr.code).toBe(0);
    expect(await readText(repo, "AGENTS.md")).toContain("ADR-0001");

    // 9. explain, rules, adapters, doctor
    const explainRes = await runBin(repo, ["explain", "ts-001"]);
    expect(explainRes.code).toBe(0);
    expect(explainRes.stdout).toContain("strict mode");

    const rulesRes = await runBin(repo, ["rules", "list"]);
    expect(rulesRes.code).toBe(0);
    expect(rulesRes.stdout).toContain("sec-001");

    const adaptersRes = await runBin(repo, ["adapters", "matrix"]);
    expect(adaptersRes.code).toBe(0);
    expect(adaptersRes.stdout).toContain("Google Antigravity");

    const doctorRes = await runBin(repo, ["doctor"]);
    expect(doctorRes.code).toBe(0);
    expect(doctorRes.stdout).toContain("[PASS] Node.js runtime");

    // 10. verify without --execute skips scripts honestly
    const verifySkip = await runBin(repo, ["--json", "verify"]);
    expect(verifySkip.code).toBe(0);
    const vJson = JSON.parse(verifySkip.stdout) as { counts: { SKIPPED: number } };
    expect(vJson.counts.SKIPPED).toBeGreaterThanOrEqual(2);

    // 11. verify --execute passes real scripts
    const verifyRun = await runBin(repo, ["--json", "verify", "--execute"]);
    expect(verifyRun.code).toBe(0);
    const vRunJson = JSON.parse(verifyRun.stdout) as { counts: { PASS: number; FAIL: number } };
    expect(vRunJson.counts.FAIL).toBe(0);
    expect(vRunJson.counts.PASS).toBeGreaterThanOrEqual(4);

    // 12. Inject stale script into AGENTS.md -> check --ci exits 2
    await fs.appendFile(path.join(repo, "AGENTS.md"), "\nRun `npm run removed-cmd`.\n", "utf8");
    const checkFail = await runBin(repo, ["--ci", "check"]);
    expect(checkFail.code).toBe(2);
    expect(checkFail.stdout).toContain("DRIFT-MISSING-SCRIPT");

    // 13. restore --list and restore (after forcing overwrite on modified file)
    const bakList = await runBin(repo, ["--json", "restore", "--list"]);
    expect(bakList.code).toBe(0);
    expect(JSON.parse(bakList.stdout).length).toBeGreaterThanOrEqual(1);

    const restoreRes = await runBin(repo, ["restore", "--force"]);
    expect(restoreRes.code).toBe(0);
    expect(await readText(repo, "AGENTS.md")).not.toContain("removed-cmd");
  });

  it("handles invalid config and unknown explain target with exit code 1", async () => {
    const repo = await makeRepo({
      ".devcontext/config.yaml": "schemaVersion: 99\n",
    });
    const badCfg = await runBin(repo, ["--json", "status"]);
    expect(badCfg.code).toBe(1);
    expect(badCfg.stdout).toContain("UNSUPPORTED_CONFIG_VERSION");

    const repo2 = await makeRepo();
    const badExplain = await runBin(repo2, ["explain", "nonexistent-id"]);
    expect(badExplain.code).toBe(1);
  });
});
