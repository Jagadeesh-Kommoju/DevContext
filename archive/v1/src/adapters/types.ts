import type { AdapterId } from "../config/index.js";
import type { ProjectContext } from "../context/index.js";
import type { DiffSummary } from "../utils/index.js";

export interface AdapterCompatibilityEntry {
  id: AdapterId;
  displayName: string;
  targetPaths: string[];
  formatNote: string;
  docsCheckedDate: string;
  docsSource: string;
  liveIdeVerified: boolean;
}

export interface RenderedAdapterFile {
  relPath: string;
  sectionId: string;
  body: string;
  frontmatter?: string;
}

export interface AdapterDetectionResult {
  adapterId: AdapterId;
  detectedFiles: string[];
  hasManagedSection: boolean;
  notes: string[];
}

export interface AdapterValidationIssue {
  severity: "error" | "warning" | "info";
  file: string;
  message: string;
  suggestion: string;
}

export interface AdapterFilePreview {
  adapterId: AdapterId;
  relPath: string;
  action: "create" | "update" | "unchanged" | "conflict";
  content: string;
  diff: DiffSummary;
  conflictReason?: string;
}

export interface AdapterApplyOutcome {
  adapterId: AdapterId;
  relPath: string;
  action: "create" | "update" | "unchanged" | "conflict";
  backupId?: string;
}

export interface AssistantAdapter {
  readonly id: AdapterId;
  readonly displayName: string;
  readonly compatibility: AdapterCompatibilityEntry;
  detect(repoRoot: string): Promise<AdapterDetectionResult>;
  validate(repoRoot: string, context?: ProjectContext): Promise<AdapterValidationIssue[]>;
  render(context: ProjectContext, allEnabledAdapters: readonly AdapterId[]): RenderedAdapterFile[];
  preview(
    repoRoot: string,
    context: ProjectContext,
    allEnabledAdapters: readonly AdapterId[],
    policy?: "managed-section" | "skip-existing",
  ): Promise<AdapterFilePreview[]>;
  compare(
    repoRoot: string,
    context: ProjectContext,
    allEnabledAdapters: readonly AdapterId[],
  ): Promise<AdapterFilePreview[]>;
  apply(
    repoRoot: string,
    context: ProjectContext,
    allEnabledAdapters: readonly AdapterId[],
    policy?: "managed-section" | "skip-existing",
  ): Promise<AdapterApplyOutcome[]>;
  restore(repoRoot: string, backupId?: string): Promise<string[]>;
}
