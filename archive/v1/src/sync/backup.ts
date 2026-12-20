import { randomBytes } from "node:crypto";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { z } from "zod";
import {
  DevContextError,
  normalizeRelPath,
  resolveContainedPath,
  safeReadJsonFile,
  safeReadTextFile,
  safeWriteFileAtomic,
  sha256,
  stableStringify,
} from "../utils/index.js";

const BackupEntrySchema = z.object({
  relPath: z.string(),
  existed: z.boolean(),
  backupFile: z.string().optional(),
  originalSha256: z.string().optional(),
  appliedSha256: z.string(),
});

const BackupManifestSchema = z.object({
  id: z.string(),
  createdAt: z.string(),
  entries: z.array(BackupEntrySchema),
});

export type BackupEntry = z.infer<typeof BackupEntrySchema>;
export type BackupManifest = z.infer<typeof BackupManifestSchema>;

export interface PlannedBackupItem {
  relPath: string;
  appliedContent: string;
}

export interface RestoreResult {
  backupId: string;
  restoredFiles: string[];
  removedFiles: string[];
  skippedFiles: { relPath: string; reason: string }[];
}

function makeBackupId(): string {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  return `${stamp}-${randomBytes(3).toString("hex")}`;
}

export async function listBackups(
  repoRoot: string,
  backupDir = ".devcontext/backups",
): Promise<BackupManifest[]> {
  let entries;
  try {
    const safeDir = await resolveContainedPath(repoRoot, backupDir);
    entries = await fs.readdir(safeDir, { withFileTypes: true });
  } catch {
    return [];
  }

  const manifests: BackupManifest[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) {
      continue;
    }
    const manifestRel = normalizeRelPath(`${backupDir}/${entry.name}/manifest.json`);
    const read = await safeReadJsonFile(repoRoot, manifestRel);
    if (!read.ok) {
      continue;
    }
    const parsed = BackupManifestSchema.safeParse(read.data);
    if (parsed.success) {
      manifests.push(parsed.data);
    }
  }

  return manifests.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function createBackup(
  repoRoot: string,
  items: readonly PlannedBackupItem[],
  backupDir = ".devcontext/backups",
  maxBackups = 20,
): Promise<BackupManifest> {
  const id = makeBackupId();
  const baseRel = normalizeRelPath(`${backupDir}/${id}`);
  const entries: BackupEntry[] = [];

  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    if (!item) {
      continue;
    }
    const relPath = normalizeRelPath(item.relPath);
    const read = await safeReadTextFile(repoRoot, relPath, { maxBytes: 5 * 1024 * 1024 });

    if (read.ok) {
      const backupFile = `files/${String(i).padStart(3, "0")}-${path.basename(relPath)}.bak`;
      await safeWriteFileAtomic(repoRoot, `${baseRel}/${backupFile}`, read.content);
      entries.push({
        relPath,
        existed: true,
        backupFile,
        originalSha256: sha256(read.content),
        appliedSha256: sha256(item.appliedContent),
      });
    } else if (read.reason === "missing") {
      entries.push({
        relPath,
        existed: false,
        appliedSha256: sha256(item.appliedContent),
      });
    } else {
      throw new DevContextError(
        "BACKUP_FAILED",
        `Cannot safely back up existing file ${relPath}: ${read.detail}`,
      );
    }
  }

  const manifest: BackupManifest = {
    id,
    createdAt: new Date().toISOString(),
    entries,
  };
  await safeWriteFileAtomic(repoRoot, `${baseRel}/manifest.json`, stableStringify(manifest, 2));

  // Prune old backups beyond maxBackups cleanly.
  const all = await listBackups(repoRoot, backupDir);
  if (all.length > maxBackups) {
    for (const old of all.slice(maxBackups)) {
      const oldDir = await resolveContainedPath(repoRoot, `${backupDir}/${old.id}`);
      await fs.rm(oldDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  return manifest;
}

export async function restoreBackup(
  repoRoot: string,
  backupId?: string,
  options?: { backupDir?: string; force?: boolean },
): Promise<RestoreResult> {
  const backupDir = options?.backupDir ?? ".devcontext/backups";
  const backups = await listBackups(repoRoot, backupDir);
  if (backups.length === 0) {
    throw new DevContextError("NO_BACKUPS", "No DevContext backups found to restore.", {
      suggestion: "Backups are created automatically whenever `devcontext sync` modifies files.",
    });
  }

  const manifest = backupId ? backups.find((b) => b.id === backupId) : backups[0];
  if (!manifest) {
    throw new DevContextError("BACKUP_NOT_FOUND", `Backup "${backupId}" was not found.`, {
      suggestion: `Available backups: ${backups.map((b) => b.id).join(", ")}`,
    });
  }

  const restoredFiles: string[] = [];
  const removedFiles: string[] = [];
  const skippedFiles: { relPath: string; reason: string }[] = [];

  for (const entry of manifest.entries) {
    const safeTarget = await resolveContainedPath(repoRoot, entry.relPath);
    const current = await safeReadTextFile(repoRoot, entry.relPath, { maxBytes: 5 * 1024 * 1024 });

    if (!options?.force && current.ok && sha256(current.content) !== entry.appliedSha256) {
      skippedFiles.push({
        relPath: entry.relPath,
        reason: "File was modified after backup; pass --force to overwrite.",
      });
      continue;
    }

    if (entry.existed && entry.backupFile) {
      const bakRel = normalizeRelPath(`${backupDir}/${manifest.id}/${entry.backupFile}`);
      const bakRead = await safeReadTextFile(repoRoot, bakRel, { maxBytes: 5 * 1024 * 1024 });
      if (!bakRead.ok) {
        skippedFiles.push({
          relPath: entry.relPath,
          reason: `Backup payload unreadable: ${bakRead.detail}`,
        });
        continue;
      }
      if (entry.originalSha256 && sha256(bakRead.content) !== entry.originalSha256) {
        throw new DevContextError(
          "BACKUP_CORRUPTED",
          `Backup checksum mismatch for ${entry.relPath} in backup ${manifest.id}.`,
        );
      }
      await safeWriteFileAtomic(repoRoot, entry.relPath, bakRead.content);
      restoredFiles.push(entry.relPath);
    } else if (!entry.existed) {
      if (current.ok) {
        await fs.unlink(safeTarget);
        removedFiles.push(entry.relPath);
      }
    }
  }

  return { backupId: manifest.id, restoredFiles, removedFiles, skippedFiles };
}
