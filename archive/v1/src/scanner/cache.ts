import { z } from "zod";
import { safeReadJsonFile, safeWriteFileAtomic, stableStringify } from "../utils/index.js";

export const SCAN_CACHE_VERSION = 1;

const CacheEntrySchema = z.object({
  sizeBytes: z.number().int().nonnegative(),
  mtimeMs: z.number().nonnegative(),
  sha256: z.string().optional(),
  extension: z.string(),
});

const ScanCacheSchema = z.object({
  version: z.literal(SCAN_CACHE_VERSION),
  createdAt: z.string(),
  entries: z.record(z.string(), CacheEntrySchema),
  directories: z.array(z.string()),
});

export type ScanCacheEntry = z.infer<typeof CacheEntrySchema>;
export type ScanCache = z.infer<typeof ScanCacheSchema>;

export async function loadScanCache(
  repoRoot: string,
  cacheRelPath: string,
): Promise<ScanCache | undefined> {
  const read = await safeReadJsonFile(repoRoot, cacheRelPath, 10 * 1024 * 1024);
  if (!read.ok) {
    return undefined;
  }
  const parsed = ScanCacheSchema.safeParse(read.data);
  if (!parsed.success) {
    return undefined;
  }
  return parsed.data;
}

export async function saveScanCache(
  repoRoot: string,
  cacheRelPath: string,
  cache: ScanCache,
): Promise<void> {
  await safeWriteFileAtomic(repoRoot, cacheRelPath, stableStringify(cache, 0));
}
