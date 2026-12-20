import { z } from "zod";

export const CONFIG_SCHEMA_VERSION = 1;
export const DEVCONTEXT_DIR = ".devcontext";
export const DEFAULT_CONFIG_REL_PATH = ".devcontext/config.yaml";
export const DEFAULT_CONTEXT_REL_PATH = ".devcontext/context.json";
export const DEFAULT_CACHE_REL_PATH = ".devcontext/cache/scan-cache.json";

export const AdapterIdSchema = z.enum([
  "agents-md",
  "claude-code",
  "antigravity",
  "cursor",
  "github-copilot",
  "codex",
]);

export type AdapterId = z.infer<typeof AdapterIdSchema>;

export const RuleSeveritySchema = z.enum(["error", "warning", "info"]);
export type RuleSeverity = z.infer<typeof RuleSeveritySchema>;

export const RuleCategorySchema = z.enum([
  "general",
  "typescript",
  "frontend",
  "backend",
  "mobile",
  "api",
  "database",
  "performance",
  "security",
  "testing",
  "accessibility",
  "documentation",
  "error-handling",
  "observability",
  "git",
  "dependencies",
]);

export type RuleCategory = z.infer<typeof RuleCategorySchema>;

export const RuleOverrideSchema = z.object({
  enabled: z.boolean().optional(),
  severity: RuleSeveritySchema.optional(),
  reason: z.string().min(1).max(500).optional(),
  value: z.string().max(500).optional(),
});

export type RuleOverride = z.infer<typeof RuleOverrideSchema>;

export const DevContextConfigSchema = z.object({
  schemaVersion: z.literal(CONFIG_SCHEMA_VERSION).default(CONFIG_SCHEMA_VERSION),
  project: z
    .object({
      name: z.string().min(1).max(200).optional(),
      description: z.string().max(1000).optional(),
    })
    .default({}),
  scanner: z
    .object({
      maxFileBytes: z
        .number()
        .int()
        .min(1024)
        .max(10 * 1024 * 1024)
        .default(1_048_576),
      concurrency: z.number().int().min(1).max(64).default(16),
      extraIgnore: z.array(z.string().max(300)).default([]),
      maxFiles: z.number().int().min(100).max(500_000).default(100_000),
    })
    .default({
      maxFileBytes: 1_048_576,
      concurrency: 16,
      extraIgnore: [],
      maxFiles: 100_000,
    }),
  adapters: z
    .object({
      enabled: z.array(AdapterIdSchema).default(["agents-md", "claude-code", "antigravity"]),
      managedFilePolicy: z.enum(["managed-section", "skip-existing"]).default("managed-section"),
    })
    .default({
      enabled: ["agents-md", "claude-code", "antigravity"],
      managedFilePolicy: "managed-section",
    }),
  rules: z
    .object({
      enabledCategories: z.array(RuleCategorySchema).optional(),
      disabledRuleIds: z.array(z.string().min(1).max(120)).default([]),
      overrides: z.record(z.string(), RuleOverrideSchema).default({}),
      customRulesDir: z.string().min(1).max(200).default(".devcontext/rules"),
    })
    .default({
      disabledRuleIds: [],
      overrides: {},
      customRulesDir: ".devcontext/rules",
    }),
  memory: z
    .object({
      decisionsDir: z.string().min(1).max(200).default(".devcontext/decisions"),
      conventionsDir: z.string().min(1).max(200).default(".devcontext/conventions"),
      knowledgeDir: z.string().min(1).max(200).default(".devcontext/knowledge"),
      reportsDir: z.string().min(1).max(200).default(".devcontext/reports"),
    })
    .default({
      decisionsDir: ".devcontext/decisions",
      conventionsDir: ".devcontext/conventions",
      knowledgeDir: ".devcontext/knowledge",
      reportsDir: ".devcontext/reports",
    }),
  verification: z
    .object({
      failOnSeverity: RuleSeveritySchema.default("error"),
      commandTimeoutMs: z.number().int().min(1000).max(600_000).default(60_000),
      maxOutputBytes: z.number().int().min(1024).max(2_097_152).default(131_072),
    })
    .default({
      failOnSeverity: "error",
      commandTimeoutMs: 60_000,
      maxOutputBytes: 131_072,
    }),
  sync: z
    .object({
      backupDir: z.string().min(1).max(200).default(".devcontext/backups"),
      maxBackups: z.number().int().min(1).max(200).default(20),
    })
    .default({
      backupDir: ".devcontext/backups",
      maxBackups: 20,
    }),
});

export type DevContextConfig = z.infer<typeof DevContextConfigSchema>;

export function createDefaultConfig(overrides?: {
  projectName?: string;
  adapters?: AdapterId[];
}): DevContextConfig {
  return DevContextConfigSchema.parse({
    schemaVersion: CONFIG_SCHEMA_VERSION,
    project: overrides?.projectName ? { name: overrides.projectName } : {},
    adapters: {
      enabled: overrides?.adapters ?? ["agents-md", "claude-code", "antigravity"],
      managedFilePolicy: "managed-section",
    },
  });
}
