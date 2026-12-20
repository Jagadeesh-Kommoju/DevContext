export interface ScannedFile {
  relPath: string;
  sizeBytes: number;
  mtimeMs: number;
  extension: string;
  basename: string;
  /** Optional hash computed for tracked key manifest/config/instruction files. */
  sha256?: string;
  /** True when metadata matched previous scan cache entry. */
  reusedFromCache: boolean;
}

export interface SkipCounts {
  ignored: number;
  sensitive: number;
  symlink: number;
  symlinkLoop: number;
  symlinkEscape: number;
  binary: number;
  tooLarge: number;
  unreadable: number;
  limitReached: boolean;
}

export interface ScanWarning {
  path: string;
  reason: string;
  detail: string;
}

export interface ScanResult {
  repoRoot: string;
  scannedAt: string;
  durationMs: number;
  incremental: boolean;
  files: ScannedFile[];
  directories: string[];
  fileSet: Set<string>;
  dirSet: Set<string>;
  extensionCounts: Record<string, number>;
  skipped: SkipCounts;
  warnings: ScanWarning[];
  cacheHits: number;
  cacheMisses: number;
  fingerprint: string;
}

export interface ScanOptions {
  maxFileBytes?: number;
  maxFiles?: number;
  concurrency?: number;
  extraIgnore?: string[];
  incremental?: boolean;
  cacheRelPath?: string;
  saveCache?: boolean;
  signal?: AbortSignal;
}
