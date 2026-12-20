export { DEFAULT_EXCLUDED_DIRS, loadIgnoreMatcher } from "./ignore.js";
export type { IgnoreMatcher } from "./ignore.js";
export { SCAN_CACHE_VERSION, loadScanCache, saveScanCache } from "./cache.js";
export type { ScanCache, ScanCacheEntry } from "./cache.js";
export { scanRepository } from "./scanner.js";
export type { ScanOptions, ScanResult, ScanWarning, ScannedFile, SkipCounts } from "./types.js";
