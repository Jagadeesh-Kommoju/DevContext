import type { ScanResult } from "../scanner/index.js";

export type ConfidenceLevel = "high" | "medium" | "low";
export type EvidenceKind = "file" | "config" | "manifest" | "decision" | "command" | "inference";

export interface Evidence {
  kind: EvidenceKind;
  source: string;
  location?: string;
  detail: string;
  confidence: ConfidenceLevel;
}

export type FactCategory =
  | "metadata"
  | "language"
  | "framework"
  | "package-manager"
  | "runtime"
  | "dependency"
  | "build-tool"
  | "testing"
  | "database"
  | "orm"
  | "deployment"
  | "docker"
  | "ci"
  | "ai-instructions"
  | "documentation"
  | "monorepo"
  | "entry-point"
  | "command"
  | "convention";

export interface DetectedFact {
  id: string;
  category: FactCategory;
  name: string;
  value: string;
  version?: string;
  confidence: ConfidenceLevel;
  evidence: Evidence[];
  supportLevel: "full" | "basic";
}

export interface DetectedConflict {
  id: string;
  title: string;
  description: string;
  sources: Evidence[];
  severity: "error" | "warning" | "info";
}

export interface UnknownItem {
  id: string;
  topic: string;
  reason: string;
  suggestion: string;
}

export interface CommandInfo {
  name: string;
  command: string;
  source: string;
  category: "dev" | "build" | "test" | "lint" | "typecheck" | "format" | "start" | "other";
}

export interface WorkspaceMember {
  name: string;
  relPath: string;
  private: boolean;
  frameworks: string[];
  scripts: string[];
}

export interface PackageManifestSummary {
  relPath: string;
  name?: string;
  version?: string;
  description?: string;
  license?: string;
  type?: string;
  packageManager?: string;
  engines: Record<string, string>;
  scripts: Record<string, string>;
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
  peerDependencies: Record<string, string>;
  workspaces: string[];
  entryPoints: string[];
  parseError?: string;
}

export interface DetectorWarning {
  detector: string;
  file: string;
  message: string;
}

export interface DetectionOutput {
  facts: DetectedFact[];
  conflicts: DetectedConflict[];
  unknowns: UnknownItem[];
  commands: CommandInfo[];
  workspaceMembers: WorkspaceMember[];
  manifest?: PackageManifestSummary;
  existingInstructionFiles: string[];
  unsupportedTechnologies: string[];
  warnings: DetectorWarning[];
  tsConfig?: {
    strict?: boolean;
    noUncheckedIndexedAccess?: boolean;
    module?: string;
    target?: string;
    source: string;
  };
  detectedPackageManager?: "npm" | "pnpm" | "yarn" | "bun";
}

export interface DetectorContext {
  repoRoot: string;
  scan: ScanResult;
  manifest?: PackageManifestSummary;
}

export interface DetectorPlugin {
  readonly id: string;
  readonly description: string;
  readonly supportedLanguages: readonly string[];
  detect(ctx: DetectorContext): Promise<Partial<DetectionOutput>>;
}
