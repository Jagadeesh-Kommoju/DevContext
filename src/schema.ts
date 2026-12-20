import { isValidIdentifier, validateRelativeSourceSyntax } from "./security.js";
import {
  DevContextError,
  EXIT,
  LESSON_SCHEMA_VERSION,
  MAX_ALLOWED_EXCEPTIONS,
  MAX_COUNTEREXAMPLES,
  MAX_LESSONS,
  MAX_REVIEW_EVENTS,
  STORE_SCHEMA_VERSION,
} from "./types.js";
import type {
  CheckMode,
  DetectorRef,
  IntentCode,
  LessonExpectations,
  LessonRecord,
  LessonScope,
  LessonStatus,
  ReplayOutcome,
  ReplaySummary,
  ReviewAction,
  ReviewEvent,
  StoreDocument,
  SyntheticCaseKind,
  SyntheticCaseSpec,
} from "./types.js";

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

const LESSON_STATUSES = new Set<LessonStatus>([
  "proposed",
  "advisory",
  "approved",
  "suspended",
  "revoked",
  "dismissed",
]);

const CHECK_MODES = new Set<CheckMode>(["warning", "fail-on-match"]);
const INTENT_CODES = new Set<IntentCode>(["preserve-falsy-numeric-zero", "advisory-note-only"]);
const CASE_KINDS = new Set<SyntheticCaseKind>([
  "recurrence",
  "near-miss-string",
  "near-miss-other-prop",
  "near-miss-comment",
  "near-miss-string-literal",
  "valid-exception",
  "negative-control",
  "counterexample",
]);
const REVIEW_ACTIONS = new Set<ReviewAction>([
  "captured",
  "replayed",
  "approved",
  "dismissed",
  "suspended",
  "false-positive-paused",
  "counterexample-added",
  "revoked",
  "invalidated",
]);

function assertPlainObject(
  value: unknown,
  label: string,
  allowedKeys: readonly string[],
): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new DevContextError(
      "INVALID_SCHEMA",
      `${label} must be a plain object.`,
      EXIT.INCOMPLETE_OR_SAFETY,
    );
  }
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) {
    throw new DevContextError(
      "INVALID_SCHEMA",
      `${label} must have a plain object prototype.`,
      EXIT.INCOMPLETE_OR_SAFETY,
    );
  }
  const allowed = new Set(allowedKeys);
  for (const key of Object.keys(value)) {
    if (FORBIDDEN_KEYS.has(key)) {
      throw new DevContextError(
        "INVALID_SCHEMA",
        `Forbidden key "${key}" in ${label}.`,
        EXIT.INCOMPLETE_OR_SAFETY,
      );
    }
    if (!allowed.has(key)) {
      throw new DevContextError(
        "INVALID_SCHEMA",
        `Unexpected field "${key}" in ${label}.`,
        EXIT.INCOMPLETE_OR_SAFETY,
      );
    }
  }
  return value as Record<string, unknown>;
}

function asString(value: unknown, label: string, maxLen = 200): string {
  if (typeof value !== "string" || value.length === 0 || value.length > maxLen) {
    throw new DevContextError(
      "INVALID_SCHEMA",
      `${label} must be a non-empty string (<= ${maxLen} chars).`,
      EXIT.INCOMPLETE_OR_SAFETY,
    );
  }
  return value;
}

function asOptionalString(value: unknown, label: string, maxLen = 200): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  return asString(value, label, maxLen);
}

function asIsoDate(value: unknown, label: string): string {
  const str = asString(value, label, 40);
  if (Number.isNaN(Date.parse(str))) {
    throw new DevContextError(
      "INVALID_SCHEMA",
      `${label} must be a valid ISO timestamp.`,
      EXIT.INCOMPLETE_OR_SAFETY,
    );
  }
  return str;
}

function asBoolean(value: unknown, label: string): boolean {
  if (typeof value !== "boolean") {
    throw new DevContextError(
      "INVALID_SCHEMA",
      `${label} must be a boolean.`,
      EXIT.INCOMPLETE_OR_SAFETY,
    );
  }
  return value;
}

function asPosInt(value: unknown, label: string, min = 0, max = 100_000): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    throw new DevContextError(
      "INVALID_SCHEMA",
      `${label} must be an integer between ${min} and ${max}.`,
      EXIT.INCOMPLETE_OR_SAFETY,
    );
  }
  return value;
}

