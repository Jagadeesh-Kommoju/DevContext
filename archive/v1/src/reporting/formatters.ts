import type { ProjectContext } from "../context/index.js";
import type { DriftFinding, VerificationReport, CheckStatus } from "../verification/index.js";
import type { Theme } from "../utils/index.js";
import { stableStringify } from "../utils/index.js";

function statusTag(status: CheckStatus, theme: Theme): string {
  switch (status) {
    case "PASS":
      return theme.green("[PASS]");
    case "FAIL":
      return theme.red("[FAIL]");
    case "WARNING":
      return theme.yellow("[WARN]");
    case "SKIPPED":
      return theme.dim("[SKIP]");
    case "UNKNOWN":
      return theme.cyan("[UNK ]");
    case "NOT_APPLICABLE":
      return theme.dim("[N/A ]");
  }
}

export function formatJson(payload: unknown): string {
  return stableStringify(payload, 2);
}

export function formatScanSummary(context: ProjectContext, theme: Theme): string {
  const lines: string[] = [];
  lines.push(theme.bold(`Project: ${context.project.name}`));
  if (context.project.packageManager) {
    lines.push(`Package manager: ${context.project.packageManager}`);
  }
  lines.push(
    `Indexed: ${context.scanStats.fileCount} files, ${context.scanStats.directoryCount} dirs in ${context.scanStats.durationMs} ms ` +
      `(skipped: ${context.scanStats.skippedIgnored} ignored, ${context.scanStats.skippedSensitive} sensitive, ${context.scanStats.skippedSymlinks} symlinks)`,
  );

  if (context.scanStats.cacheHits > 0 || context.scanStats.cacheMisses > 0) {
    lines.push(
      `Cache: ${context.scanStats.cacheHits} hits, ${context.scanStats.cacheMisses} misses`,
    );
  }

  lines.push("");
  lines.push(theme.bold(`Detected facts (${context.facts.length}):`));
  for (const fact of context.facts) {
    const ver = fact.version ? ` (${fact.version})` : "";
    const level = fact.supportLevel === "basic" ? " [basic]" : "";
    const src = fact.evidence[0]?.source ?? "unknown";
    lines.push(`  - [${fact.category}] ${fact.name}: ${fact.value}${ver}${level} (source: ${src})`);
  }

  if (context.decisions.length > 0) {
    lines.push("");
    lines.push(theme.bold(`Accepted/recorded decisions (${context.decisions.length}):`));
    for (const d of context.decisions) {
      lines.push(`  - ${d.id} [${d.status}] ${d.title} (${d.filePath})`);
    }
  }

  if (context.conflicts.length > 0) {
    lines.push("");
    lines.push(theme.bold(`Conflicts (${context.conflicts.length}):`));
    for (const c of context.conflicts) {
      lines.push(`  - [${c.severity.toUpperCase()}] ${c.title}: ${c.description}`);
    }
  }

  if (context.unknowns.length > 0) {
    lines.push("");
    lines.push(theme.bold(`Unknowns (${context.unknowns.length}):`));
    for (const u of context.unknowns) {
      lines.push(`  - ${u.topic}: ${u.reason}`);
    }
  }

  if (context.unsupportedTechnologies.length > 0) {
    lines.push("");
    lines.push(theme.bold("Unsupported / basic-only technologies:"));
    for (const item of context.unsupportedTechnologies) {
      lines.push(`  - ${item}`);
    }
  }

  return `${lines.join("\n")}\n`;
}

export function formatDriftReport(findings: readonly DriftFinding[], theme: Theme): string {
  if (findings.length === 0) {
    return `${theme.green("[PASS]")} No context drift findings detected.\n`;
  }

  const lines: string[] = [theme.bold(`Context drift findings (${findings.length}):`), ""];

  for (const f of findings) {
    const loc = f.line !== undefined ? `${f.file}:${f.line}` : f.file;
    const sev =
      f.severity === "error"
        ? theme.red("[ERROR]")
        : f.severity === "warning"
          ? theme.yellow("[WARN ]")
          : theme.cyan("[INFO ]");
    const autoFix = f.safeAutoFix ? "auto-fix: yes" : "auto-fix: manual";
    lines.push(`${sev} ${f.id} (${f.code}, ${f.certainty}, ${autoFix}) — ${loc}`);
    lines.push(`  Expected: ${f.expected}`);
    lines.push(`  Observed: ${f.observed}`);
    lines.push(`  Evidence: ${f.evidence}`);
    lines.push(`  Fix:      ${f.suggestedCorrection}`);
    lines.push("");
  }

  return `${lines.join("\n")}\n`;
}

export function formatVerificationReport(report: VerificationReport, theme: Theme): string {
  const lines: string[] = [theme.bold("Verification Report"), ""];

  for (const check of report.checks) {
    lines.push(`${statusTag(check.status, theme)} ${check.name} (${check.id})`);
    lines.push(`       ${check.summary}`);
    lines.push(`       Evidence: ${check.evidence}`);
    if (check.limitation) {
      lines.push(`       Limit:    ${check.limitation}`);
    }
  }

  lines.push("");
  const c = report.counts;
  lines.push(
    theme.bold(
      `Summary: PASS=${c.PASS} FAIL=${c.FAIL} WARNING=${c.WARNING} SKIPPED=${c.SKIPPED} UNKNOWN=${c.UNKNOWN} N/A=${c.NOT_APPLICABLE}`,
    ),
  );
  if (!report.executedRepositoryCommands && c.SKIPPED > 0) {
    lines.push(
      "Note: Skipped repository commands are NOT counted as passing. Pass --execute after reviewing package.json scripts to run them.",
    );
  }
  return `${lines.join("\n")}\n`;
}
