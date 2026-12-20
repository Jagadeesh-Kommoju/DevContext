import * as path from "node:path";
import type { DevContextConfig } from "../config/index.js";
import type { DetectionOutput } from "../detectors/index.js";
import type { AdrRecord } from "../memory/index.js";
import type { EvaluatedRulesResult } from "../rules/index.js";
import type { ScanResult } from "../scanner/index.js";
import { CONTEXT_SCHEMA_VERSION, ProjectContextSchema } from "./schema.js";
import type { ProjectContext } from "./schema.js";

export interface BuildContextInput {
  repoRoot: string;
  generatorVersion: string;
  config: DevContextConfig;
  scan: ScanResult;
  detection: DetectionOutput;
  decisions: AdrRecord[];
  evaluatedRules: EvaluatedRulesResult;
  conventions: string[];
  knowledgeNotes: string[];
}

export function buildProjectContext(input: BuildContextInput): ProjectContext {
  const { config, scan, detection, decisions, evaluatedRules } = input;
  const manifest =
    detection.manifest && !detection.manifest.parseError ? detection.manifest : undefined;

  const projectName =
    config.project.name ??
    manifest?.name ??
    path.basename(path.resolve(input.repoRoot)) ??
    "unnamed-project";

  const toolManagedTopDirs = new Set([
    ".devcontext",
    ".agents",
    ".agent",
    ".claude",
    ".cursor",
    ".github",
  ]);
  const topLevelDirectories = scan.directories
    .filter((d) => !d.includes("/") && !toolManagedTopDirs.has(d))
    .sort((a, b) => a.localeCompare(b));

  const entryPoints = detection.facts
    .filter((f) => f.category === "entry-point")
    .map((f) => f.value)
    .sort((a, b) => a.localeCompare(b));

  const isMonorepo = detection.facts.some((f) => f.category === "monorepo");

  const recommendations = evaluatedRules.activeRules.map((rule) => ({
    id: `rec:${rule.id}`,
    title: rule.title,
    reason: rule.reason,
    ruleId: rule.id,
    category: rule.category,
    severity: rule.severity,
    evidence: [
      {
        kind: "inference" as const,
        source: `rule:${rule.id}`,
        detail: `Recommended by ${rule.sourcePriority} rule (${rule.applicableTechnologies.join(", ") || "all projects"}).`,
        confidence: "medium" as const,
      },
    ],
    remediation: rule.remediation,
    automaticallyVerifiable: rule.automaticallyVerifiable,
  }));

  const conflicts = [
    ...detection.conflicts.map((c) => ({
      id: c.id,
      title: c.title,
      description: c.description,
      severity: c.severity,
      sources: c.sources,
    })),
    ...evaluatedRules.contradictions.map((c) => ({
      id: c.id,
      title: c.title,
      description: c.description,
      severity: c.severity,
      sources: c.ruleIds.map((ruleId) => ({
        kind: "config" as const,
        source: `rule:${ruleId}`,
        detail: `Rule ${ruleId} participates in contradictory directives.`,
        confidence: "high" as const,
      })),
    })),
  ].sort((a, b) => a.id.localeCompare(b.id));

  const decisionSummaries = decisions
    .map((d) => ({
      id: d.id,
      title: d.title,
      status: d.status,
      date: d.date,
      decision: d.decision,
      filePath: d.filePath,
      relatedFiles: d.relatedFiles,
      supersededBy: d.supersededBy,
    }))
    .sort((a, b) => a.id.localeCompare(b.id));

  const databaseConventions = input.conventions.filter((c) =>
    /\b(database|sql|postgres|mysql|sqlite|mongo|migration|prisma|drizzle|schema|orm)\b/i.test(c),
  );
  const codingConventions = input.conventions.filter((c) => !databaseConventions.includes(c));

  const businessRules = input.knowledgeNotes.filter((n) =>
    /\b(business|domain|invariant|billing|permission|policy|constraint)\b/i.test(n),
  );

  const knownLimitations = input.knowledgeNotes.filter((n) =>
    /\b(limit|limitation|known issue|caveat|workaround|deprecated|legacy)\b/i.test(n),
  );

  const context: ProjectContext = {
    schemaVersion: CONTEXT_SCHEMA_VERSION,
    generatedAt: scan.scannedAt,
    generatorVersion: input.generatorVersion,
    repoFingerprint: scan.fingerprint,
    project: {
      name: projectName,
      description: config.project.description ?? manifest?.description,
      version: manifest?.version,
      license: manifest?.license,
      packageManager: detection.detectedPackageManager,
      nodeEngine: manifest?.engines?.node,
      moduleSystem: manifest?.type,
    },
    architecture: {
      isMonorepo,
      topLevelDirectories,
      entryPoints,
      workspaceMembers: detection.workspaceMembers.map((m) => ({
        name: m.name,
        relPath: m.relPath,
        frameworks: m.frameworks,
        scripts: m.scripts,
      })),
    },
    commands: detection.commands,
    manifestSnapshot: manifest
      ? {
          dependencies: manifest.dependencies,
          devDependencies: manifest.devDependencies,
          scripts: manifest.scripts,
          packageManager: detection.detectedPackageManager,
        }
      : undefined,
    existingInstructionFiles: detection.existingInstructionFiles,
    unsupportedTechnologies: detection.unsupportedTechnologies,
    facts: detection.facts,
    decisions: decisionSummaries,
    recommendations,
    unknowns: detection.unknowns,
    conflicts,
    developerPreferences: {
      enabledAdapters: config.adapters.enabled.slice().sort(),
      disabledRuleIds: config.rules.disabledRuleIds.slice().sort(),
    },
    knownLimitations,
    businessRules,
    databaseConventions,
    codingConventions,
    scanStats: {
      fileCount: scan.files.length,
      directoryCount: scan.directories.length,
      durationMs: scan.durationMs,
      skippedSensitive: scan.skipped.sensitive,
      skippedIgnored: scan.skipped.ignored,
      skippedSymlinks: scan.skipped.symlink + scan.skipped.symlinkLoop + scan.skipped.symlinkEscape,
      cacheHits: scan.cacheHits,
      cacheMisses: scan.cacheMisses,
      extensionCounts: scan.extensionCounts,
    },
  };

  return ProjectContextSchema.parse(context);
}
