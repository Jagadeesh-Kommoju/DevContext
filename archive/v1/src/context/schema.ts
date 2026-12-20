import { z } from "zod";

export const CONTEXT_SCHEMA_VERSION = 1;

export const EvidenceSchema = z.object({
  kind: z.enum(["file", "config", "manifest", "decision", "command", "inference"]),
  source: z.string(),
  location: z.string().optional(),
  detail: z.string(),
  confidence: z.enum(["high", "medium", "low"]),
});

export const FactSchema = z.object({
  id: z.string(),
  category: z.string(),
  name: z.string(),
  value: z.string(),
  version: z.string().optional(),
  confidence: z.enum(["high", "medium", "low"]),
  supportLevel: z.enum(["full", "basic"]),
  evidence: z.array(EvidenceSchema).min(1),
});

export const DecisionSummarySchema = z.object({
  id: z.string(),
  title: z.string(),
  status: z.enum(["draft", "proposed", "accepted", "deprecated", "superseded", "rejected"]),
  date: z.string(),
  decision: z.string(),
  filePath: z.string(),
  relatedFiles: z.array(z.string()),
  supersededBy: z.string().optional(),
});

export const RecommendationSchema = z.object({
  id: z.string(),
  title: z.string(),
  reason: z.string(),
  ruleId: z.string().optional(),
  category: z.string(),
  severity: z.enum(["error", "warning", "info"]),
  evidence: z.array(EvidenceSchema),
  remediation: z.string(),
  automaticallyVerifiable: z.boolean(),
});

export const UnknownSchema = z.object({
  id: z.string(),
  topic: z.string(),
  reason: z.string(),
  suggestion: z.string(),
});

export const ConflictSchema = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string(),
  severity: z.enum(["error", "warning", "info"]),
  sources: z.array(EvidenceSchema),
});

export const CommandEntrySchema = z.object({
  name: z.string(),
  command: z.string(),
  source: z.string(),
  category: z.enum(["dev", "build", "test", "lint", "typecheck", "format", "start", "other"]),
});

export const DependencySnapshotSchema = z.object({
  dependencies: z.record(z.string(), z.string()),
  devDependencies: z.record(z.string(), z.string()),
  scripts: z.record(z.string(), z.string()),
  packageManager: z.string().optional(),
});

export const ProjectContextSchema = z.object({
  schemaVersion: z.literal(CONTEXT_SCHEMA_VERSION),
  generatedAt: z.string(),
  generatorVersion: z.string(),
  repoFingerprint: z.string(),
  project: z.object({
    name: z.string(),
    description: z.string().optional(),
    version: z.string().optional(),
    license: z.string().optional(),
    packageManager: z.string().optional(),
    nodeEngine: z.string().optional(),
    moduleSystem: z.string().optional(),
  }),
  architecture: z.object({
    isMonorepo: z.boolean(),
    topLevelDirectories: z.array(z.string()),
    entryPoints: z.array(z.string()),
    workspaceMembers: z.array(
      z.object({
        name: z.string(),
        relPath: z.string(),
        frameworks: z.array(z.string()),
        scripts: z.array(z.string()),
      }),
    ),
  }),
  commands: z.array(CommandEntrySchema),
  manifestSnapshot: DependencySnapshotSchema.optional(),
  existingInstructionFiles: z.array(z.string()),
  unsupportedTechnologies: z.array(z.string()),
  /** 1. Automatically detected facts backed by evidence. */
  facts: z.array(FactSchema),
  /** 2. Developer-approved decisions (ADRs). */
  decisions: z.array(DecisionSummarySchema),
  /** 3. Suggested recommendations derived from rule evaluation. */
  recommendations: z.array(RecommendationSchema),
  /** 4. Unknown information — never guessed or invented. */
  unknowns: z.array(UnknownSchema),
  /** 5. Conflicting signals across manifests, configs, rules, or decisions. */
  conflicts: z.array(ConflictSchema),
  developerPreferences: z.object({
    enabledAdapters: z.array(z.string()),
    disabledRuleIds: z.array(z.string()),
  }),
  knownLimitations: z.array(z.string()),
  businessRules: z.array(z.string()),
  databaseConventions: z.array(z.string()),
  codingConventions: z.array(z.string()),
  scanStats: z.object({
    fileCount: z.number().int().nonnegative(),
    directoryCount: z.number().int().nonnegative(),
    durationMs: z.number().nonnegative(),
    skippedSensitive: z.number().int().nonnegative(),
    skippedIgnored: z.number().int().nonnegative(),
    skippedSymlinks: z.number().int().nonnegative(),
    cacheHits: z.number().int().nonnegative(),
    cacheMisses: z.number().int().nonnegative(),
    extensionCounts: z.record(z.string(), z.number().int().nonnegative()),
  }),
});

export type ProjectContext = z.infer<typeof ProjectContextSchema>;
export type ContextFact = z.infer<typeof FactSchema>;
export type ContextRecommendation = z.infer<typeof RecommendationSchema>;
export type ContextDecisionSummary = z.infer<typeof DecisionSummarySchema>;
export type ContextConflict = z.infer<typeof ConflictSchema>;
export type ContextUnknown = z.infer<typeof UnknownSchema>;
