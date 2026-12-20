import * as fs from "node:fs/promises";
import * as path from "node:path";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import {
  DevContextError,
  detectSecrets,
  normalizeRelPath,
  resolveContainedPath,
  safeReadTextFile,
  safeWriteFileAtomic,
} from "../utils/index.js";
import { AdrFrontmatterSchema } from "./types.js";
import type { AdrRecord, AdrStatus, CreateAdrInput, MemoryNote } from "./types.js";

function slugify(title: string): string {
  return (
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 60) || "decision"
  );
}

function assertNoSecrets(label: string, content: string): void {
  const findings = detectSecrets(content);
  if (findings.length > 0) {
    throw new DevContextError(
      "SECRET_DETECTED",
      `Refusing to save ${label}: detected potential secret (${findings[0]?.kind} on line ${findings[0]?.line}).`,
      {
        suggestion:
          "Remove sensitive credentials or tokens before storing records in project memory.",
      },
    );
  }
}

export function renderAdrMarkdown(record: Omit<AdrRecord, "filePath">): string {
  const frontmatterObj: Record<string, unknown> = {
    id: record.id,
    title: record.title,
    date: record.date,
    status: record.status,
    relatedFiles: record.relatedFiles,
    supersedes: record.supersedes,
  };
  if (record.supersededBy) {
    frontmatterObj.supersededBy = record.supersededBy;
  }
  if (record.tags.length > 0) {
    frontmatterObj.tags = record.tags;
  }

  const fm = stringifyYaml(frontmatterObj, { lineWidth: 100 }).trimEnd();
  const alts =
    record.alternatives.length > 0
      ? record.alternatives.map((a) => `- ${a}`).join("\n")
      : "- None recorded yet.";
  const cons =
    record.consequences.length > 0
      ? record.consequences.map((c) => `- ${c}`).join("\n")
      : "- None recorded yet.";
  const files =
    record.relatedFiles.length > 0
      ? record.relatedFiles.map((f) => `- \`${f}\``).join("\n")
      : "- None specified.";

  return [
    "---",
    fm,
    "---",
    "",
    `# ${record.id}: ${record.title}`,
    "",
    `- **Status:** ${record.status}`,
    `- **Date:** ${record.date}`,
    ...(record.supersededBy ? [`- **Superseded by:** ${record.supersededBy}`] : []),
    ...(record.supersedes.length > 0 ? [`- **Supersedes:** ${record.supersedes.join(", ")}`] : []),
    "",
    "## Context",
    "",
    record.context.trim(),
    "",
    "## Decision",
    "",
    record.decision.trim(),
    "",
    "## Alternatives Considered",
    "",
    alts,
    "",
    "## Consequences",
    "",
    cons,
    "",
    "## Related Files",
    "",
    files,
    "",
  ].join("\n");
}

function extractSection(body: string, heading: string): string {
  const escaped = heading.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`^##\\s+${escaped}\\s*\\r?\\n([\\s\\S]*?)(?=^##\\s+|$)`, "m").exec(body);
  return match?.[1]?.trim() ?? "";
}

function extractBullets(sectionText: string): string[] {
  return sectionText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.startsWith("- "))
    .map((line) => line.slice(2).trim())
    .filter((line) => line !== "None recorded yet." && line !== "None specified.");
}

export function parseAdrMarkdown(raw: string, filePath: string): AdrRecord | undefined {
  const fmMatch = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(raw);
  if (!fmMatch) {
    return undefined;
  }
  const yamlText = fmMatch[1] ?? "";
  const body = fmMatch[2] ?? "";

  let fmRaw: unknown;
  try {
    fmRaw = parseYaml(yamlText, { maxAliasCount: 25 });
  } catch {
    return undefined;
  }

  const parsed = AdrFrontmatterSchema.safeParse(fmRaw);
  if (!parsed.success) {
    return undefined;
  }

  return {
    ...parsed.data,
    context: extractSection(body, "Context"),
    decision: extractSection(body, "Decision"),
    alternatives: extractBullets(extractSection(body, "Alternatives Considered")),
    consequences: extractBullets(extractSection(body, "Consequences")),
    filePath: normalizeRelPath(filePath),
  };
}

export async function listDecisions(repoRoot: string, decisionsDir: string): Promise<AdrRecord[]> {
  const safeDir = await resolveContainedPath(repoRoot, decisionsDir);
  let entries;
  try {
    entries = await fs.readdir(safeDir, { withFileTypes: true });
  } catch {
    return [];
  }

  const records: AdrRecord[] = [];
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.toLowerCase().endsWith(".md")) {
      continue;
    }
    const relPath = normalizeRelPath(`${decisionsDir}/${entry.name}`);
    const read = await safeReadTextFile(repoRoot, relPath, { maxBytes: 512_000 });
    if (!read.ok) {
      continue;
    }
    const parsed = parseAdrMarkdown(read.content, relPath);
    if (parsed) {
      records.push(parsed);
    }
  }

  return records.sort((a, b) => a.id.localeCompare(b.id));
}

function nextAdrNumber(existing: readonly AdrRecord[]): number {
  let max = 0;
  for (const rec of existing) {
    const num = Number.parseInt(rec.id.replace("ADR-", ""), 10);
    if (Number.isFinite(num) && num > max) {
      max = num;
    }
  }
  return max + 1;
}

