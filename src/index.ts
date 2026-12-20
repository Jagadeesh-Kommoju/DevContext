export {
  buildConfirmationToken,
  computeApprovalMac,
  computeProjectBindingId,
  createExpiryIso,
  generateHmacKey,
  generateLessonId,
  invalidateApprovalForChange,
  stampApproval,
  verifyLessonApproval,
} from "./approval.js";
export { checkSourceFile } from "./checking.js";
export { compareBeforeAfter } from "./comparison.js";
export {
  alwaysFlagTestDetector,
  getBuiltinDetector,
  logicalOrToNullishDetector,
  neverFlagTestDetector,
} from "./detectors.js";
export { parseSourceSyntax } from "./parsing.js";
export {
  renderCheckReport,
  renderReplaySummary,
  renderSafeContextSummary,
  safeText,
} from "./rendering.js";
export { buildDefaultSyntheticCases, renderSyntheticCaseSource, runReplay } from "./replay.js";
export {
  canonicalJson,
  parseJsonStrict,
  validateLessonRecord,
  validateStoreDocument,
  validateSyntheticCase,
} from "./schema.js";
export {
  ALLOWED_EXTENSIONS,
  escapeTerminal,
  hasSecretLikeContent,
  isValidIdentifier,
  readSelectedFileArg,
  readSelectedSourceFile,
  redactSensitiveText,
  validateProjectRoot,
  validateRelativeSourceSyntax,
} from "./security.js";
export {
  deleteAllState,
  deleteProjectStore,
  loadOrCreateHmacKey,
  readProjectStore,
  resolveStateDir,
  withStateLock,
  writeProjectStoreAtomic,
} from "./storage.js";
export {
  APP_VERSION,
  DETECTOR_ID,
  DETECTOR_VERSION,
  DevContextError,
  EXIT,
  LESSON_SCHEMA_VERSION,
  STORE_SCHEMA_VERSION,
} from "./types.js";
export type {
  CheckMode,
  CheckReport,
  CoverageWarning,
  DetectorParams,
  DetectorRef,
  ErrorCode,
  ExitCode,
  FallbackKind,
  Finding,
  IntentCode,
  LessonExpectations,
  LessonRecord,
  LessonScope,
  LessonStatus,
  LogicalExpressionOccurrence,
  ParsedSource,
  ReplayOutcome,
  ReplaySummary,
  ReviewAction,
  ReviewEvent,
  StoreDocument,
  SyntheticCaseKind,
  SyntheticCaseSpec,
} from "./types.js";
