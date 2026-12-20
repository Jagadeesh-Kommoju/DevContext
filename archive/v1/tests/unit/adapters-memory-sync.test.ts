import * as fs from "node:fs/promises";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  createBuiltinAdapters,
  extractManagedSection,
  getCompatibilityMatrix,
  mergeManagedSection,
  resolveAdapters,
} from "../../src/adapters/index.js";
import { createDefaultConfig } from "../../src/config/index.js";
import { buildProjectContext } from "../../src/context/index.js";
import { runDetectors } from "../../src/detectors/index.js";
import {
  addDecision,
  listDecisions,
  loadMemoryNotes,
  searchDecisions,
  supersedeDecision,
  updateDecision,
} from "../../src/memory/index.js";
import { evaluateRules } from "../../src/rules/index.js";
import { scanRepository } from "../../src/scanner/index.js";
import { executeSync, listBackups, restoreBackup } from "../../src/sync/index.js";
import { DevContextError } from "../../src/utils/index.js";
import { createTempRepo, pathExists, readText, removeDir } from "../helpers.js";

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

describe("adapters/managed-section", () => {
  it("preserves user prose above and below managed markers and is idempotent", () => {
    const existing = "# My Team Notes\n\nKeep this paragraph.\n";
    const first = mergeManagedSection(existing, "agents-md", "## Managed\n- Fact 1");
    expect(first.action).toBe("update");
    expect(first.content).toContain("Keep this paragraph.");
    expect(extractManagedSection(first.content, "agents-md")).toContain("- Fact 1");

    const second = mergeManagedSection(first.content, "agents-md", "## Managed\n- Fact 1");
    expect(second.action).toBe("unchanged");
    expect(second.content).toBe(first.content);

    const updated = mergeManagedSection(
      `${first.content}\n## Footer Note\nDo not delete.\n`,
      "agents-md",
      "## Managed\n- Fact 2",
    );
    expect(updated.action).toBe("update");
    expect(updated.content).toContain("Keep this paragraph.");
    expect(updated.content).toContain("Do not delete.");
    expect(updated.content).toContain("- Fact 2");
  });

  it("preserves frontmatter and detects malformed/duplicate markers", () => {
    const existingMdc = "---\ndescription: Custom\nalwaysApply: false\n---\n\nManual rule.\n";
    const merged = mergeManagedSection(existingMdc, "cursor", "## Cursor\n- Note");
    expect(merged.content.startsWith("---\ndescription: Custom\n")).toBe(true);
    expect(merged.content).toContain("Manual rule.");

    const unclosed = '<!-- devcontext:start id="x" -->\nno end marker';
    expect(mergeManagedSection(unclosed, "x", "body").action).toBe("conflict");

    const reversed = '<!-- devcontext:end id="x" -->\n<!-- devcontext:start id="x" -->';
    expect(mergeManagedSection(reversed, "x", "body").action).toBe("conflict");

    const duplicate =
      '<!-- devcontext:start id="x" -->a<!-- devcontext:end id="x" --><!-- devcontext:start id="x" -->b<!-- devcontext:end id="x" -->';
    expect(mergeManagedSection(duplicate, "x", "body").action).toBe("conflict");
  });
});

