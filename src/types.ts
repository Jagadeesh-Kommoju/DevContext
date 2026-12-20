export const APP_VERSION = "0.1.0";
export const LESSON_SCHEMA_VERSION = 1;
export const STORE_SCHEMA_VERSION = 1;

export const DETECTOR_ID = "logical-or-to-nullish";
export const DETECTOR_VERSION = "1.0.0";
export const DEFAULT_EXPIRY_DAYS = 90;

export const MAX_SOURCE_BYTES = 262_144; // 256 KiB per selected file
export const MAX_AST_NODES = 50_000;
export const MAX_STATE_BYTES = 2_097_152; // 2 MiB store cap
export const MAX_LESSONS = 200;
export const MAX_COUNTEREXAMPLES = 25;
export const MAX_REVIEW_EVENTS = 50;
export const MAX_ALLOWED_EXCEPTIONS = 25;

export const EXIT = {
  OK: 0,
  MATCH_FAIL: 1,
  INVALID_USAGE: 2,
  INCOMPLETE_OR_SAFETY: 3,
} as const;

export type ExitCode = (typeof EXIT)[keyof typeof EXIT];

export type ErrorCode =
  | "INVALID_USAGE"
  | "INVALID_PATH"
  | "REFUSED_PATH"
  | "SYMLINK_REFUSED"
  | "UNSUPPORTED_FILE"
  | "FILE_TOO_LARGE"
  | "BINARY_FILE"
  | "FILE_MISSING"
  | "FILE_CHANGED_DURING_READ"
  | "PARSE_ERROR"
  | "AST_LIMIT_EXCEEDED"
  | "INVALID_SCHEMA"
  | "UNSUPPORTED_VERSION"
  | "STATE_CORRUPT"
  | "STATE_LOCKED"
  | "LESSON_NOT_FOUND"
  | "APPROVAL_REFUSED"
  | "APPROVAL_INVALID"
  | "REPLAY_FAILED"
  | "SECRET_DETECTED"
  | "IO_ERROR";

export class DevContextError extends Error {
  public readonly code: ErrorCode;
  public readonly exitCode: ExitCode;
  public readonly hint?: string;

  constructor(code: ErrorCode, message: string, exitCode: ExitCode, hint?: string) {
    super(message);
    this.name = "DevContextError";
    this.code = code;
    this.exitCode = exitCode;
    this.hint = hint;
  }
}

export type LessonStatus =
  "proposed" | "advisory" | "approved" | "suspended" | "revoked" | "dismissed";

export type CheckMode = "warning" | "fail-on-match";

export type IntentCode = "preserve-falsy-numeric-zero" | "advisory-note-only";

export type FallbackKind =
  "numeric-literal" | "string-literal" | "boolean-literal" | "identifier" | "other";

export type SyntheticCaseKind =
  | "recurrence"
  | "near-miss-string"
  | "near-miss-other-prop"
  | "near-miss-comment"
  | "near-miss-string-literal"
  | "valid-exception"
  | "negative-control"
  | "counterexample";

export interface SyntheticCaseSpec {
  caseId: string;
  kind: SyntheticCaseKind;
  objectName: string;
  propertyName: string;
  fallbackKind: "number" | "string";
  fallbackValue: string;
  targetFile: string;
  expectedMatch: boolean;
}

export interface LogicalExpressionOccurrence {
  line: number;
  column: number;
  operator: "||" | "??";
  objectName: string;
  propertyName: string;
  fallbackKind: FallbackKind;
  /** True when the left-hand side uses optional chaining (`a?.b`). */
  optionalChain: boolean;
  /** True when identifier matches a shadowed binding inside an enclosing function/block. */
  shadowedObject: boolean;
  /** True when nested inside a chained logical expression (`a || b || c`). */
  chained: boolean;
}

export interface CoverageWarning {
  code:
    | "PARSE_DIAGNOSTIC"
    | "ELEMENT_ACCESS"
    | "DESTRUCTURED_PROPERTY"
    | "ALIASED_PROPERTY"
    | "SHADOWED_OBJECT"
    | "OPTIONAL_CHAIN"
    | "CHAINED_LOGICAL";
  line: number;
  column: number;
  detail: string;
}

export interface ParsedSource {
  relPath: string;
  occurrences: LogicalExpressionOccurrence[];
  parseErrorCount: number;
  coverageWarnings: CoverageWarning[];
  nodeCount: number;
  incomplete: boolean;
}

export interface DetectorParams {
  propertyName: string;
  objectName?: string;
}

export interface DetectorRef {
  id: string;
  version: string;
  parameters: DetectorParams;
}

export interface LessonScope {
  relativeFile: string;
  propertyName: string;
  objectName?: string;
  allowedExceptions: string[];
}

export interface ReplayOutcome {
  caseId: string;
  label: string;
  source: "selected" | "synthetic" | "counterexample";
  expectedMatch: boolean;
  observedMatch: boolean;
  passed: boolean;
}

export interface ReplaySummary {
  detectorId: string;
  detectorVersion: string;
  passed: boolean;
  ranAt: string;
  tautologyCheckPassed: boolean;
  deadDetectorCheckPassed: boolean;
  outcomes: ReplayOutcome[];
  behavioralTestsNote: string;
}

export type ReviewAction =
  | "captured"
  | "replayed"
  | "approved"
  | "dismissed"
  | "suspended"
  | "false-positive-paused"
  | "counterexample-added"
  | "revoked"
  | "invalidated";

export interface ReviewEvent {
  action: ReviewAction;
  timestamp: string;
  revision: number;
  reasonCode: string;
}

export interface LessonExpectations {
  mustMatchBefore: boolean;
  mustAcceptAfter: boolean;
  mustMatchRecurrence: boolean;
  minNearMissesAccepted: number;
  mustAcceptNegativeControl: boolean;
}

export interface LessonRecord {
  schemaVersion: number;
  id: string;
  status: LessonStatus;
  mode: CheckMode;
  intent: IntentCode;
  projectBindingId: string;
  revision: number;
  createdAt: string;
  updatedAt: string;
  scope: LessonScope;
  detector?: DetectorRef;
  expectations?: LessonExpectations;
  counterexamples: SyntheticCaseSpec[];
  replaySummary?: ReplaySummary;
  advisoryReason?: string;
  approvedAt?: string;
  expiresAt?: string;
  revalidateOn: string[];
  approvalMac?: string;
  reviewHistory: ReviewEvent[];
}

export interface StoreDocument {
  schemaVersion: number;
  projectBindingId: string;
  lessons: LessonRecord[];
}

export interface Finding {
  lessonId: string;
  detectorId: string;
  detectorVersion: string;
  file: string;
  line: number;
  column: number;
  classification: "current-match" | "new-match" | "existing-match";
  propertyName: string;
  objectName: string;
  fallbackKind: FallbackKind;
  reason: string;
  nextStep: string;
}

export interface CheckReport {
  file: string;
  baselineProvided: boolean;
  incomplete: boolean;
  findings: Finding[];
  skippedLessons: { lessonId: string; reason: string }[];
  coverageWarnings: CoverageWarning[];
  parseErrorCount: number;
  exitCode: ExitCode;
}
