import { getBuiltinDetector } from "./detectors.js";
import type { BuiltinDetector } from "./detectors.js";
import { parseSourceSyntax } from "./parsing.js";
import { validateSyntheticCase } from "./schema.js";
import { DETECTOR_VERSION } from "./types.js";
import type {
  DetectorRef,
  LessonRecord,
  ParsedSource,
  ReplayOutcome,
  ReplaySummary,
  SyntheticCaseSpec,
} from "./types.js";

const BEHAVIORAL_NOTE =
  "Static syntax replay does NOT prove runtime correctness. Add table-driven unit tests for 0, 5, null, and undefined.";

export function buildDefaultSyntheticCases(
  propertyName: string,
  allowedExceptionFile: string,
  targetFile: string,
): SyntheticCaseSpec[] {
  const otherProp = propertyName === "maxRetries" ? "retryLimit" : "maxRetries";
  return [
    validateSyntheticCase({
      caseId: "syn-recurrence",
      kind: "recurrence",
      objectName: "cfg",
      propertyName,
      fallbackKind: "number",
      fallbackValue: "30",
      targetFile,
      expectedMatch: true,
    }),
    validateSyntheticCase({
      caseId: "syn-near-miss-string",
      kind: "near-miss-string",
      objectName: "settings",
      propertyName: "title",
      fallbackKind: "string",
      fallbackValue: "Reminder",
      targetFile,
      expectedMatch: false,
    }),
    validateSyntheticCase({
      caseId: "syn-near-miss-other-prop",
      kind: "near-miss-other-prop",
      objectName: "settings",
      propertyName: otherProp,
      fallbackKind: "number",
      fallbackValue: "3",
      targetFile,
      expectedMatch: false,
    }),
    validateSyntheticCase({
      caseId: "syn-near-miss-comment",
      kind: "near-miss-comment",
      objectName: "settings",
      propertyName,
      fallbackKind: "number",
      fallbackValue: "15",
      targetFile,
      expectedMatch: false,
    }),
    validateSyntheticCase({
      caseId: "syn-near-miss-string-literal",
      kind: "near-miss-string-literal",
      objectName: "settings",
      propertyName,
      fallbackKind: "number",
      fallbackValue: "15",
      targetFile,
      expectedMatch: false,
    }),
    validateSyntheticCase({
      caseId: "syn-valid-exception",
      kind: "valid-exception",
      objectName: "settings",
      propertyName,
      fallbackKind: "number",
      fallbackValue: "15",
      targetFile: allowedExceptionFile,
      expectedMatch: false,
    }),
    validateSyntheticCase({
      caseId: "syn-negative-control",
      kind: "negative-control",
      objectName: "unused",
      propertyName: "unusedProp",
      fallbackKind: "string",
      fallbackValue: "ok",
      targetFile: "src/unrelated-control.ts",
      expectedMatch: false,
    }),
  ];
}

/** Renders a bounded, validated declarative case spec purely in memory. */
export function renderSyntheticCaseSource(spec: SyntheticCaseSpec): string {
  const lit =
    spec.fallbackKind === "number" ? spec.fallbackValue : JSON.stringify(spec.fallbackValue);
  switch (spec.kind) {
    case "recurrence":
    case "valid-exception":
    case "near-miss-string":
    case "near-miss-other-prop":
    case "counterexample":
      return `export function check(${spec.objectName}: Record<string, unknown>) {\n  const val = ${spec.objectName}.${spec.propertyName} || ${lit};\n  return val;\n}\n`;
    case "near-miss-comment":
      return `// Example comment: const val = ${spec.objectName}.${spec.propertyName} || ${lit};\nexport const ok = true;\n`;
    case "near-miss-string-literal":
      return `export const note = "const val = ${spec.objectName}.${spec.propertyName} || ${lit}";\n`;
    case "negative-control":
      return `export function greet(name: string): string {\n  return name.trim();\n}\n`;
  }
}

