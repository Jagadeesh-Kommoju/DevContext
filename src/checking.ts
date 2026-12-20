import { verifyLessonApproval } from "./approval.js";
import { getBuiltinDetector } from "./detectors.js";
import { parseSourceSyntax } from "./parsing.js";
import { DETECTOR_VERSION, EXIT } from "./types.js";
import type { CheckReport, Finding, LessonRecord, ParsedSource } from "./types.js";

function normalizeCmp(relPath: string): string {
  const posix = relPath.replace(/\\/g, "/");
  return process.platform === "win32" ? posix.toLowerCase() : posix;
}

export interface CheckFileInput {
  relPath: string;
  sourceText: string;
  baselineText?: string;
  lessons: readonly LessonRecord[];
  projectBindingId: string;
  hmacKey: Buffer;
  failOnMatch?: boolean;
  now?: Date;
}

export function checkSourceFile(input: CheckFileInput): CheckReport {
  const now = input.now ?? new Date();
  const parsed = parseSourceSyntax(input.relPath, input.sourceText);
  const baselineParsed: ParsedSource | undefined =
    input.baselineText !== undefined
      ? parseSourceSyntax(input.relPath, input.baselineText)
      : undefined;

  const findings: Finding[] = [];
  const skippedLessons: { lessonId: string; reason: string }[] = [];
  let incomplete = parsed.incomplete || Boolean(baselineParsed?.incomplete);

  const fileCmp = normalizeCmp(input.relPath);

  for (const lesson of input.lessons) {
    if (
      lesson.status === "dismissed" ||
      lesson.status === "advisory" ||
      lesson.status === "proposed"
    ) {
      continue;
    }

    const approval = verifyLessonApproval(
      lesson,
      input.projectBindingId,
      input.hmacKey,
      now,
      DETECTOR_VERSION,
    );
    if (!approval.valid) {
      skippedLessons.push({
        lessonId: lesson.id,
        reason: approval.reason ?? "approval invalid",
      });
      // Expired, tampered, or version-mismatched approved lessons make the check incomplete.
      if (lesson.status === "approved") {
        incomplete = true;
      }
      continue;
    }

    // Scope gate: check only the exact scoped relative file (unless explicitly expanded in a future revision).
    if (normalizeCmp(lesson.scope.relativeFile) !== fileCmp) {
      continue;
    }

    const detectorRef = lesson.detector;
    const detector = detectorRef ? getBuiltinDetector(detectorRef.id) : undefined;
    if (!detectorRef || !detector) {
      skippedLessons.push({ lessonId: lesson.id, reason: "detector not bundled" });
      incomplete = true;
      continue;
    }

    const currentMatches = detector.evaluate(parsed, detectorRef, lesson.scope.allowedExceptions);
    const baselineCounts = new Map<string, number>();
    if (baselineParsed) {
      const baseMatches = detector.evaluate(
        baselineParsed,
        detectorRef,
        lesson.scope.allowedExceptions,
      );
      for (const bm of baseMatches) {
        const key = `${bm.objectName}.${bm.propertyName}:${bm.fallbackKind}`;
        baselineCounts.set(key, (baselineCounts.get(key) ?? 0) + 1);
      }
    }

    const consumedCounts = new Map<string, number>();
    for (const match of currentMatches) {
      let classification: Finding["classification"] = "current-match";
      if (baselineParsed) {
        const key = `${match.objectName}.${match.propertyName}:${match.fallbackKind}`;
        const allowedExisting = baselineCounts.get(key) ?? 0;
        const used = consumedCounts.get(key) ?? 0;
        if (used < allowedExisting) {
          classification = "existing-match";
          consumedCounts.set(key, used + 1);
        } else {
          classification = "new-match";
        }
      }

      findings.push({
        lessonId: lesson.id,
        detectorId: detectorRef.id,
        detectorVersion: detectorRef.version,
        file: input.relPath,
        line: match.line,
        column: match.column,
        classification,
        propertyName: match.propertyName,
        objectName: match.objectName,
        fallbackKind: match.fallbackKind,
        reason:
          `Potential recurrence of ${detectorRef.id} (${detectorRef.version}) on property "${match.propertyName}" ` +
          `(${match.fallbackKind} fallback). Syntax-only warning — not a guaranteed runtime bug.`,
        nextStep:
          `Verify whether numeric 0 is valid for "${match.propertyName}". ` +
          `If valid, use \`??\` and add unit tests for 0, 5, null, undefined. ` +
          `If intentional falsy fallback, pause with \`devcontext suspend ${lesson.id} --reason false-positive\`.`,
      });
    }
  }

  let exitCode: CheckReport["exitCode"] = EXIT.OK;
  if (incomplete) {
    exitCode = EXIT.INCOMPLETE_OR_SAFETY;
  } else if (input.failOnMatch) {
    const actionable =
      input.baselineText !== undefined
        ? findings.filter((f) => f.classification === "new-match")
        : findings;
    if (actionable.length > 0) {
      exitCode = EXIT.MATCH_FAIL;
    }
  }

  return {
    file: input.relPath,
    baselineProvided: input.baselineText !== undefined,
    incomplete,
    findings,
    skippedLessons,
    coverageWarnings: [...parsed.coverageWarnings, ...(baselineParsed?.coverageWarnings ?? [])],
    parseErrorCount: parsed.parseErrorCount + (baselineParsed?.parseErrorCount ?? 0),
    exitCode,
  };
}