function validateScope(raw: unknown): LessonScope {
  const obj = assertPlainObject(raw, "scope", [
    "relativeFile",
    "propertyName",
    "objectName",
    "allowedExceptions",
  ]);
  const relativeFile = validateRelativeSourceSyntax(
    asString(obj.relativeFile, "scope.relativeFile", 260),
  );
  const propertyName = asString(obj.propertyName, "scope.propertyName", 64);
  if (!isValidIdentifier(propertyName)) {
    throw new DevContextError(
      "INVALID_SCHEMA",
      "scope.propertyName must be a valid identifier.",
      EXIT.INCOMPLETE_OR_SAFETY,
    );
  }
  const objectName = asOptionalString(obj.objectName, "scope.objectName", 64);
  if (objectName !== undefined && !isValidIdentifier(objectName)) {
    throw new DevContextError(
      "INVALID_SCHEMA",
      "scope.objectName must be a valid identifier.",
      EXIT.INCOMPLETE_OR_SAFETY,
    );
  }
  if (
    !Array.isArray(obj.allowedExceptions) ||
    obj.allowedExceptions.length > MAX_ALLOWED_EXCEPTIONS
  ) {
    throw new DevContextError(
      "INVALID_SCHEMA",
      "scope.allowedExceptions must be a bounded array.",
      EXIT.INCOMPLETE_OR_SAFETY,
    );
  }
  const allowedExceptions = obj.allowedExceptions.map((e, i) =>
    validateRelativeSourceSyntax(asString(e, `scope.allowedExceptions[${i}]`, 260)),
  );
  return { relativeFile, propertyName, objectName, allowedExceptions };
}

function validateDetectorRef(raw: unknown): DetectorRef {
  const obj = assertPlainObject(raw, "detector", ["id", "version", "parameters"]);
  const paramsObj = assertPlainObject(obj.parameters, "detector.parameters", [
    "propertyName",
    "objectName",
  ]);
  const propertyName = asString(paramsObj.propertyName, "detector.parameters.propertyName", 64);
  if (!isValidIdentifier(propertyName)) {
    throw new DevContextError(
      "INVALID_SCHEMA",
      "Invalid detector propertyName.",
      EXIT.INCOMPLETE_OR_SAFETY,
    );
  }
  const objectName = asOptionalString(paramsObj.objectName, "detector.parameters.objectName", 64);
  if (objectName !== undefined && !isValidIdentifier(objectName)) {
    throw new DevContextError(
      "INVALID_SCHEMA",
      "Invalid detector objectName.",
      EXIT.INCOMPLETE_OR_SAFETY,
    );
  }
  return {
    id: asString(obj.id, "detector.id", 64),
    version: asString(obj.version, "detector.version", 32),
    parameters: { propertyName, objectName },
  };
}

function validateExpectations(raw: unknown): LessonExpectations {
  const obj = assertPlainObject(raw, "expectations", [
    "mustMatchBefore",
    "mustAcceptAfter",
    "mustMatchRecurrence",
    "minNearMissesAccepted",
    "mustAcceptNegativeControl",
  ]);
  return {
    mustMatchBefore: asBoolean(obj.mustMatchBefore, "expectations.mustMatchBefore"),
    mustAcceptAfter: asBoolean(obj.mustAcceptAfter, "expectations.mustAcceptAfter"),
    mustMatchRecurrence: asBoolean(obj.mustMatchRecurrence, "expectations.mustMatchRecurrence"),
    minNearMissesAccepted: asPosInt(
      obj.minNearMissesAccepted,
      "expectations.minNearMissesAccepted",
      3,
      20,
    ),
    mustAcceptNegativeControl: asBoolean(
      obj.mustAcceptNegativeControl,
      "expectations.mustAcceptNegativeControl",
    ),
  };
}

