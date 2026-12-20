import { z } from "zod";
import { RuleCategorySchema, RuleSeveritySchema } from "../config/index.js";

export const RulePrioritySchema = z.enum([
  "decision",
  "repository",
  "directory",
  "technology",
  "default",
]);

export type RulePriority = z.infer<typeof RulePrioritySchema>;

export const RULE_PRIORITY_ORDER: Record<RulePriority, number> = {
  decision: 5,
  repository: 4,
  directory: 3,
  technology: 2,
  default: 1,
};

export const EngineeringRuleSchema = z.object({
  id: z.string().min(1).max(120),
  title: z.string().min(1).max(200),
  description: z.string().min(1).max(1000),
  reason: z.string().min(1).max(1000),
  category: RuleCategorySchema,
  applicableTechnologies: z.array(z.string()).default(["*"]),
  severity: RuleSeveritySchema,
  evidenceRequired: z.string().min(1).max(500),
  verificationMethod: z.string().min(1).max(500),
  remediation: z.string().min(1).max(500),
  automaticallyVerifiable: z.boolean(),
  advisoryOnly: z.boolean(),
  /** Optional conflict group & mutually-exclusive stance for contradiction detection. */
  conflictKey: z.string().optional(),
  stance: z.string().optional(),
  /** Optional directory glob scope. */
  scope: z.string().optional(),
  sourcePriority: RulePrioritySchema.default("default"),
});

export type EngineeringRule = z.infer<typeof EngineeringRuleSchema>;

export interface RuleContradiction {
  id: string;
  conflictKey: string;
  title: string;
  description: string;
  ruleIds: string[];
  severity: "error" | "warning" | "info";
}

export interface EvaluatedRulesResult {
  activeRules: EngineeringRule[];
  disabledRules: EngineeringRule[];
  contradictions: RuleContradiction[];
  sources: string[];
}
