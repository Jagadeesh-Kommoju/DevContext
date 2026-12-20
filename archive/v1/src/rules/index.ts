export { BUILTIN_RULES } from "./builtin.js";
export { detectRuleContradictions, evaluateRules, loadCustomRules } from "./engine.js";
export { EngineeringRuleSchema, RULE_PRIORITY_ORDER, RulePrioritySchema } from "./types.js";
export type {
  EngineeringRule,
  EvaluatedRulesResult,
  RuleContradiction,
  RulePriority,
} from "./types.js";