export function validateSyntheticCase(raw: unknown): SyntheticCaseSpec {
  const obj = assertPlainObject(raw, "syntheticCase", [
    "caseId",
    "kind",
    "objectName",
    "propertyName",
    "fallbackKind",
    "fallbackValue",
    "targetFile",
    "expectedMatch",
  ]);
  const kind = asString(obj.kind, "syntheticCase.kind", 40) as SyntheticCaseKind;
  if (!CASE_KINDS.has(kind)) {
    throw new DevContextError(
      "INVALID_SCHEMA",
      `Invalid synthetic case kind "${kind}".`,
      EXIT.INCOMPLETE_OR_SAFETY,
    );
  }
  const objectName = asString(obj.objectName, "syntheticCase.objectName", 64);
  const propertyName = asString(obj.propertyName, "syntheticCase.propertyName", 64);
  if (!isValidIdentifier(objectName) || !isValidIdentifier(propertyName)) {
    throw new DevContextError(
      "INVALID_SCHEMA",
      "Synthetic case identifiers must be valid JS identifiers.",
      EXIT.INCOMPLETE_OR_SAFETY,
    );
  }
  const fallbackKind = asString(obj.fallbackKind, "syntheticCase.fallbackKind", 16);
  if (fallbackKind !== "number" && fallbackKind !== "string") {
    throw new DevContextError(
      "INVALID_SCHEMA",
      "fallbackKind must be 'number' or 'string'.",
      EXIT.INCOMPLETE_OR_SAFETY,
    );
  }
  const fallbackValue = asString(obj.fallbackValue, "syntheticCase.fallbackValue", 32);
  if (fallbackKind === "number" && !/^\d{1,8}$/.test(fallbackValue)) {
    throw new DevContextError(
      "INVALID_SCHEMA",
      "Numeric fallbackValue must be 1–8 ASCII digits.",
      EXIT.INCOMPLETE_OR_SAFETY,
    );
  }
  if (fallbackKind === "string" && !/^[A-Za-z0-9 _-]{1,32}$/.test(fallbackValue)) {
    throw new DevContextError(
      "INVALID_SCHEMA",
      "String fallbackValue must contain safe ASCII characters only.",
      EXIT.INCOMPLETE_OR_SAFETY,
    );
  }
  const targetFile = validateRelativeSourceSyntax(
    asString(obj.targetFile, "syntheticCase.targetFile", 260),
  );
  return {
    caseId: asString(obj.caseId, "syntheticCase.caseId", 64),
    kind,
    objectName,
    propertyName,
    fallbackKind,
    fallbackValue,
    targetFile,
    expectedMatch: asBoolean(obj.expectedMatch, "syntheticCase.expectedMatch"),
  };
}

function validateReplayOutcome(raw: unknown): ReplayOutcome {
  const obj = assertPlainObject(raw, "replayOutcome", [
    "caseId",
    "label",
    "source",
    "expectedMatch",
    "observedMatch",
    "passed",
  ]);
  const source = asString(obj.source, "replayOutcome.source", 24);
  if (source !== "selected" && source !== "synthetic" && source !== "counterexample") {
    throw new DevContextError(
      "INVALID_SCHEMA",
      "Invalid replayOutcome.source.",
      EXIT.INCOMPLETE_OR_SAFETY,
    );
  }
  return {
    caseId: asString(obj.caseId, "replayOutcome.caseId", 64),
    label: asString(obj.label, "replayOutcome.label", 160),
    source,
    expectedMatch: asBoolean(obj.expectedMatch, "replayOutcome.expectedMatch"),
    observedMatch: asBoolean(obj.observedMatch, "replayOutcome.observedMatch"),
    passed: asBoolean(obj.passed, "replayOutcome.passed"),
  };
}

function validateReplaySummary(raw: unknown): ReplaySummary {
  const obj = assertPlainObject(raw, "replaySummary", [
    "detectorId",
    "detectorVersion",
    "passed",
    "ranAt",
    "tautologyCheckPassed",
    "deadDetectorCheckPassed",
    "outcomes",
    "behavioralTestsNote",
  ]);
  if (!Array.isArray(obj.outcomes) || obj.outcomes.length > 100) {
    throw new DevContextError(
      "INVALID_SCHEMA",
      "replaySummary.outcomes must be a bounded array.",
      EXIT.INCOMPLETE_OR_SAFETY,
    );
  }
  return {
    detectorId: asString(obj.detectorId, "replaySummary.detectorId", 64),
    detectorVersion: asString(obj.detectorVersion, "replaySummary.detectorVersion", 32),
    passed: asBoolean(obj.passed, "replaySummary.passed"),
    ranAt: asIsoDate(obj.ranAt, "replaySummary.ranAt"),
    tautologyCheckPassed: asBoolean(obj.tautologyCheckPassed, "replaySummary.tautologyCheckPassed"),
    deadDetectorCheckPassed: asBoolean(
      obj.deadDetectorCheckPassed,
      "replaySummary.deadDetectorCheckPassed",
    ),
    outcomes: obj.outcomes.map(validateReplayOutcome),
    behavioralTestsNote: asString(
      obj.behavioralTestsNote,
      "replaySummary.behavioralTestsNote",
      300,
    ),
  };
}