describe("adapters & sync & backup/restore", () => {
  it("reports honest compatibility matrix without claiming live IDE verification", () => {
    const matrix = getCompatibilityMatrix();
    expect(matrix).toHaveLength(6);
    for (const entry of matrix) {
      expect(entry.liveIdeVerified).toBe(false);
    }
  });

  it("syncs all 6 adapters safely, skips dry-run writes, stays idempotent, and restores cleanly", async () => {
    const repo = await makeRepo({
      "package.json": JSON.stringify({
        name: "sync-demo",
        scripts: { test: "vitest run", build: "tsc" },
        devDependencies: { typescript: "^6.0.0", vitest: "^5.0.0" },
      }),
      "package-lock.json": "{}",
      "AGENTS.md": "# Hand-written Header\n\nPreserve my custom note!\n",
      "AGENTS.override.md": "# Local Override\n",
      ".cursor/rules/legacy.md": "ignored by cursor\n",
      ".cursorrules": "legacy cursor file\n",
      "src/index.ts": "export const ok = true;\n",
    });

    const config = createDefaultConfig({
      adapters: ["agents-md", "claude-code", "antigravity", "cursor", "github-copilot", "codex"],
    });
    const scan = await scanRepository(repo);
    const detection = await runDetectors(repo, scan);
    const rules = evaluateRules(detection.facts, config);
    const context = buildProjectContext({
      repoRoot: repo,
      generatorVersion: "0.1.0",
      config,
      scan,
      detection,
      decisions: [],
      evaluatedRules: rules,
      conventions: [],
      knowledgeNotes: [],
    });

    const adapters = resolveAdapters(config.adapters.enabled, createBuiltinAdapters());

    // Dry-run must NOT touch filesystem
    const dry = await executeSync(repo, context, adapters, config.adapters.enabled, {
      dryRun: true,
    });
    expect(dry.changedCount).toBe(5); // codex reuses AGENTS.md without duplicating
    expect(await pathExists(path.join(repo, "CLAUDE.md"))).toBe(false);
    expect(await readText(repo, "AGENTS.md")).toBe(
      "# Hand-written Header\n\nPreserve my custom note!\n",
    );

    // Apply
    const applied = await executeSync(repo, context, adapters, config.adapters.enabled, {
      dryRun: false,
    });
    expect(applied.backupId).toBeDefined();
    expect(applied.conflictCount).toBe(0);

    const agentsText = await readText(repo, "AGENTS.md");
    expect(agentsText).toContain("Preserve my custom note!");
    expect(agentsText).toContain("devcontext:start");
    expect(await readText(repo, "CLAUDE.md")).toContain("@AGENTS.md");
    expect(await readText(repo, ".agents/rules/devcontext.md")).toContain("Google Antigravity");
    expect(await readText(repo, ".cursor/rules/devcontext.mdc")).toContain("alwaysApply: true");
    expect(await readText(repo, ".github/copilot-instructions.md")).toContain("GitHub Copilot");

    // Second sync produces zero changes (idempotent)
    const repeat = await executeSync(repo, context, adapters, config.adapters.enabled, {
      dryRun: false,
    });
    expect(repeat.changedCount).toBe(0);
    expect(repeat.backupId).toBeUndefined();

    // Validation detects AGENTS.override.md and .cursor/rules/legacy.md
    const cursorAdapter = adapters.find((a) => a.id === "cursor");
    const codexAdapter = adapters.find((a) => a.id === "codex");
    expect(
      (await cursorAdapter?.validate(repo))?.some((i) => i.file === ".cursor/rules/legacy.md"),
    ).toBe(true);
    expect((await codexAdapter?.validate(repo))?.some((i) => i.file === "AGENTS.override.md")).toBe(
      true,
    );

    // Restore recovers original AGENTS.md and removes newly created adapter files
    const restored = await restoreBackup(repo, applied.backupId);
    expect(restored.restoredFiles).toContain("AGENTS.md");
    expect(restored.removedFiles).toContain("CLAUDE.md");
    expect(await readText(repo, "AGENTS.md")).toBe(
      "# Hand-written Header\n\nPreserve my custom note!\n",
    );
    expect(await pathExists(path.join(repo, "CLAUDE.md"))).toBe(false);
  });

  it("refuses to restore over post-sync edits without --force and detects corrupted backups", async () => {
    const repo = await makeRepo({
      "package.json": JSON.stringify({ name: "bak-test" }),
      "AGENTS.md": "original\n",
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
    const res = await executeSync(repo, ctx, adapters, ["agents-md"]);

    // Modify file after sync
    await fs.writeFile(path.join(repo, "AGENTS.md"), "post-sync manual edit\n", "utf8");
    const skipped = await restoreBackup(repo, res.backupId);
    expect(skipped.skippedFiles).toHaveLength(1);
    expect(await readText(repo, "AGENTS.md")).toBe("post-sync manual edit\n");

    // Corrupt backup payload -> checksum rejection
    const backups = await listBackups(repo);
    const bakFile = backups[0]?.entries[0]?.backupFile;
    expect(bakFile).toBeDefined();
    await fs.writeFile(
      path.join(repo, ".devcontext", "backups", res.backupId ?? "", bakFile ?? ""),
      "tampered!",
      "utf8",
    );
    await expect(restoreBackup(repo, res.backupId, { force: true })).rejects.toThrow(
      DevContextError,
    );
  });

  it("blocks syncing when rendered content contains a secret pattern", async () => {
    const repo = await makeRepo({ "package.json": JSON.stringify({ name: "sec-test" }) });
    const config = createDefaultConfig({
      projectName: `app-AKIA${"1234567890ABCDEF"}`,
      adapters: ["agents-md"],
    });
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
    await expect(
      executeSync(repo, ctx, resolveAdapters(["agents-md"]), ["agents-md"]),
    ).rejects.toThrow(DevContextError);
  });
});

describe("memory/ADR store", () => {
  it("adds, lists, searches, updates, supersedes ADRs, and blocks secrets", async () => {
    const repo = await makeRepo();
    const dir = ".devcontext/decisions";

    const adr1 = await addDecision(repo, dir, {
      title: "Use PostgreSQL for persistence",
      context: "Need relational transactions.",
      decision: "Use PostgreSQL with parameterized queries.",
      alternatives: ["SQLite"],
      consequences: ["Requires migrations"],
      relatedFiles: ["src/db/index.ts"],
      tags: ["database"],
      date: "2026-12-20",
    });
    expect(adr1.id).toBe("ADR-0001");

    const updated = await updateDecision(repo, adr1, { status: "accepted" });
    expect(updated.status).toBe("accepted");

    const search = searchDecisions(await listDecisions(repo, dir), "postgresql");
    expect(search).toHaveLength(1);

    const { previous, replacement } = await supersedeDecision(repo, dir, "ADR-0001", {
      title: "Use libSQL for local storage",
      context: "Zero external DB required.",
      decision: "Switch to libSQL.",
    });
    expect(previous.status).toBe("superseded");
    expect(replacement.id).toBe("ADR-0002");

    const reloaded = await listDecisions(repo, dir);
    expect(reloaded.find((r) => r.id === "ADR-0001")?.status).toBe("superseded");
    expect(reloaded.find((r) => r.id === "ADR-0001")?.supersededBy).toBe("ADR-0002");

    // Reject storing secret in ADR
    await expect(
      addDecision(repo, dir, {
        title: "Bad secret ADR",
        context: `token ghp_${"abcdefghijklmnopqrstuvwxyz123456"}`,
        decision: "Never store this.",
      }),
    ).rejects.toThrow(DevContextError);

    // Memory notes strip secret lines silently
    await fs.mkdir(path.join(repo, ".devcontext/conventions"), { recursive: true });
    await fs.writeFile(
      path.join(repo, ".devcontext/conventions/team.md"),
      `# Team\n- Keep modules small.\n- token=AKIA${"1234567890ABCDEF"}\n`,
      "utf8",
    );
    const notes = await loadMemoryNotes(repo, ".devcontext/conventions", "convention");
    expect(notes[0]?.lines).toEqual(["Keep modules small."]);
  });
});
