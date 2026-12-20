export { buildProjectContext } from "./builder.js";
export type { BuildContextInput } from "./builder.js";
export {
  CONTEXT_SCHEMA_VERSION,
  CommandEntrySchema,
  ConflictSchema,
  DecisionSummarySchema,
  DependencySnapshotSchema,
  EvidenceSchema,
  FactSchema,
  ProjectContextSchema,
  RecommendationSchema,
  UnknownSchema,
} from "./schema.js";
export type {
  ContextConflict,
  ContextDecisionSummary,
  ContextFact,
  ContextRecommendation,
  ContextUnknown,
  ProjectContext,
} from "./schema.js";
export { loadContext, migrateContextPayload, saveContext, serializeContext } from "./storage.js";
export type { ContextMigration } from "./storage.js";
