import { createInterface } from "node:readline/promises";
import * as path from "node:path";
import { Command } from "commander";
import { getCompatibilityMatrix } from "../adapters/index.js";
import {
  AdapterIdSchema,
  DEFAULT_CONFIG_REL_PATH,
  DEFAULT_CONTEXT_REL_PATH,
  loadConfig,
} from "../config/index.js";
import type { AdapterId } from "../config/index.js";
import { saveContext, serializeContext } from "../context/index.js";
import { APP_VERSION, DevContextService } from "../core/index.js";
import {
  AdrStatusSchema,
  addDecision,
  listDecisions,
  searchDecisions,
  supersedeDecision,
  updateDecision,
} from "../memory/index.js";
import {
  formatDriftReport,
  formatJson,
  formatScanSummary,
  formatVerificationReport,
} from "../reporting/index.js";
import { listBackups } from "../sync/index.js";
import {
  DevContextError,
  ExitCode,
  createTheme,
  safeWriteFileAtomic,
  shouldUseColor,
} from "../utils/index.js";
import type { ExitCodeValue, Theme } from "../utils/index.js";

export interface GlobalCliOptions {
  dryRun?: boolean;
  json?: boolean;
  verbose?: boolean;
  quiet?: boolean;
  color?: boolean; // Commander sets color=false for --no-color
  config?: string;
  output?: string;
  ci?: boolean;
  offline?: boolean;
  yes?: boolean;
}

export interface CliIo {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  isTTY: boolean;
  prompt?: (question: string) => Promise<string>;
}

const DEFAULT_IO: CliIo = {
  stdout: (text) => process.stdout.write(text),
  stderr: (text) => process.stderr.write(text),
  isTTY: Boolean(process.stdin.isTTY && process.stdout.isTTY),
};

async function askQuestion(io: CliIo, question: string): Promise<string> {
  if (io.prompt) {
    return io.prompt(question);
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await rl.question(question);
  } finally {
    rl.close();
  }
}

function getTheme(opts: GlobalCliOptions): Theme {
  const noColor = opts.color === false || Boolean(opts.ci);
  return createTheme(shouldUseColor(noColor));
}

async function emitOutput(
  repoRoot: string,
  opts: GlobalCliOptions,
  content: string,
  io: CliIo,
): Promise<void> {
  if (opts.output) {
    await safeWriteFileAtomic(repoRoot, opts.output, content);
    if (!opts.quiet && !opts.json) {
      io.stdout(`Wrote output to ${opts.output}\n`);
    }
    return;
  }
  io.stdout(content);
}

function parseAdapterList(raw?: string): AdapterId[] | undefined {
  if (!raw) {
    return undefined;
  }
  const parts = raw
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
  const ids: AdapterId[] = [];
  for (const part of parts) {
    const parsed = AdapterIdSchema.safeParse(part);
    if (!parsed.success) {
      throw new DevContextError("INVALID_ADAPTER", `Unknown adapter "${part}".`, {
        suggestion: `Valid adapters: ${AdapterIdSchema.options.join(", ")}`,
      });
    }
    if (!ids.includes(parsed.data)) {
      ids.push(parsed.data);
    }
  }
  return ids;
}