function validateReviewEvent(raw: unknown): ReviewEvent {
  const obj = assertPlainObject(raw, "reviewEvent", [
    "action",
    "timestamp",
    "revision",
    "reasonCode",
  ]);
  const action = asString(obj.action, "reviewEvent.action", 40) as ReviewAction;
  if (!REVIEW_ACTIONS.has(action)) {
    throw new DevContextError(
      "INVALID_SCHEMA",
      `Invalid review action "${action}".`,
      EXIT.INCOMPLETE_OR_SAFETY,
    );
  }
  return {
    action,
    timestamp: asIsoDate(obj.timestamp, "reviewEvent.timestamp"),
    revision: asPosInt(obj.revision, "reviewEvent.revision", 1, 100_000),
    reasonCode: asString(obj.reasonCode, "reviewEvent.reasonCode", 120),
  };
}

export function validateLessonRecord(raw: unknown): LessonRecord {
  const obj = assertPlainObject(raw, "lesson", [
    "schemaVersion",
    "id",
    "status",
    "mode",
    "intent",
    "projectBindingId",
    "revision",
    "createdAt",
    "updatedAt",
    "scope",
    "detector",
    "expectations",
    "counterexamples",
    "replaySummary",
    "advisoryReason",
    "approvedAt",
    "expiresAt",
    "revalidateOn",
    "approvalMac",
    "reviewHistory",
  ]);

  if (obj.schemaVersion !== LESSON_SCHEMA_VERSION) {
    throw new DevContextError(
      "UNSUPPORTED_VERSION",
      `Unsupported lesson schemaVersion "${String(obj.schemaVersion)}". Expected ${LESSON_SCHEMA_VERSION}.`,
      EXIT.INCOMPLETE_OR_SAFETY,
    );
  }

  const id = asString(obj.id, "lesson.id", 40);
  if (!/^lsn_[0-9a-f]{16}$/.test(id)) {
    throw new DevContextError(
      "INVALID_SCHEMA",
      `Invalid opaque lesson id "${id}".`,
      EXIT.INCOMPLETE_OR_SAFETY,
    );
  }

  const status = asString(obj.status, "lesson.status", 24) as LessonStatus;
  if (!LESSON_STATUSES.has(status)) {
    throw new DevContextError(
      "INVALID_SCHEMA",
      `Invalid lesson status "${status}".`,
      EXIT.INCOMPLETE_OR_SAFETY,
    );
  }

  const mode = asString(obj.mode, "lesson.mode", 24) as CheckMode;
  if (!CHECK_MODES.has(mode)) {
    throw new DevContextError(
      "INVALID_SCHEMA",
      `Invalid lesson mode "${mode}".`,
      EXIT.INCOMPLETE_OR_SAFETY,
    );
  }

  const intent = asString(obj.intent, "lesson.intent", 48) as IntentCode;
  if (!INTENT_CODES.has(intent)) {
    throw new DevContextError(
      "INVALID_SCHEMA",
      `Invalid lesson intent "${intent}".`,
      EXIT.INCOMPLETE_OR_SAFETY,
    );
  }

  const projectBindingId = asString(obj.projectBindingId, "lesson.projectBindingId", 64);
  if (!/^[0-9a-f]{64}$/.test(projectBindingId)) {
    throw new DevContextError(
      "INVALID_SCHEMA",
      "Invalid projectBindingId format.",
      EXIT.INCOMPLETE_OR_SAFETY,
    );
  }

  if (!Array.isArray(obj.counterexamples) || obj.counterexamples.length > MAX_COUNTEREXAMPLES) {
    throw new DevContextError(
      "INVALID_SCHEMA",
      "lesson.counterexamples must be a bounded array.",
      EXIT.INCOMPLETE_OR_SAFETY,
    );
  }
  if (!Array.isArray(obj.revalidateOn) || obj.revalidateOn.length > 16) {
    throw new DevContextError(
      "INVALID_SCHEMA",
      "lesson.revalidateOn must be a bounded array.",
      EXIT.INCOMPLETE_OR_SAFETY,
    );
  }
  if (!Array.isArray(obj.reviewHistory) || obj.reviewHistory.length > MAX_REVIEW_EVENTS) {
    throw new DevContextError(
      "INVALID_SCHEMA",
      "lesson.reviewHistory must be a bounded array.",
      EXIT.INCOMPLETE_OR_SAFETY,
    );
  }

  const approvalMac = asOptionalString(obj.approvalMac, "lesson.approvalMac", 64);
  if (approvalMac !== undefined && !/^[0-9a-f]{64}$/.test(approvalMac)) {
    throw new DevContextError(
      "INVALID_SCHEMA",
      "Invalid approvalMac format.",
      EXIT.INCOMPLETE_OR_SAFETY,
    );
  }

  return {
    schemaVersion: LESSON_SCHEMA_VERSION,
    id,
    status,
    mode,
    intent,
    projectBindingId,
    revision: asPosInt(obj.revision, "lesson.revision", 1, 100_000),
    createdAt: asIsoDate(obj.createdAt, "lesson.createdAt"),
    updatedAt: asIsoDate(obj.updatedAt, "lesson.updatedAt"),
    scope: validateScope(obj.scope),
    detector: obj.detector !== undefined ? validateDetectorRef(obj.detector) : undefined,
    expectations:
      obj.expectations !== undefined ? validateExpectations(obj.expectations) : undefined,
    counterexamples: obj.counterexamples.map(validateSyntheticCase),
    replaySummary:
      obj.replaySummary !== undefined ? validateReplaySummary(obj.replaySummary) : undefined,
    advisoryReason: asOptionalString(obj.advisoryReason, "lesson.advisoryReason", 300),
    approvedAt:
      obj.approvedAt !== undefined ? asIsoDate(obj.approvedAt, "lesson.approvedAt") : undefined,
    expiresAt:
      obj.expiresAt !== undefined ? asIsoDate(obj.expiresAt, "lesson.expiresAt") : undefined,
    revalidateOn: obj.revalidateOn.map((r, i) => asString(r, `lesson.revalidateOn[${i}]`, 64)),
    approvalMac,
    reviewHistory: obj.reviewHistory.map(validateReviewEvent),
  };
}

