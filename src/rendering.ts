import { verifyLessonApproval } from "./approval.js";
import { escapeTerminal, isValidIdentifier, redactSensitiveText } from "./security.js";
import { DETECTOR_ID, DETECTOR_VERSION } from "./types.js";
import type { CheckReport, LessonRecord, ReplaySummary } from "./types.js";

function normalizeCmp(relPath: string): string {
  const posix = relPath.replace(/\\/g, "/");
  return process.platform === "win32" ? posix.toLowerCase() : posix;
}

export function safeText(input: string): string {
  return escapeTerminal(redactSensitiveText(input));
}

export function renderReplaySummary(summary: ReplaySummary): string {
  const lines = [
    `Detector: ${safeText(summary.detectorId)}@${safeText(summary.detectorVersion)}`,
    `Overall static replay: ${summary.passed ? "PASS" : "FAIL"}`,
    `Tautology check (negative control silent): ${summary.tautologyCheckPassed ? "PASS" : "FAIL"}`,
    `Dead-detector check (flags before + recurrence): ${summary.deadDetectorCheckPassed ? "PASS" : "FAIL"}`,
    "",
    "Case results (expected vs observed):",
  ];
  for (const o of summary.outcomes) {
    const tag = o.passed ? "[PASS]" : "[FAIL]";
    lines.push(
      `  ${tag} ${safeText(o.caseId)} (${safeText(o.label)}): expected=${o.expectedMatch ? "flag" : "silent"} observed=${o.observedMatch ? "flag" : "silent"}`,
    );
  }
  lines.push("");
  lines.push(`Behavioral note: ${safeText(summary.behavioralTestsNote)}`);
  return `${lines.join("\n")}\n`;
}

export function renderCheckReport(report: CheckReport): string {
  const lines = [
    `Check file: ${safeText(report.file)} (baseline: ${report.baselineProvided ? "yes" : "no"})`,
    `Incomplete: ${report.incomplete ? "YES (exit 3 — not a clean pass)" : "no"}`,
  ];

  if (report.findings.length === 0) {
    lines.push(
      report.incomplete
        ? "[INCOMPLETE] No findings emitted, but check did not complete cleanly."
        : "[OK] No approved scoped lessons matched this file.",
    );
  } else {
    lines.push(`Findings (${report.findings.length}):`);
    for (const f of report.findings) {
      lines.push(
        `  - [${f.classification}] ${safeText(f.lessonId)} at ${safeText(f.file)}:${f.line}:${f.column}`,
      );
      lines.push(`    Reason: ${safeText(f.reason)}`);
      lines.push(`    Next:   ${safeText(f.nextStep)}`);
    }
  }

  if (report.skippedLessons.length > 0) {
    lines.push(`Skipped lessons (${report.skippedLessons.length}):`);
    for (const s of report.skippedLessons) {
      lines.push(`  - ${safeText(s.lessonId)}: ${safeText(s.reason)}`);
    }
  }

  if (report.coverageWarnings.length > 0) {
    lines.push(`Coverage warnings (${report.coverageWarnings.length}):`);
    for (const w of report.coverageWarnings.slice(0, 10)) {
      lines.push(`  - [${w.code}] line ${w.line}:${w.column} — ${safeText(w.detail)}`);
    }
    if (report.coverageWarnings.length > 10) {
      lines.push(`  - ...and ${report.coverageWarnings.length - 10} more.`);
    }
  }

  return `${lines.join("\n")}\n`;
}

export interface ContextRenderResult {
  includedCount: number;
  text: string;
  entries: {
    lessonId: string;
    detectorId: string;
    detectorVersion: string;
    propertyName: string;
    intent: string;
    mode: string;
    expiresAt: string;
  }[];
  boundaryDisclosure: string;
}

const BOUNDARY_DISCLOSURE =
  "Local preview only. No automatic assistant injection. Manually pasting this summary into a hosted AI assistant crosses the offline privacy boundary.";

/**
 * Generates a short, bounded, fixed-template summary from APPROVED matching lessons only.
 * Security invariant: NEVER inserts raw source code, user-controlled prose, comments,
 * filenames, paths, or repository instructions into the output.
 */
export function renderSafeContextSummary(
  targetRelFile: string,
  lessons: readonly LessonRecord[],
  projectBindingId: string,
  hmacKey: Buffer,
  now: Date = new Date(),
): ContextRenderResult {
  const fileCmp = normalizeCmp(targetRelFile);
  const entries: ContextRenderResult["entries"] = [];

  for (const lesson of lessons) {
    if (entries.length >= 10) {
      break;
    }
    const approval = verifyLessonApproval(lesson, projectBindingId, hmacKey, now, DETECTOR_VERSION);
    if (!approval.valid) {
      continue;
    }
    if (normalizeCmp(lesson.scope.relativeFile) !== fileCmp) {
      continue;
    }
    if (!lesson.detector || lesson.detector.id !== DETECTOR_ID) {
      continue;
    }
    if (!isValidIdentifier(lesson.detector.parameters.propertyName)) {
      continue;
    }
    if (lesson.intent !== "preserve-falsy-numeric-zero") {
      continue;
    }
    entries.push({
      lessonId: lesson.id,
      detectorId: lesson.detector.id,
      detectorVersion: lesson.detector.version,
      propertyName: lesson.detector.parameters.propertyName,
      intent: "preserve-falsy-numeric-zero",
      mode: lesson.mode === "fail-on-match" ? "fail-on-match" : "warning",
      expiresAt: lesson.expiresAt ?? "unknown",
    });
  }

  if (entries.length === 0) {
    return {
      includedCount: 0,
      entries: [],
      text: [
        "Reviewed lessons summary (fixed template, zero source/prose/path fields):",
        "- No approved, non-expired lessons apply to the selected file.",
        "",
        `Disclosure: ${BOUNDARY_DISCLOSURE}`,
        "",
      ].join("\n"),
      boundaryDisclosure: BOUNDARY_DISCLOSURE,
    };
  }

  const lines = ["Reviewed lessons summary (fixed template, zero source/prose/path fields):"];
  for (const e of entries) {
    lines.push(
      `- [${e.lessonId}] Rule ${e.detectorId}@${e.detectorVersion} (${e.mode}, expires ${e.expiresAt.slice(0, 10)}): ` +
        `For property "${e.propertyName}", numeric 0 is a valid value; prefer nullish coalescing (??) over logical OR (||) for non-string defaults.`,
    );
  }
  lines.push("");
  lines.push(`Disclosure: ${BOUNDARY_DISCLOSURE}`);

  return {
    includedCount: entries.length,
    entries,
    text: `${lines.join("\n")}\n`,
    boundaryDisclosure: BOUNDARY_DISCLOSURE,
  };
}
