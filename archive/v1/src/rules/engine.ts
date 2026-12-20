import { parse as parseYaml } from "yaml";
import { z } from "zod";
import type { DevContextConfig } from "../config/index.js";
import type { DetectedFact } from "../detectors/index.js";
import { safeReadTextFile } from "../utils/index.js";
import { BUILTIN_RULES } from "./builtin.js";
import { EngineeringRuleSchema, RULE_PRIORITY_ORDER } from "./types.js";
import type { EngineeringRule, EvaluatedRulesResult, RuleContradiction } from "./types.js";
import * as fs from "node:fs/promises";
import * as path from "node:path";

const CustomRuleFileSchema = z.object({
  rules: z.array(EngineeringRuleSchema),
});

export async function loadCustomRules(
  repoRoot: string,
  customRulesDir: string,
): Promise<{ rules: EngineeringRule[]; sources: string[]; warnings: string[] }> {
  const fullDir = path.resolve(repoRoot, customRulesDir);
  let entries;
  try {
    entries = await fs.readdir(fullDir, { withFileTypes: true });
  } catch {
    return { rules: [], sources: [], warnings: [] };
  }

  entries.sort((a, b) => a.name.localeCompare(b.name));
  const rules: EngineeringRule[] = [];
  const sources: string[] = [];
  const warnings: string[] = [];

  for (const entry of entries) {
    if (!entry.isFile()) {
      continue;
    }
    const lower = entry.name.toLowerCase();
    if (!lower.endsWith(".yaml") && !lower.endsWith(".yml") && !lower.endsWith(".json")) {
      continue;
    }
    const relPath = `${customRulesDir}/${entry.name}`.replace(/\\/g, "/");
    const read = await safeReadTextFile(repoRoot, relPath, { maxBytes: 512_000 });
    if (!read.ok) {
      warnings.push(`Skipped custom rule file ${relPath}: ${read.detail}`);
      continue;
    }

    try {
      const parsed: unknown = lower.endsWith(".json")
        ? JSON.parse(read.content.replace(/^\uFEFF/, ""))
        : parseYaml(read.content, { maxAliasCount: 25, uniqueKeys: true });

      const validated = CustomRuleFileSchema.safeParse(parsed);
      if (!validated.success) {
        warnings.push(
          `Invalid custom rule file ${relPath}: ${validated.error.issues.map((i) => i.message).join("; ")}`,
        );
        continue;
      }

      for (const r of validated.data.rules) {
        rules.push({
          ...r,
          sourcePriority:
            r.sourcePriority === "default"
              ? r.scope
                ? "directory"
                : "repository"
              : r.sourcePriority,
        });
      }
      sources.push(relPath);
    } catch (error) {
      warnings.push(
        `Failed to parse custom rule file ${relPath}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  return { rules, sources, warnings };
}

function ruleApplies(rule: EngineeringRule, techNames: Set<string>): boolean {
  if (rule.applicableTechnologies.includes("*")) {
    return true;
  }
  return rule.applicableTechnologies.some((t) => techNames.has(t.toLowerCase()));
}

export function detectRuleContradictions(rules: readonly EngineeringRule[]): RuleContradiction[] {
  const byKey = new Map<string, EngineeringRule[]>();
  for (const rule of rules) {
    if (!rule.conflictKey || !rule.stance) {
      continue;
    }
    const group = byKey.get(rule.conflictKey) ?? [];
    group.push(rule);
    byKey.set(rule.conflictKey, group);
  }

  const contradictions: RuleContradiction[] = [];
  for (const [key, group] of byKey.entries()) {
    const stances = new Set(group.map((r) => r.stance));
    if (stances.size > 1) {
      const ruleIds = group.map((r) => r.id).sort();
      contradictions.push({
        id: `rule-conflict:${key}`,
        conflictKey: key,
        title: `Contradictory rules for "${key}"`,
        description: `Active rules disagree on "${key}": ${group.map((r) => `${r.id} (${r.stance})`).join(" vs ")}.`,
        ruleIds,
        severity: "error",
      });
    }
  }
  return contradictions.sort((a, b) => a.id.localeCompare(b.id));
}

export function evaluateRules(
  facts: readonly DetectedFact[],
  config: DevContextConfig,
  customRules: readonly EngineeringRule[] = [],
  customSources: readonly string[] = [],
): EvaluatedRulesResult {
  const techNames = new Set<string>();
  for (const fact of facts) {
    techNames.add(fact.name.toLowerCase());
    techNames.add(fact.value.toLowerCase());
  }

  // Merge by rule ID using explicit priority order (decision > repository > directory > technology > default).
  const merged = new Map<string, EngineeringRule>();
  for (const rule of [...BUILTIN_RULES, ...customRules]) {
    const existing = merged.get(rule.id);
    if (
      !existing ||
      RULE_PRIORITY_ORDER[rule.sourcePriority] >= RULE_PRIORITY_ORDER[existing.sourcePriority]
    ) {
      merged.set(rule.id, rule);
    }
  }

  const enabledCats = config.rules.enabledCategories
    ? new Set(config.rules.enabledCategories)
    : undefined;
  const disabledIds = new Set(config.rules.disabledRuleIds);

  const activeRules: EngineeringRule[] = [];
  const disabledRules: EngineeringRule[] = [];

  for (const rule of merged.values()) {
    if (!ruleApplies(rule, techNames)) {
      continue;
    }

    const override = config.rules.overrides[rule.id];
    const isEnabled =
      override?.enabled !== undefined
        ? override.enabled
        : !disabledIds.has(rule.id) &&
          (enabledCats === undefined || enabledCats.has(rule.category));

    const resolvedRule: EngineeringRule = {
      ...rule,
      severity: override?.severity ?? rule.severity,
      reason: override?.reason ? `${rule.reason} (Override: ${override.reason})` : rule.reason,
    };

    if (isEnabled) {
      activeRules.push(resolvedRule);
    } else {
      disabledRules.push(resolvedRule);
    }
  }

  activeRules.sort((a, b) => a.id.localeCompare(b.id));
  disabledRules.sort((a, b) => a.id.localeCompare(b.id));

  const contradictions = detectRuleContradictions(activeRules);
  return {
    activeRules,
    disabledRules,
    contradictions,
    sources: ["builtin", ...customSources],
  };
}
