export { APP_VERSION, DevContextService } from "./core/index.js";
export type { DevContextDeps, DoctorCheck, SnapshotBundle } from "./core/index.js";
export {
  createBuiltinAdapters,
  getCompatibilityMatrix,
  mergeManagedSection,
  resolveAdapters,
} from "./adapters/index.js";
export type {
  AdapterCompatibilityEntry,
  AdapterFilePreview,
  AssistantAdapter,
} from "./adapters/index.js";
export { loadConfig, parseConfigContent, saveConfig } from "./config/index.js";
export type { AdapterId, DevContextConfig, RuleCategory, RuleSeverity } from "./config/index.js";
export {
  buildProjectContext,
  loadContext,
  saveContext,
  serializeContext,
} from "./context/index.js";
export type { ProjectContext } from "./context/index.js";
export { createBuiltinDetectors, runDetectors } from "./detectors/index.js";
export type { DetectedFact, DetectionOutput, DetectorPlugin, Evidence } from "./detectors/index.js";
export {
  addDecision,
  listDecisions,
  searchDecisions,
  supersedeDecision,
  updateDecision,
} from "./memory/index.js";
export type { AdrRecord, AdrStatus } from "./memory/index.js";
export { BUILTIN_RULES, detectRuleContradictions, evaluateRules } from "./rules/index.js";
export type { EngineeringRule, EvaluatedRulesResult, RuleContradiction } from "./rules/index.js";
export { scanRepository } from "./scanner/index.js";
export type { ScanOptions, ScanResult } from "./scanner/index.js";
export { createBackup, executeSync, listBackups, planSync, restoreBackup } from "./sync/index.js";
export { detectDrift, runVerification } from "./verification/index.js";
export type {
  CheckStatus,
  DriftFinding,
  VerificationCheckResult,
  VerificationReport,
} from "./verification/index.js";
export { DevContextError, ExitCode } from "./utils/index.js";
