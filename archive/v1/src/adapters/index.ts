export { createBuiltinAdapters, getCompatibilityMatrix, resolveAdapters } from "./adapters.js";
export {
  extractManagedSection,
  makeEndMarker,
  makeStartMarker,
  mergeManagedSection,
  wrapManagedSection,
} from "./managed-section.js";
export type { ManagedSectionMergeResult } from "./managed-section.js";
export { renderAgentsMarkdown, renderThinPointer } from "./render-shared.js";
export type {
  AdapterApplyOutcome,
  AdapterCompatibilityEntry,
  AdapterDetectionResult,
  AdapterFilePreview,
  AdapterValidationIssue,
  AssistantAdapter,
  RenderedAdapterFile,
} from "./types.js";
