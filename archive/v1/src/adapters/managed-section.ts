export interface ManagedSectionMergeResult {
  content: string;
  action: "create" | "update" | "unchanged" | "conflict";
  conflictReason?: string;
}

export function makeStartMarker(sectionId: string): string {
  return `<!-- devcontext:start id="${sectionId}" -->`;
}

export function makeEndMarker(sectionId: string): string {
  return `<!-- devcontext:end id="${sectionId}" -->`;
}

export function wrapManagedSection(sectionId: string, body: string): string {
  const cleanBody = body.replace(/\r\n/g, "\n").trimEnd();
  return [
    makeStartMarker(sectionId),
    "<!-- Managed by DevContext. Edits inside these markers may be updated by `devcontext sync`. -->",
    "<!-- Content outside these markers is preserved verbatim. -->",
    cleanBody,
    makeEndMarker(sectionId),
  ].join("\n");
}

function splitFrontmatter(raw: string): { frontmatter: string; body: string } {
  const normalized = raw.replace(/\r\n/g, "\n");
  const match = /^(---\n[\s\S]*?\n---\n?)([\s\S]*)$/.exec(normalized);
  if (!match) {
    return { frontmatter: "", body: normalized };
  }
  return {
    frontmatter: match[1] ?? "",
    body: match[2] ?? "",
  };
}

/**
 * Merges a managed section into existing Markdown/MDC content without losing any user-authored text.
 * Fails closed with `action: "conflict"` if markers are malformed or duplicated.
 */
export function mergeManagedSection(
  existingRaw: string | undefined,
  sectionId: string,
  sectionBody: string,
  options?: {
    frontmatter?: string;
    policy?: "managed-section" | "skip-existing";
  },
): ManagedSectionMergeResult {
  const block = wrapManagedSection(sectionId, sectionBody);
  const policy = options?.policy ?? "managed-section";

  if (existingRaw === undefined) {
    const fm = options?.frontmatter ? `${options.frontmatter.trimEnd()}\n\n` : "";
    return {
      content: `${fm}${block}\n`,
      action: "create",
    };
  }

  const normalizedExisting = existingRaw.replace(/\r\n/g, "\n");
  const startMarker = makeStartMarker(sectionId);
  const endMarker = makeEndMarker(sectionId);

  const startIdx = normalizedExisting.indexOf(startMarker);
  const secondStartIdx =
    startIdx === -1 ? -1 : normalizedExisting.indexOf(startMarker, startIdx + startMarker.length);
  const endIdx = normalizedExisting.indexOf(endMarker);
  const secondEndIdx =
    endIdx === -1 ? -1 : normalizedExisting.indexOf(endMarker, endIdx + endMarker.length);

  if (policy === "skip-existing" && startIdx === -1 && endIdx === -1) {
    return {
      content: normalizedExisting,
      action: "unchanged",
    };
  }

  if (secondStartIdx !== -1 || secondEndIdx !== -1) {
    return {
      content: normalizedExisting,
      action: "conflict",
      conflictReason: `Duplicate DevContext markers found for section "${sectionId}".`,
    };
  }

  if ((startIdx !== -1 && endIdx === -1) || (startIdx === -1 && endIdx !== -1)) {
    return {
      content: normalizedExisting,
      action: "conflict",
      conflictReason: `Unmatched DevContext marker found for section "${sectionId}". Repair or remove the broken marker before syncing.`,
    };
  }

  if (startIdx !== -1 && endIdx !== -1) {
    if (endIdx < startIdx) {
      return {
        content: normalizedExisting,
        action: "conflict",
        conflictReason: `DevContext end marker appears before start marker for section "${sectionId}".`,
      };
    }

    const before = normalizedExisting.slice(0, startIdx);
    const after = normalizedExisting.slice(endIdx + endMarker.length);
    const merged = `${before}${block}${after}`;
    if (merged === normalizedExisting) {
      return { content: normalizedExisting, action: "unchanged" };
    }
    return { content: merged, action: "update" };
  }

  // No markers yet: preserve all user-authored text verbatim and append managed section cleanly.
  const { frontmatter, body } = splitFrontmatter(normalizedExisting);
  const trimmedBody = body.trimEnd();
  if (trimmedBody === "") {
    const fmToUse =
      frontmatter || (options?.frontmatter ? `${options.frontmatter.trimEnd()}\n` : "");
    const sep = fmToUse ? "\n" : "";
    return {
      content: `${fmToUse}${sep}${block}\n`,
      action: "update",
    };
  }

  const prefix = frontmatter ? `${frontmatter}${trimmedBody}` : trimmedBody;
  return {
    content: `${prefix}\n\n${block}\n`,
    action: "update",
  };
}

export function extractManagedSection(raw: string, sectionId: string): string | undefined {
  const normalized = raw.replace(/\r\n/g, "\n");
  const startMarker = makeStartMarker(sectionId);
  const endMarker = makeEndMarker(sectionId);
  const startIdx = normalized.indexOf(startMarker);
  const endIdx = normalized.indexOf(endMarker);
  if (startIdx === -1 || endIdx === -1 || endIdx < startIdx) {
    return undefined;
  }
  return normalized.slice(startIdx + startMarker.length, endIdx).trim();
}