export function validateStoreDocument(raw: unknown): StoreDocument {
  const obj = assertPlainObject(raw, "store", ["schemaVersion", "projectBindingId", "lessons"]);
  if (obj.schemaVersion !== STORE_SCHEMA_VERSION) {
    throw new DevContextError(
      "UNSUPPORTED_VERSION",
      `Unsupported store schemaVersion "${String(obj.schemaVersion)}". Expected ${STORE_SCHEMA_VERSION}.`,
      EXIT.INCOMPLETE_OR_SAFETY,
    );
  }
  const projectBindingId = asString(obj.projectBindingId, "store.projectBindingId", 64);
  if (!/^[0-9a-f]{64}$/.test(projectBindingId)) {
    throw new DevContextError(
      "INVALID_SCHEMA",
      "Invalid store.projectBindingId.",
      EXIT.INCOMPLETE_OR_SAFETY,
    );
  }
  if (!Array.isArray(obj.lessons) || obj.lessons.length > MAX_LESSONS) {
    throw new DevContextError(
      "INVALID_SCHEMA",
      "store.lessons must be a bounded array.",
      EXIT.INCOMPLETE_OR_SAFETY,
    );
  }
  const lessons = obj.lessons.map(validateLessonRecord);
  return {
    schemaVersion: STORE_SCHEMA_VERSION,
    projectBindingId,
    lessons,
  };
}

export function parseJsonStrict(raw: string, label: string): unknown {
  try {
    return JSON.parse(raw.replace(/^\uFEFF/, ""));
  } catch {
    throw new DevContextError(
      "STATE_CORRUPT",
      `Malformed JSON in ${label}.`,
      EXIT.INCOMPLETE_OR_SAFETY,
      "Inspect or reset local state using `devcontext delete --all`.",
    );
  }
}

export function canonicalJson(value: unknown): string {
  const normalize = (v: unknown): unknown => {
    if (v === null || typeof v !== "object") {
      return v;
    }
    if (Array.isArray(v)) {
      return v.map(normalize);
    }
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(v as Record<string, unknown>).sort()) {
      const entry = (v as Record<string, unknown>)[k];
      if (entry !== undefined) {
        out[k] = normalize(entry);
      }
    }
    return out;
  };
  return JSON.stringify(normalize(value));
}
