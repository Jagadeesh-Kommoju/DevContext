export { jsTsDetector } from "./js-ts-detector.js";
export { otherLanguagesDetector } from "./other-languages.js";
export { classifyScript, formatPackageManagerRun, parsePackageManifest } from "./package-json.js";
export { createBuiltinDetectors, runDetectors } from "./registry.js";
export type {
  CommandInfo,
  ConfidenceLevel,
  DetectedConflict,
  DetectedFact,
  DetectionOutput,
  DetectorContext,
  DetectorPlugin,
  DetectorWarning,
  Evidence,
  EvidenceKind,
  FactCategory,
  PackageManifestSummary,
  UnknownItem,
  WorkspaceMember,
} from "./types.js";
