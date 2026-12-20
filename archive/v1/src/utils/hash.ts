import { createHash } from "node:crypto";

export function sha256(input: string | Buffer): string {
  return createHash("sha256").update(input).digest("hex");
}

function normalizeForJson(value: unknown): unknown {
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => normalizeForJson(item));
  }
  const sorted: Record<string, unknown> = {};
  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record).sort()) {
    const entry = record[key];
    if (entry !== undefined) {
      sorted[key] = normalizeForJson(entry);
    }
  }
  return sorted;
}

export function stableStringify(value: unknown, space = 2): string {
  return `${JSON.stringify(normalizeForJson(value), null, space)}\n`;
}

export function shortHash(input: string | Buffer, length = 12): string {
  return sha256(input).slice(0, length);
}