export function createProgram(
  service: DevContextService = new DevContextService(),
  io: CliIo = DEFAULT_IO,
  cwdOverride?: string,
): { program: Command; getExitCode: () => ExitCodeValue } {
  let exitCode: ExitCodeValue = ExitCode.Success;
  const repoRoot = path.resolve(cwdOverride ?? process.cwd());

  const program = new Command();
  program
    .name("devcontext")
    .description(
      "Local-first CLI for evidence-backed, drift-checked, cross-assistant AI development context.",
    )
    .version(APP_VERSION, "-v, --version", "Display DevContext version")
    .option("--dry-run", "Preview actions without modifying files")
    .option("--json", "Emit machine-readable JSON output")
    .option("--verbose", "Show additional diagnostic details")
    .option("--quiet", "Suppress non-essential output")
    .option("--no-color", "Disable ANSI colors")
    .option(
      "--config <path>",
      "Path to config file relative to repository root",
      DEFAULT_CONFIG_REL_PATH,
    )
    .option("--output <path>", "Write command output to a file inside repository root")
    .option(
      "--ci",
      "Non-interactive CI mode (disables colors and prompts, fails on drift warnings)",
    )
    .option("--offline", "Confirm offline local-only operation (default behavior)")
    .option("-y, --yes", "Accept defaults without interactive prompts")
    .exitOverride()
    .configureOutput({
      writeOut: (str) => io.stdout(str),
      writeErr: (str) => io.stderr(str),
    });

  const getOpts = (): GlobalCliOptions => program.opts<GlobalCliOptions>();

  const runSafely = async (fn: () => Promise<ExitCodeValue | undefined>): Promise<void> => {
    try {
      const result = await fn();
      exitCode = result ?? ExitCode.Success;
    } catch (error) {
      if (error instanceof DevContextError) {
        exitCode = error.exitCode;
        const opts = getOpts();
        if (opts.json) {
          io.stdout(
            formatJson({
              ok: false,
              error: {
                code: error.code,
                message: error.message,
                suggestion: error.suggestion,
              },
            }),
          );
        } else {
          io.stderr(`[ERROR] ${error.code}: ${error.message}\n`);
          if (error.suggestion) {
            io.stderr(`Suggestion: ${error.suggestion}\n`);
          }
        }
      } else {
        exitCode = ExitCode.Error;
        const msg = error instanceof Error ? error.message : String(error);
        io.stderr(`[ERROR] ${msg}\n`);
      }
    }
  };

  // --- init ---
  program
    .command("init")
    .description("Initialize DevContext in the current repository with guided defaults")
    .option(
      "--adapters <list>",
      "Comma-separated adapters (e.g. agents-md,claude-code,antigravity)",
    )
    .option("--name <name>", "Override detected project name")
    .action(async (cmdOpts: { adapters?: string; name?: string }) => {
      await runSafely(async () => {
        const opts = getOpts();
        const theme = getTheme(opts);
        const interactive = io.isTTY && !opts.yes && !opts.ci && !opts.json;
        let selectedAdapters = parseAdapterList(cmdOpts.adapters);

        const previewBundle = await service.analyze(repoRoot, {
          configPath: opts.config,
          incremental: false,
          saveCache: false,
        });

        if (interactive && !opts.quiet) {
          io.stdout(theme.bold("DevContext Onboarding\n"));
          io.stdout(
            `Detected ${previewBundle.context.facts.length} facts, ` +
              `${previewBundle.context.existingInstructionFiles.length} existing AI instruction file(s), ` +
              `and ${previewBundle.context.recommendations.length} recommended rule(s).\n`,
          );
          if (previewBundle.context.existingInstructionFiles.length > 0) {
            io.stdout(
              `Existing files (preserved via managed sections): ${previewBundle.context.existingInstructionFiles.join(", ")}\n`,
            );
          }
          if (!selectedAdapters) {
            const answer = await askQuestion(
              io,
              "Select adapters (comma-separated) [agents-md,claude-code,antigravity]: ",
            );
            selectedAdapters = parseAdapterList(
              answer.trim() || "agents-md,claude-code,antigravity",
            );
          }
        }

        // Always preview before applying in interactive mode.
        const dryInit = await service.init(repoRoot, {
          configPath: opts.config,
          adapters: selectedAdapters,
          projectName: cmdOpts.name,
          dryRun: true,
          apply: false,
        });

        if (interactive && !opts.dryRun) {
          io.stdout("\nPlanned file changes:\n");
          for (const f of dryInit.syncResult.files) {
            io.stdout(`  - [${f.action.toUpperCase()}] ${f.relPath}\n`);
          }
          const confirm = (await askQuestion(io, "Apply these changes? (y/N): "))
            .trim()
            .toLowerCase();
          if (confirm !== "y" && confirm !== "yes") {
            io.stdout("Cancelled. No files were modified.\n");
            return ExitCode.Cancelled;
          }
        }

        const result = await service.init(repoRoot, {
          configPath: opts.config,
          adapters: selectedAdapters,
          projectName: cmdOpts.name,
          dryRun: Boolean(opts.dryRun),
          apply: !opts.dryRun,
        });

        if (opts.json) {
          await emitOutput(
            repoRoot,
            opts,
            formatJson({
              ok: result.syncResult.conflictCount === 0,
              dryRun: Boolean(opts.dryRun),
              wroteConfig: result.wroteConfig,
              wroteContext: result.wroteContext,
              adapters: result.config.adapters.enabled,
              files: result.syncResult.files.map((f) => ({
                adapterId: f.adapterId,
                relPath: f.relPath,
                action: f.action,
                conflictReason: f.conflictReason,
              })),
              backupId: result.syncResult.backupId,
              factsCount: result.snapshot.context.facts.length,
              unknownsCount: result.snapshot.context.unknowns.length,
            }),
            io,
          );
          return result.syncResult.conflictCount > 0 ? ExitCode.CheckFailed : ExitCode.Success;
        }

        const lines: string[] = [];
        lines.push(
          opts.dryRun
            ? theme.cyan("[DRY-RUN] Preview complete — no files were modified.")
            : theme.green("[PASS] DevContext initialized."),
        );
        lines.push(`Project: ${result.snapshot.context.project.name}`);
        lines.push(`Adapters: ${result.config.adapters.enabled.join(", ")}`);
        if (result.wroteConfig) {
          lines.push(`Created: ${opts.config ?? DEFAULT_CONFIG_REL_PATH}`);
        }
        if (result.wroteContext) {
          lines.push(`Updated: ${DEFAULT_CONTEXT_REL_PATH}`);
        }
        for (const f of result.syncResult.files) {
          const suffix = f.conflictReason ? ` (${f.conflictReason})` : "";
          lines.push(`  - [${f.action.toUpperCase()}] ${f.relPath}${suffix}`);
        }
        if (result.syncResult.backupId) {
          lines.push(`Backup created: ${result.syncResult.backupId}`);
        }
        if (!opts.quiet) {
          lines.push("");
          lines.push("Next steps:");
          lines.push("  1. Review generated AGENTS.md and run `devcontext check`.");
          lines.push("  2. Record key decisions with `devcontext memory add --title ...`.");
          lines.push("  3. Run `devcontext verify` (add `--execute` to run package scripts).");
        }
        await emitOutput(repoRoot, opts, `${lines.join("\n")}\n`, io);
        return result.syncResult.conflictCount > 0 ? ExitCode.CheckFailed : ExitCode.Success;
      });
    });

  // --- scan ---
  program
    .command("scan")
    .description("Scan repository safely and report evidence-backed detections")
    .option("--full", "Bypass incremental scan cache")
    .action(async (cmdOpts: { full?: boolean }) => {
      await runSafely(async () => {
        const opts = getOpts();
        const theme = getTheme(opts);
        const snapshot = await service.analyze(repoRoot, {
          configPath: opts.config,
          incremental: !cmdOpts.full,
          saveCache: !opts.dryRun,
        });

        const payload = opts.json
          ? formatJson(snapshot.context)
          : formatScanSummary(snapshot.context, theme);
        await emitOutput(repoRoot, opts, payload, io);
      });
    });

  // --- status ---
  program
    .command("status")
    .description("Show concise repository context freshness, drift, and memory status")
    .action(async () => {
      await runSafely(async () => {
        const opts = getOpts();
        const theme = getTheme(opts);
        const { snapshot, findings } = await service.check(repoRoot, { configPath: opts.config });
        const backups = await listBackups(repoRoot, snapshot.loadedConfig.config.sync.backupDir);

        const summary = {
          project: snapshot.context.project.name,
          initialized: snapshot.loadedConfig.exists,
          hasContextSnapshot: Boolean(snapshot.storedContext),
          contextFresh:
            snapshot.storedContext !== undefined &&
            snapshot.storedContext.repoFingerprint === snapshot.scan.fingerprint,
          packageManager: snapshot.context.project.packageManager ?? null,
          factsCount: snapshot.context.facts.length,
          decisionsCount: snapshot.decisions.length,
          activeRulesCount: snapshot.evaluatedRules.activeRules.length,
          conflictsCount: snapshot.context.conflicts.length,
          unknownsCount: snapshot.context.unknowns.length,
          driftCounts: {
            error: findings.filter((f) => f.severity === "error").length,
            warning: findings.filter((f) => f.severity === "warning").length,
            info: findings.filter((f) => f.severity === "info").length,
          },
          backupsCount: backups.length,
          enabledAdapters: snapshot.loadedConfig.config.adapters.enabled,
        };

        if (opts.json) {
          await emitOutput(repoRoot, opts, formatJson(summary), io);
          return;
        }

        const lines = [
          theme.bold(`DevContext Status — ${summary.project}`),
          `Config:   ${summary.initialized ? "initialized" : "not initialized (using defaults)"}`,
          `Context:  ${summary.hasContextSnapshot ? (summary.contextFresh ? "fresh" : "outdated") : "missing"}`,
          `Facts:    ${summary.factsCount} | Decisions: ${summary.decisionsCount} | Active rules: ${summary.activeRulesCount}`,
          `Unknowns: ${summary.unknownsCount} | Conflicts: ${summary.conflictsCount}`,
          `Drift:    ${summary.driftCounts.error} error(s), ${summary.driftCounts.warning} warning(s), ${summary.driftCounts.info} info`,
          `Adapters: ${summary.enabledAdapters.join(", ")}`,
          `Backups:  ${summary.backupsCount}`,
        ];
        await emitOutput(repoRoot, opts, `${lines.join("\n")}\n`, io);
      });
    });

  // --- generate ---
  program
    .command("generate")
    .description("Generate or refresh .devcontext/context.json without modifying assistant files")
    .action(async () => {
      await runSafely(async () => {
        const opts = getOpts();
        const theme = getTheme(opts);
        const snapshot = await service.analyze(repoRoot, {
          configPath: opts.config,
          incremental: true,
          saveCache: !opts.dryRun,
        });

        const serialized = serializeContext(snapshot.context);
        if (opts.output) {
          await emitOutput(repoRoot, opts, serialized, io);
          return;
        }

        if (!opts.dryRun) {
          await saveContext(repoRoot, snapshot.context, DEFAULT_CONTEXT_REL_PATH);
        }

        if (opts.json) {
          await emitOutput(
            repoRoot,
            opts,
            formatJson({
              ok: true,
              dryRun: Boolean(opts.dryRun),
              path: DEFAULT_CONTEXT_REL_PATH,
              repoFingerprint: snapshot.context.repoFingerprint,
              factsCount: snapshot.context.facts.length,
            }),
            io,
          );
          return;
        }

        const prefix = opts.dryRun ? "[DRY-RUN]" : "[PASS]";
        await emitOutput(
          repoRoot,
          opts,
          `${opts.dryRun ? theme.cyan(prefix) : theme.green(prefix)} ${opts.dryRun ? "Would write" : "Wrote"} ${DEFAULT_CONTEXT_REL_PATH} (${snapshot.context.facts.length} facts, fingerprint ${snapshot.context.repoFingerprint.slice(0, 12)}).\n`,
          io,
        );
      });
    });

  // --- sync ---
  program
    .command("sync")
    .description("Safely synchronize context.json and managed sections across enabled adapters")
    .action(async () => {
      await runSafely(async () => {
        const opts = getOpts();
        const theme = getTheme(opts);
        const { syncResult, wroteContext } = await service.sync(repoRoot, {
          configPath: opts.config,
          dryRun: Boolean(opts.dryRun),
        });

        if (opts.json) {
          await emitOutput(
            repoRoot,
            opts,
            formatJson({
              ok: syncResult.conflictCount === 0,
              dryRun: syncResult.dryRun,
              changedCount: syncResult.changedCount,
              conflictCount: syncResult.conflictCount,
              backupId: syncResult.backupId,
              wroteContext,
              files: syncResult.files.map((f) => ({
                adapterId: f.adapterId,
                relPath: f.relPath,
                action: f.action,
                addedLines: f.diff.addedLines,
                removedLines: f.diff.removedLines,
                conflictReason: f.conflictReason,
              })),
            }),
            io,
          );
          return syncResult.conflictCount > 0 ? ExitCode.CheckFailed : ExitCode.Success;
        }

        const lines: string[] = [];
        lines.push(
          syncResult.dryRun
            ? theme.cyan("[DRY-RUN] Sync preview (no files modified):")
            : syncResult.conflictCount > 0
              ? theme.red("[FAIL] Sync aborted due to conflicts:")
              : theme.green("[PASS] Sync complete:"),
        );
        for (const f of syncResult.files) {
          const stats =
            f.action === "create" || f.action === "update"
              ? ` (+${f.diff.addedLines}/-${f.diff.removedLines})`
              : "";
          const note = f.conflictReason ? ` — ${f.conflictReason}` : "";
          lines.push(`  - [${f.action.toUpperCase()}] ${f.relPath}${stats}${note}`);
        }
        if (wroteContext) {
          lines.push(`  - [UPDATED] ${DEFAULT_CONTEXT_REL_PATH}`);
        }
        if (syncResult.backupId) {
          lines.push(`Backup saved: ${syncResult.backupId}`);
        }
        await emitOutput(repoRoot, opts, `${lines.join("\n")}\n`, io);
        return syncResult.conflictCount > 0 ? ExitCode.CheckFailed : ExitCode.Success;
      });
    });

  // --- diff ---
  program
    .command("diff")
    .description("Show unified diff preview of pending managed-section changes")
    .action(async () => {
      await runSafely(async () => {
        const opts = getOpts();
        const theme = getTheme(opts);
        const { planned } = await service.diff(repoRoot, { configPath: opts.config });
        const changed = planned.filter((p) => p.action !== "unchanged");

        if (opts.json) {
          await emitOutput(
            repoRoot,
            opts,
            formatJson(
              changed.map((p) => ({
                adapterId: p.adapterId,
                relPath: p.relPath,
                action: p.action,
                addedLines: p.diff.addedLines,
                removedLines: p.diff.removedLines,
                unified: p.diff.unified,
                conflictReason: p.conflictReason,
              })),
            ),
            io,
          );
          return;
        }

        if (changed.length === 0) {
          await emitOutput(
            repoRoot,
            opts,
            `${theme.green("[PASS]")} All managed instruction files are up to date.\n`,
            io,
          );
          return;
        }

        const chunks: string[] = [];
        for (const p of changed) {
          if (p.action === "conflict") {
            chunks.push(
              `${theme.red("[CONFLICT]")} ${p.relPath}: ${p.conflictReason ?? "unknown"}\n`,
            );
          } else {
            chunks.push(p.diff.unified);
          }
        }
        await emitOutput(repoRoot, opts, chunks.join("\n"), io);
      });
    });

  // --- check ---
  program
    .command("check")
    .description("Detect context freshness issues, broken references, and cross-file drift")
    .option("--strict", "Treat warning-level drift findings as failures (exit code 2)")
    .action(async (cmdOpts: { strict?: boolean }) => {
      await runSafely(async () => {
        const opts = getOpts();
        const theme = getTheme(opts);
        const { findings } = await service.check(repoRoot, { configPath: opts.config });

        const errCount = findings.filter((f) => f.severity === "error").length;
        const warnCount = findings.filter((f) => f.severity === "warning").length;
        const shouldFail =
          errCount > 0 || ((Boolean(cmdOpts.strict) || Boolean(opts.ci)) && warnCount > 0);

        const output = opts.json
          ? formatJson({ ok: !shouldFail, findings })
          : formatDriftReport(findings, theme);
        await emitOutput(repoRoot, opts, output, io);
        return shouldFail ? ExitCode.CheckFailed : ExitCode.Success;
      });
    });

  // --- verify ---
  program
    .command("verify")
    .description("Run evidence-based verification checks (repo scripts require --execute)")
    .option("--execute", "Explicitly opt in to running detected package.json verification scripts")
    .action(async (cmdOpts: { execute?: boolean }) => {
      await runSafely(async () => {
        const opts = getOpts();
        const theme = getTheme(opts);
        const { report } = await service.verify(repoRoot, {
          configPath: opts.config,
          executeCommands: Boolean(cmdOpts.execute),
          onBeforeExecute: (cmdDisplay) => {
            if (!opts.json && !opts.quiet) {
              io.stdout(`[RUN ] Executing opted-in command: ${cmdDisplay}\n`);
            }
          },
        });

        const output = opts.json ? formatJson(report) : formatVerificationReport(report, theme);
        await emitOutput(repoRoot, opts, output, io);
        return report.hasFailures ? ExitCode.CheckFailed : ExitCode.Success;
      });
    });

  // --- doctor ---
  program
    .command("doctor")
    .description("Diagnose runtime, configuration, context snapshot, adapters, and backups")
    .action(async () => {
      await runSafely(async () => {
        const opts = getOpts();
        const theme = getTheme(opts);
        const { checks } = await service.doctor(repoRoot, { configPath: opts.config });
        const failed = checks.some((c) => c.status === "FAIL");

        if (opts.json) {
          await emitOutput(repoRoot, opts, formatJson({ ok: !failed, checks }), io);
          return failed ? ExitCode.CheckFailed : ExitCode.Success;
        }

        const lines = [theme.bold("DevContext Doctor"), ""];
        for (const c of checks) {
          const tag =
            c.status === "PASS"
              ? theme.green("[PASS]")
              : c.status === "WARNING"
                ? theme.yellow("[WARN]")
                : theme.red("[FAIL]");
          lines.push(`${tag} ${c.name}: ${c.detail}`);
          if (c.suggestion) {
            lines.push(`       Suggestion: ${c.suggestion}`);
          }
        }
        await emitOutput(repoRoot, opts, `${lines.join("\n")}\n`, io);
        return failed ? ExitCode.CheckFailed : ExitCode.Success;
      });
    });

  // --- explain ---
  program
    .command("explain")
    .description("Explain provenance, evidence, and rationale for a fact, rule, or drift finding")
    .argument("[target]", "Fact ID, rule ID, or drift finding ID/code")
    .action(async (target?: string) => {
      await runSafely(async () => {
        const opts = getOpts();
        const { snapshot, findings } = await service.check(repoRoot, { configPath: opts.config });

        if (!target) {
          const payload = {
            project: snapshot.context.project.name,
            facts: snapshot.context.facts.map((f) => ({
              id: f.id,
              name: f.name,
              confidence: f.confidence,
              evidenceCount: f.evidence.length,
            })),
            rules: snapshot.evaluatedRules.activeRules.map((r) => ({ id: r.id, title: r.title })),
            driftFindings: findings.map((f) => ({ id: f.id, code: f.code, file: f.file })),
          };
          if (opts.json) {
            await emitOutput(repoRoot, opts, formatJson(payload), io);
            return;
          }
          const lines = [
            `Pass an ID to inspect provenance, for example:`,
            `  devcontext explain <fact-id|rule-id|DRIFT-001>`,
            "",
            `Available fact IDs (sample): ${
              snapshot.context.facts
                .slice(0, 8)
                .map((f) => f.id)
                .join(", ") || "(none)"
            }`,
            `Active rule IDs: ${snapshot.evaluatedRules.activeRules.map((r) => r.id).join(", ") || "(none)"}`,
            `Drift finding IDs: ${findings.map((f) => f.id).join(", ") || "(none)"}`,
          ];
          await emitOutput(repoRoot, opts, `${lines.join("\n")}\n`, io);
          return;
        }

        const q = target.toLowerCase();
        const fact = snapshot.context.facts.find((f) => f.id.toLowerCase() === q);
        if (fact) {
          await emitOutput(
            repoRoot,
            opts,
            opts.json
              ? formatJson({ kind: "fact", item: fact })
              : [
                  `Fact: ${fact.id} — ${fact.name}: ${fact.value}`,
                  `Confidence: ${fact.confidence} | Support: ${fact.supportLevel}`,
                  "Evidence:",
                  ...fact.evidence.map(
                    (e) =>
                      `  - [${e.kind}] ${e.source}${e.location ? `#${e.location}` : ""}: ${e.detail}`,
                  ),
                ].join("\n") + "\n",
            io,
          );
          return;
        }

        const rule = [
          ...snapshot.evaluatedRules.activeRules,
          ...snapshot.evaluatedRules.disabledRules,
        ].find((r) => r.id.toLowerCase() === q);
        if (rule) {
          await emitOutput(
            repoRoot,
            opts,
            opts.json
              ? formatJson({ kind: "rule", item: rule })
              : [
                  `Rule: ${rule.id} — ${rule.title}`,
                  `Category: ${rule.category} | Severity: ${rule.severity} | Priority: ${rule.sourcePriority}`,
                  `Automatically verifiable: ${rule.automaticallyVerifiable ? "yes" : "no (advisory)"}`,
                  `Reason: ${rule.reason}`,
                  `Evidence required: ${rule.evidenceRequired}`,
                  `Verification: ${rule.verificationMethod}`,
                  `Remediation: ${rule.remediation}`,
                ].join("\n") + "\n",
            io,
          );
          return;
        }

        const finding = findings.find(
          (f) => f.id.toLowerCase() === q || f.code.toLowerCase() === q,
        );
        if (finding) {
          await emitOutput(
            repoRoot,
            opts,
            opts.json
              ? formatJson({ kind: "drift", item: finding })
              : [
                  `Drift Finding: ${finding.id} (${finding.code})`,
                  `Location: ${finding.file}${finding.line ? `:${finding.line}` : ""}`,
                  `Severity: ${finding.severity} | Certainty: ${finding.certainty} | Safe auto-fix: ${finding.safeAutoFix ? "yes" : "no"}`,
                  `Expected: ${finding.expected}`,
                  `Observed: ${finding.observed}`,
                  `Evidence: ${finding.evidence}`,
                  `Explanation: ${finding.explanation}`,
                  `Suggested correction: ${finding.suggestedCorrection}`,
                ].join("\n") + "\n",
            io,
          );
          return;
        }

        throw new DevContextError(
          "ITEM_NOT_FOUND",
          `No fact, rule, or drift finding matched "${target}".`,
          { suggestion: "Run `devcontext explain` with no arguments to list available IDs." },
        );
      });
    });

  // --- rules ---
  const rulesCmd = program
    .command("rules")
    .description("Inspect active engineering rules and contradictions");
  rulesCmd
    .command("list", { isDefault: true })
    .description("List applicable rules and their verification mode")
    .action(async () => {
      await runSafely(async () => {
        const opts = getOpts();
        const snapshot = await service.analyze(repoRoot, { configPath: opts.config });
        if (opts.json) {
          await emitOutput(repoRoot, opts, formatJson(snapshot.evaluatedRules), io);
          return;
        }
        const lines = [`Active rules (${snapshot.evaluatedRules.activeRules.length}):`];
        for (const r of snapshot.evaluatedRules.activeRules) {
          const mode = r.automaticallyVerifiable ? "verifiable" : "advisory";
          lines.push(`  - ${r.id} [${r.severity}/${mode}] (${r.category}) ${r.title}`);
        }
        if (snapshot.evaluatedRules.contradictions.length > 0) {
          lines.push("");
          lines.push(`Contradictions (${snapshot.evaluatedRules.contradictions.length}):`);
          for (const c of snapshot.evaluatedRules.contradictions) {
            lines.push(`  - [ERROR] ${c.title}: ${c.description}`);
          }
        }
        await emitOutput(repoRoot, opts, `${lines.join("\n")}\n`, io);
      });
    });
  rulesCmd
    .command("conflicts")
    .description("Show contradictory engineering rules")
    .action(async () => {
      await runSafely(async () => {
        const opts = getOpts();
        const snapshot = await service.analyze(repoRoot, { configPath: opts.config });
        const contradictions = snapshot.evaluatedRules.contradictions;
        await emitOutput(
          repoRoot,
          opts,
          opts.json
            ? formatJson(contradictions)
            : contradictions.length === 0
              ? "[PASS] No contradictory rules detected.\n"
              : `${contradictions.map((c) => `[ERROR] ${c.id}: ${c.description}`).join("\n")}\n`,
          io,
        );
        return contradictions.length > 0 ? ExitCode.CheckFailed : ExitCode.Success;
      });
    });

  // --- memory ---
  const memoryCmd = program
    .command("memory")
    .description("Manage Architecture Decision Records (ADRs) and project memory");

  memoryCmd
    .command("list", { isDefault: true })
    .description("List recorded architecture decisions")
    .action(async () => {
      await runSafely(async () => {
        const opts = getOpts();
        const loaded = await loadConfig(repoRoot, opts.config ?? DEFAULT_CONFIG_REL_PATH);
        const records = await listDecisions(repoRoot, loaded.config.memory.decisionsDir);
        if (opts.json) {
          await emitOutput(repoRoot, opts, formatJson(records), io);
          return;
        }
        if (records.length === 0) {
          await emitOutput(
            repoRoot,
            opts,
            "No architecture decisions recorded yet. Add one with `devcontext memory add --title ... --context ... --decision ...`.\n",
            io,
          );
          return;
        }
        const lines = records.map(
          (r) => `- ${r.id} [${r.status}] (${r.date}) ${r.title} — ${r.filePath}`,
        );
        await emitOutput(repoRoot, opts, `${lines.join("\n")}\n`, io);
      });
    });

  memoryCmd
    .command("add")
    .description("Add a new MADR-compatible Architecture Decision Record")
    .requiredOption("--title <title>", "Decision title")
    .requiredOption("--context <text>", "Context and problem statement")
    .requiredOption("--decision <text>", "Chosen decision")
    .option("--alternative <item...>", "Alternatives considered")
    .option("--consequence <item...>", "Positive or negative consequences")
    .option("--file <path...>", "Related repository files")
    .option("--tag <tag...>", "Classification tags")
    .option("--status <status>", "Initial status (accepted|proposed|draft)", "accepted")
    .action(
      async (cmdOpts: {
        title: string;
        context: string;
        decision: string;
        alternative?: string[];
        consequence?: string[];
        file?: string[];
        tag?: string[];
        status: string;
      }) => {
        await runSafely(async () => {
          const opts = getOpts();
          const statusParsed = AdrStatusSchema.safeParse(cmdOpts.status);
          if (!statusParsed.success) {
            throw new DevContextError("INVALID_STATUS", `Invalid ADR status "${cmdOpts.status}".`, {
              suggestion: `Allowed: ${AdrStatusSchema.options.join(", ")}`,
            });
          }
          const loaded = await loadConfig(repoRoot, opts.config ?? DEFAULT_CONFIG_REL_PATH);
          if (opts.dryRun) {
            await emitOutput(
              repoRoot,
              opts,
              opts.json
                ? formatJson({ dryRun: true, title: cmdOpts.title })
                : `[DRY-RUN] Would create ADR titled "${cmdOpts.title}".\n`,
              io,
            );
            return;
          }
          const created = await addDecision(repoRoot, loaded.config.memory.decisionsDir, {
            title: cmdOpts.title,
            context: cmdOpts.context,
            decision: cmdOpts.decision,
            alternatives: cmdOpts.alternative,
            consequences: cmdOpts.consequence,
            relatedFiles: cmdOpts.file,
            tags: cmdOpts.tag,
            status: statusParsed.data,
          });
          await emitOutput(
            repoRoot,
            opts,
            opts.json
              ? formatJson(created)
              : `[PASS] Created ${created.id} at ${created.filePath}\n`,
            io,
          );
        });
      },
    );

  memoryCmd
    .command("search")
    .description("Search architecture decisions by keyword")
    .argument("<query>", "Search term")
    .action(async (query: string) => {
      await runSafely(async () => {
        const opts = getOpts();
        const loaded = await loadConfig(repoRoot, opts.config ?? DEFAULT_CONFIG_REL_PATH);
        const records = await listDecisions(repoRoot, loaded.config.memory.decisionsDir);
        const matches = searchDecisions(records, query);
        await emitOutput(
          repoRoot,
          opts,
          opts.json
            ? formatJson(matches)
            : matches.length === 0
              ? `No decisions matched "${query}".\n`
              : `${matches.map((r) => `- ${r.id} [${r.status}] ${r.title} (${r.filePath})`).join("\n")}\n`,
          io,
        );
      });
    });

  memoryCmd
    .command("review")
    .description("Display full details for a specific Architecture Decision Record")
    .argument("<id>", "Decision ID (e.g. ADR-0001)")
    .action(async (id: string) => {
      await runSafely(async () => {
        const opts = getOpts();
        const loaded = await loadConfig(repoRoot, opts.config ?? DEFAULT_CONFIG_REL_PATH);
        const records = await listDecisions(repoRoot, loaded.config.memory.decisionsDir);
        const found = records.find((r) => r.id.toUpperCase() === id.toUpperCase());
        if (!found) {
          throw new DevContextError("ADR_NOT_FOUND", `Decision "${id}" was not found.`);
        }
        await emitOutput(
          repoRoot,
          opts,
          opts.json
            ? formatJson(found)
            : [
                `${found.id}: ${found.title}`,
                `Status: ${found.status} | Date: ${found.date} | File: ${found.filePath}`,
                "",
                `Context: ${found.context}`,
                `Decision: ${found.decision}`,
                `Alternatives: ${found.alternatives.join("; ") || "(none)"}`,
                `Consequences: ${found.consequences.join("; ") || "(none)"}`,
                `Related files: ${found.relatedFiles.join(", ") || "(none)"}`,
              ].join("\n") + "\n",
          io,
        );
      });
    });

  memoryCmd
    .command("update")
    .description("Update status or fields on an existing ADR")
    .argument("<id>", "Decision ID")
    .option("--status <status>", "New status")
    .option("--decision <text>", "Updated decision text")
    .action(async (id: string, cmdOpts: { status?: string; decision?: string }) => {
      await runSafely(async () => {
        const opts = getOpts();
        const loaded = await loadConfig(repoRoot, opts.config ?? DEFAULT_CONFIG_REL_PATH);
        const records = await listDecisions(repoRoot, loaded.config.memory.decisionsDir);
        const existing = records.find((r) => r.id.toUpperCase() === id.toUpperCase());
        if (!existing) {
          throw new DevContextError("ADR_NOT_FOUND", `Decision "${id}" was not found.`);
        }
        let nextStatus = existing.status;
        if (cmdOpts.status) {
          const parsed = AdrStatusSchema.safeParse(cmdOpts.status);
          if (!parsed.success) {
            throw new DevContextError("INVALID_STATUS", `Invalid ADR status "${cmdOpts.status}".`);
          }
          nextStatus = parsed.data;
        }
        const updated = await updateDecision(repoRoot, existing, {
          status: nextStatus,
          decision: cmdOpts.decision,
        });
        await emitOutput(
          repoRoot,
          opts,
          opts.json
            ? formatJson(updated)
            : `[PASS] Updated ${updated.id} (${updated.status}) at ${updated.filePath}\n`,
          io,
        );
      });
    });

  memoryCmd
    .command("supersede")
    .description("Supersede an existing ADR with a new linked decision")
    .argument("<oldId>", "Decision ID being superseded")
    .requiredOption("--title <title>", "New decision title")
    .requiredOption("--context <text>", "Context for the new decision")
    .requiredOption("--decision <text>", "New chosen decision")
    .action(
      async (oldId: string, cmdOpts: { title: string; context: string; decision: string }) => {
        await runSafely(async () => {
          const opts = getOpts();
          const loaded = await loadConfig(repoRoot, opts.config ?? DEFAULT_CONFIG_REL_PATH);
          const result = await supersedeDecision(
            repoRoot,
            loaded.config.memory.decisionsDir,
            oldId,
            {
              title: cmdOpts.title,
              context: cmdOpts.context,
              decision: cmdOpts.decision,
            },
          );
          await emitOutput(
            repoRoot,
            opts,
            opts.json
              ? formatJson(result)
              : `[PASS] ${result.previous.id} superseded by ${result.replacement.id} (${result.replacement.filePath})\n`,
            io,
          );
        });
      },
    );

  // --- adapters ---
  const adaptersCmd = program
    .command("adapters")
    .description("Inspect AI assistant adapters, detection results, and compatibility matrix");

  adaptersCmd
    .command("list", { isDefault: true })
    .description("List supported adapters and whether they are enabled")
    .action(async () => {
      await runSafely(async () => {
        const opts = getOpts();
        const loaded = await loadConfig(repoRoot, opts.config ?? DEFAULT_CONFIG_REL_PATH);
        const all = service.getAllAdapters();
        const rows = all.map((a) => ({
          id: a.id,
          displayName: a.displayName,
          enabled: loaded.config.adapters.enabled.includes(a.id),
          targetPaths: a.compatibility.targetPaths,
          docsCheckedDate: a.compatibility.docsCheckedDate,
          liveIdeVerified: a.compatibility.liveIdeVerified,
        }));
        if (opts.json) {
          await emitOutput(repoRoot, opts, formatJson(rows), io);
          return;
        }
        const lines = rows.map(
          (r) =>
            `- ${r.id} [${r.enabled ? "enabled" : "disabled"}] ${r.displayName} -> ${r.targetPaths.join(", ")} (docs checked ${r.docsCheckedDate}, live IDE verified: ${r.liveIdeVerified ? "yes" : "no"})`,
        );
        await emitOutput(repoRoot, opts, `${lines.join("\n")}\n`, io);
      });
    });

  adaptersCmd
    .command("detect")
    .description("Detect existing assistant instruction files in this repository")
    .action(async () => {
      await runSafely(async () => {
        const opts = getOpts();
        const results = [];
        for (const a of service.getAllAdapters()) {
          results.push(await a.detect(repoRoot));
        }
        if (opts.json) {
          await emitOutput(repoRoot, opts, formatJson(results), io);
          return;
        }
        const lines = results.map(
          (r) =>
            `- ${r.adapterId}: ${r.detectedFiles.length > 0 ? r.detectedFiles.join(", ") : "(none)"} [managed: ${r.hasManagedSection ? "yes" : "no"}]`,
        );
        await emitOutput(repoRoot, opts, `${lines.join("\n")}\n`, io);
      });
    });

  adaptersCmd
    .command("validate")
    .description("Validate target instruction files for marker errors or platform limits")
    .action(async () => {
      await runSafely(async () => {
        const opts = getOpts();
        const issues = [];
        for (const a of service.getAllAdapters()) {
          const found = await a.validate(repoRoot);
          for (const issue of found) {
            issues.push({ adapterId: a.id, ...issue });
          }
        }
        const hasError = issues.some((i) => i.severity === "error");
        await emitOutput(
          repoRoot,
          opts,
          opts.json
            ? formatJson({ ok: !hasError, issues })
            : issues.length === 0
              ? "[PASS] No adapter validation issues found.\n"
              : `${issues.map((i) => `[${i.severity.toUpperCase()}] ${i.adapterId} (${i.file}): ${i.message}`).join("\n")}\n`,
          io,
        );
        return hasError ? ExitCode.CheckFailed : ExitCode.Success;
      });
    });

  adaptersCmd
    .command("matrix")
    .description("Display compatibility matrix metadata")
    .action(async () => {
      await runSafely(async () => {
        const opts = getOpts();
        const matrix = getCompatibilityMatrix();
        await emitOutput(
          repoRoot,
          opts,
          opts.json
            ? formatJson(matrix)
            : `${matrix.map((m) => `- ${m.displayName} (${m.id}): ${m.targetPaths.join(", ")} | ${m.formatNote} | docs: ${m.docsSource} (${m.docsCheckedDate})`).join("\n")}\n`,
          io,
        );
      });
    });

  // --- restore ---
  program
    .command("restore")
    .description("Restore files from a DevContext backup snapshot")
    .argument("[backupId]", "Backup ID (defaults to latest)")
    .option("--list", "List available backup snapshots")
    .option("--force", "Overwrite files even if modified after backup")
    .action(async (backupId: string | undefined, cmdOpts: { list?: boolean; force?: boolean }) => {
      await runSafely(async () => {
        const opts = getOpts();
        if (cmdOpts.list) {
          const backups = await service.listAvailableBackups(repoRoot, opts.config);
          await emitOutput(
            repoRoot,
            opts,
            opts.json
              ? formatJson(backups)
              : backups.length === 0
                ? "No backups available.\n"
                : `${backups.map((b) => `- ${b.id} (${b.createdAt}, ${b.entries.length} file(s))`).join("\n")}\n`,
            io,
          );
          return;
        }

        if (opts.dryRun) {
          const backups = await service.listAvailableBackups(repoRoot, opts.config);
          const target = backupId ? backups.find((b) => b.id === backupId) : backups[0];
          if (!target) {
            throw new DevContextError("NO_BACKUPS", "No matching backup found to preview.");
          }
          await emitOutput(
            repoRoot,
            opts,
            opts.json
              ? formatJson({ dryRun: true, backup: target })
              : `[DRY-RUN] Would restore backup ${target.id} (${target.entries.length} file(s)).\n`,
            io,
          );
          return;
        }

        const result = await service.restore(repoRoot, backupId, {
          configPath: opts.config,
          force: Boolean(cmdOpts.force),
        });
        if (opts.json) {
          await emitOutput(repoRoot, opts, formatJson({ ok: true, ...result }), io);
          return;
        }
        const lines = [
          `[PASS] Restored backup ${result.backupId}`,
          `  Restored: ${result.restoredFiles.length} file(s)`,
          `  Removed (created by sync): ${result.removedFiles.length} file(s)`,
          `  Skipped: ${result.skippedFiles.length} file(s)`,
        ];
        for (const s of result.skippedFiles) {
          lines.push(`    - ${s.relPath}: ${s.reason}`);
        }
        await emitOutput(repoRoot, opts, `${lines.join("\n")}\n`, io);
      });
    });

  return { program, getExitCode: () => exitCode };
}

export async function runCli(
  argv: string[] = process.argv,
  io: CliIo = DEFAULT_IO,
  cwdOverride?: string,
): Promise<ExitCodeValue> {
  const { program, getExitCode } = createProgram(new DevContextService(), io, cwdOverride);
  try {
    await program.parseAsync(argv);
    return getExitCode();
  } catch (error) {
    // Commander throws CommanderError for --help / --version / parse errors under exitOverride().
    const err = error as { code?: string; exitCode?: number };
    if (err.code === "commander.helpDisplayed" || err.code === "commander.version") {
      return ExitCode.Success;
    }
    return ExitCode.Error;
  }
}
