import type { AdapterFilePreview, AssistantAdapter } from "../adapters/index.js";
import type { AdapterId } from "../config/index.js";
import type { ProjectContext } from "../context/index.js";
import { DevContextError, detectSecrets, safeWriteFileAtomic } from "../utils/index.js";
import { createBackup } from "./backup.js";

export interface SyncOptions {
  dryRun?: boolean;
  policy?: "managed-section" | "skip-existing";
  backupDir?: string;
  maxBackups?: number;
}

export interface SyncResult {
  dryRun: boolean;
  files: AdapterFilePreview[];
  changedCount: number;
  conflictCount: number;
  backupId?: string;
  secretBlocked: boolean;
}

export async function planSync(
  repoRoot: string,
  context: ProjectContext,
  adapters: readonly AssistantAdapter[],
  enabledAdapterIds: readonly AdapterId[],
  policy: "managed-section" | "skip-existing" = "managed-section",
): Promise<AdapterFilePreview[]> {
  const seenPaths = new Set<string>();
  const planned: AdapterFilePreview[] = [];

  for (const adapter of adapters) {
    const previews = await adapter.preview(repoRoot, context, enabledAdapterIds, policy);
    for (const preview of previews) {
      if (seenPaths.has(preview.relPath)) {
        continue;
      }
      seenPaths.add(preview.relPath);
      planned.push(preview);
    }
  }

  return planned;
}

export async function executeSync(
  repoRoot: string,
  context: ProjectContext,
  adapters: readonly AssistantAdapter[],
  enabledAdapterIds: readonly AdapterId[],
  options: SyncOptions = {},
): Promise<SyncResult> {
  const dryRun = options.dryRun ?? false;
  const policy = options.policy ?? "managed-section";
  const files = await planSync(repoRoot, context, adapters, enabledAdapterIds, policy);

  const conflicts = files.filter((f) => f.action === "conflict");
  const pendingWrites = files.filter((f) => f.action === "create" || f.action === "update");

  // Screen rendered outputs for accidental secrets before writing anything.
  for (const file of pendingWrites) {
    const secrets = detectSecrets(file.content);
    if (secrets.length > 0) {
      throw new DevContextError(
        "SECRET_DETECTED",
        `Refusing to write ${file.relPath}: detected potential secret (${secrets[0]?.kind} on line ${secrets[0]?.line}).`,
        {
          suggestion:
            "Remove sensitive values from project metadata, rules, or decisions and re-run sync.",
        },
      );
    }
  }

  if (dryRun || pendingWrites.length === 0) {
    return {
      dryRun,
      files,
      changedCount: pendingWrites.length,
      conflictCount: conflicts.length,
      secretBlocked: false,
    };
  }

  if (conflicts.length > 0) {
    return {
      dryRun,
      files,
      changedCount: 0,
      conflictCount: conflicts.length,
      secretBlocked: false,
    };
  }

  const backup = await createBackup(
    repoRoot,
    pendingWrites.map((f) => ({ relPath: f.relPath, appliedContent: f.content })),
    options.backupDir,
    options.maxBackups,
  );

  for (const file of pendingWrites) {
    await safeWriteFileAtomic(repoRoot, file.relPath, file.content);
  }

  return {
    dryRun: false,
    files,
    changedCount: pendingWrites.length,
    conflictCount: 0,
    backupId: backup.id,
    secretBlocked: false,
  };
}