export async function addDecision(
  repoRoot: string,
  decisionsDir: string,
  input: CreateAdrInput,
): Promise<AdrRecord> {
  const existing = await listDecisions(repoRoot, decisionsDir);
  const num = nextAdrNumber(existing);
  const id = `ADR-${String(num).padStart(4, "0")}`;
  const date = input.date ?? new Date().toISOString().slice(0, 10);
  const fileName = `${String(num).padStart(4, "0")}-${slugify(input.title)}.md`;
  const relPath = normalizeRelPath(`${decisionsDir}/${fileName}`);

  const recordWithoutPath: Omit<AdrRecord, "filePath"> = {
    id,
    title: input.title.trim(),
    date,
    status: input.status ?? "accepted",
    context: input.context.trim(),
    decision: input.decision.trim(),
    alternatives: input.alternatives ?? [],
    consequences: input.consequences ?? [],
    relatedFiles: (input.relatedFiles ?? []).map(normalizeRelPath),
    supersedes: input.supersedes ?? [],
    tags: input.tags ?? [],
  };

  const markdown = renderAdrMarkdown(recordWithoutPath);
  assertNoSecrets(id, markdown);

  await safeWriteFileAtomic(repoRoot, relPath, markdown);

  // If this ADR supersedes earlier ones, update their status and link forward.
  for (const oldId of recordWithoutPath.supersedes) {
    const old = existing.find((r) => r.id.toUpperCase() === oldId.toUpperCase());
    if (old) {
      await updateDecision(repoRoot, old, {
        status: "superseded",
        supersededBy: id,
      });
    }
  }

  return { ...recordWithoutPath, filePath: relPath };
}

export async function updateDecision(
  repoRoot: string,
  existing: AdrRecord,
  patch: Partial<{
    title: string;
    context: string;
    decision: string;
    alternatives: string[];
    consequences: string[];
    status: AdrStatus;
    relatedFiles: string[];
    supersededBy: string;
    tags: string[];
  }>,
): Promise<AdrRecord> {
  const updated: AdrRecord = {
    ...existing,
    title: patch.title ?? existing.title,
    context: patch.context ?? existing.context,
    decision: patch.decision ?? existing.decision,
    alternatives: patch.alternatives ?? existing.alternatives,
    consequences: patch.consequences ?? existing.consequences,
    status: patch.status ?? existing.status,
    relatedFiles: patch.relatedFiles
      ? patch.relatedFiles.map(normalizeRelPath)
      : existing.relatedFiles,
    supersededBy: patch.supersededBy ?? existing.supersededBy,
    tags: patch.tags ?? existing.tags,
  };

  const markdown = renderAdrMarkdown(updated);
  assertNoSecrets(updated.id, markdown);
  await safeWriteFileAtomic(repoRoot, updated.filePath, markdown);
  return updated;
}

export async function supersedeDecision(
  repoRoot: string,
  decisionsDir: string,
  oldId: string,
  input: CreateAdrInput,
): Promise<{ previous: AdrRecord; replacement: AdrRecord }> {
  const existing = await listDecisions(repoRoot, decisionsDir);
  const previous = existing.find((r) => r.id.toUpperCase() === oldId.toUpperCase());
  if (!previous) {
    throw new DevContextError("ADR_NOT_FOUND", `Decision ${oldId} not found in ${decisionsDir}.`, {
      suggestion: "Run `devcontext memory list` to view existing decision IDs.",
    });
  }
  const replacement = await addDecision(repoRoot, decisionsDir, {
    ...input,
    supersedes: Array.from(new Set([...(input.supersedes ?? []), previous.id])),
  });
  return {
    previous: { ...previous, status: "superseded", supersededBy: replacement.id },
    replacement,
  };
}

export function searchDecisions(records: readonly AdrRecord[], query: string): AdrRecord[] {
  const q = query.trim().toLowerCase();
  if (q === "") {
    return records.slice();
  }
  return records.filter((rec) => {
    const haystack = [
      rec.id,
      rec.title,
      rec.status,
      rec.context,
      rec.decision,
      rec.alternatives.join(" "),
      rec.consequences.join(" "),
      rec.relatedFiles.join(" "),
      rec.tags.join(" "),
    ]
      .join("\n")
      .toLowerCase();
    return haystack.includes(q);
  });
}

export async function loadMemoryNotes(
  repoRoot: string,
  dirRelPath: string,
  kind: "convention" | "knowledge",
): Promise<MemoryNote[]> {
  const fullDir = path.resolve(repoRoot, dirRelPath);
  let entries;
  try {
    entries = await fs.readdir(fullDir, { withFileTypes: true });
  } catch {
    return [];
  }

  entries.sort((a, b) => a.name.localeCompare(b.name));
  const notes: MemoryNote[] = [];

  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.toLowerCase().endsWith(".md")) {
      continue;
    }
    const relPath = normalizeRelPath(`${dirRelPath}/${entry.name}`);
    const read = await safeReadTextFile(repoRoot, relPath, { maxBytes: 256_000 });
    if (!read.ok) {
      continue;
    }
    // Strip lines containing detected secrets so notes never leak credentials into generated context.
    const lines = read.content
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0 && !line.startsWith("#"))
      .filter((line) => detectSecrets(line).length === 0)
      .map((line) => (line.startsWith("- ") ? line.slice(2).trim() : line));

    if (lines.length > 0) {
      notes.push({ filePath: relPath, kind, lines });
    }
  }
  return notes;
}