export function runReplay(
  lesson: LessonRecord,
  beforeParsed: ParsedSource,
  afterParsed: ParsedSource,
  detectorOverride?: BuiltinDetector,
): ReplaySummary {
  const detectorRef: DetectorRef | undefined = lesson.detector;
  const detector =
    detectorOverride ?? (detectorRef ? getBuiltinDetector(detectorRef.id) : undefined);

  if (!detectorRef || !detector) {
    return {
      detectorId: detectorRef?.id ?? "none",
      detectorVersion: detectorRef?.version ?? "0.0.0",
      passed: false,
      ranAt: new Date().toISOString(),
      tautologyCheckPassed: false,
      deadDetectorCheckPassed: false,
      outcomes: [],
      behavioralTestsNote: BEHAVIORAL_NOTE,
    };
  }

  const allowedExceptions = lesson.scope.allowedExceptions;
  const outcomes: ReplayOutcome[] = [];

  const beforeMatches = detector.evaluate(beforeParsed, detectorRef, allowedExceptions);
  const beforeObserved = beforeMatches.length > 0;
  outcomes.push({
    caseId: "selected-before",
    label: "Selected before example (must flag)",
    source: "selected",
    expectedMatch: true,
    observedMatch: beforeObserved,
    passed: beforeObserved === true,
  });

  const afterMatches = detector.evaluate(afterParsed, detectorRef, allowedExceptions);
  const afterObserved = afterMatches.length > 0;
  outcomes.push({
    caseId: "selected-after",
    label: "Selected after fix (must stay silent)",
    source: "selected",
    expectedMatch: false,
    observedMatch: afterObserved,
    passed: afterObserved === false,
  });

  const defaultExceptionFile = allowedExceptions[0] ?? "src/legacy-exception.ts";
  const effectiveExceptions =
    allowedExceptions.length > 0 ? allowedExceptions : [defaultExceptionFile];

  const syntheticCases = buildDefaultSyntheticCases(
    detectorRef.parameters.propertyName,
    defaultExceptionFile,
    lesson.scope.relativeFile,
  );

  for (const spec of syntheticCases) {
    const code = renderSyntheticCaseSource(spec);
    const parsed = parseSourceSyntax(spec.targetFile, code);
    const matches = detector.evaluate(parsed, detectorRef, effectiveExceptions);
    const observed = matches.length > 0;
    outcomes.push({
      caseId: spec.caseId,
      label: `Synthetic: ${spec.kind}`,
      source: "synthetic",
      expectedMatch: spec.expectedMatch,
      observedMatch: observed,
      passed: observed === spec.expectedMatch,
    });
  }

  for (const ce of lesson.counterexamples) {
    const code = renderSyntheticCaseSource(ce);
    const parsed = parseSourceSyntax(ce.targetFile, code);
    const matches = detector.evaluate(parsed, detectorRef, effectiveExceptions);
    const observed = matches.length > 0;
    outcomes.push({
      caseId: ce.caseId,
      label: `Counterexample: ${ce.propertyName} (${ce.fallbackKind})`,
      source: "counterexample",
      expectedMatch: ce.expectedMatch,
      observedMatch: observed,
      passed: observed === ce.expectedMatch,
    });
  }

  const negControl = outcomes.find((o) => o.caseId === "syn-negative-control");
  const recurrence = outcomes.find((o) => o.caseId === "syn-recurrence");
  const tautologyCheckPassed = negControl !== undefined && negControl.observedMatch === false;
  const deadDetectorCheckPassed = beforeObserved && recurrence?.observedMatch === true;

  const parseComplete = !beforeParsed.incomplete && !afterParsed.incomplete;
  const versionMatches = detectorOverride !== undefined || detectorRef.version === DETECTOR_VERSION;
  const allPassed =
    parseComplete &&
    versionMatches &&
    tautologyCheckPassed &&
    deadDetectorCheckPassed &&
    outcomes.every((o) => o.passed);

  return {
    detectorId: detector.id,
    detectorVersion: detector.version,
    passed: allPassed,
    ranAt: new Date().toISOString(),
    tautologyCheckPassed,
    deadDetectorCheckPassed,
    outcomes,
    behavioralTestsNote: BEHAVIORAL_NOTE,
  };
}
