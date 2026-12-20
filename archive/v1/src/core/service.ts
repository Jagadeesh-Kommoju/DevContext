import * as path from "node:path";
import { createBuiltinAdapters, resolveAdapters } from "../adapters/index.js";
import type { AssistantAdapter } from "../adapters/index.js";
import {
  DEFAULT_CACHE_REL_PATH,
  DEFAULT_CONFIG_REL_PATH,
  DEFAULT_CONTEXT_REL_PATH,
  createDefaultConfig,
  loadConfig,
  saveConfig,
} from "../config/index.js";
import type { AdapterId, DevContextConfig, LoadedConfig } from "../config/index.js";
import { buildProjectContext, loadContext, saveContext } from "../context/index.js";
import type { ProjectContext } from "../context/index.js";
import { createBuiltinDetectors, runDetectors } from "../detectors/index.js";
import type { DetectionOutput, DetectorPlugin } from "../detectors/index.js";
import { listDecisions, loadMemoryNotes } from "../memory/index.js";
import type { AdrRecord } from "../memory/index.js";
import { evaluateRules, loadCustomRules } from "../rules/index.js";
import type { EvaluatedRulesResult } from "../rules/index.js";
import { scanRepository } from "../scanner/index.js";
import type { ScanResult } from "../scanner/index.js";
import { executeSync, listBackups, planSync, restoreBackup } from "../sync/index.js";
import type { BackupManifest, RestoreResult, SyncResult } from "../sync/index.js";
import { detectDrift, runVerification } from "../verification/index.js";
import type { DriftFinding, VerificationReport } from "../verification/index.js";

export const APP_VERSION = "0.1.0";

export interface DevContextDeps {
  detectors?: DetectorPlugin[];
  adapters?: AssistantAdapter[];
}

export interface SnapshotBundle {
  repoRoot: string;
  loadedConfig: LoadedConfig;
  scan: ScanResult;
  detection: DetectionOutput;
  decisions: AdrRecord[];
  evaluatedRules: EvaluatedRulesResult;
  ruleWarnings: string[];
  context: ProjectContext;
  storedContext?: ProjectContext;
  activeAdapters: AssistantAdapter[];
}

export interface DoctorCheck {
  id: string;
  name: string;
  status: "PASS" | "WARNING" | "FAIL";
  detail: string;
  suggestion?: string;
}

export class DevContextService {
  private readonly detectors: DetectorPlugin[];
  private readonly adapters: AssistantAdapter[];

  constructor(deps: DevContextDeps = {}) {
    this.detectors = deps.detectors ?? createBuiltinDetectors();
    this.adapters = deps.adapters ?? createBuiltinAdapters();
  }

  getAllAdapters(): AssistantAdapter[] {
    return this.adapters.slice();
  }

  async analyze(
    repoRootInput: string,
    options?: {
      configPath?: string;
      incremental?: boolean;
      saveCache?: boolean;
      signal?: AbortSignal;
    },
  ): Promise<SnapshotBundle> {
    const repoRoot = path.resolve(repoRootInput);
    const configPath = options?.configPath ?? DEFAULT_CONFIG_REL_PATH;
    const loadedConfig = await loadConfig(repoRoot, configPath);
    const { config } = loadedConfig;

    const scan = await scanRepository(repoRoot, {
      maxFileBytes: config.scanner.maxFileBytes,
      maxFiles: config.scanner.maxFiles,
      concurrency: config.scanner.concurrency,
      extraIgnore: config.scanner.extraIgnore,
      incremental: options?.incremental ?? true,
      cacheRelPath: DEFAULT_CACHE_REL_PATH,
      saveCache: options?.saveCache ?? false,
      signal: options?.signal,
    });

    const detection = await runDetectors(repoRoot, scan, this.detectors);
    const decisions = await listDecisions(repoRoot, config.memory.decisionsDir);
    const customRulesResult = await loadCustomRules(repoRoot, config.rules.customRulesDir);
    const evaluatedRules = evaluateRules(
      detection.facts,
      config,
      customRulesResult.rules,
      customRulesResult.sources,
    );

    const conventionNotes = await loadMemoryNotes(
      repoRoot,
      config.memory.conventionsDir,
      "convention",
    );
    const knowledgeNotes = await loadMemoryNotes(repoRoot, config.memory.knowledgeDir, "knowledge");

    const context = buildProjectContext({
      repoRoot,
      generatorVersion: APP_VERSION,
      config,
      scan,
      detection,
      decisions,
      evaluatedRules,
      conventions: conventionNotes.flatMap((n) => n.lines),
      knowledgeNotes: knowledgeNotes.flatMap((n) => n.lines),
    });

    const storedContext = await loadContext(repoRoot, DEFAULT_CONTEXT_REL_PATH).catch(
      () => undefined,
    );

    const activeAdapters = resolveAdapters(config.adapters.enabled, this.adapters);

    return {
      repoRoot,
      loadedConfig,
      scan,
      detection,
      decisions,
      evaluatedRules,
      ruleWarnings: customRulesResult.warnings,
      context,
      storedContext,
      activeAdapters,
    };
  }

  async init(
    repoRootInput: string,
    options?: {
      configPath?: string;
      adapters?: AdapterId[];
      projectName?: string;
      dryRun?: boolean;
      apply?: boolean;
      signal?: AbortSignal;
    },
  ): Promise<{
    config: DevContextConfig;
    snapshot: SnapshotBundle;
    syncResult: SyncResult;
    wroteConfig: boolean;
    wroteContext: boolean;
  }> {
    const repoRoot = path.resolve(repoRootInput);
    const configPath = options?.configPath ?? DEFAULT_CONFIG_REL_PATH;
    const loaded = await loadConfig(repoRoot, configPath);

    const config = loaded.exists
      ? {
          ...loaded.config,
          project: {
            ...loaded.config.project,
            name: options?.projectName ?? loaded.config.project.name,
          },
          adapters: {
            ...loaded.config.adapters,
            enabled: options?.adapters ?? loaded.config.adapters.enabled,
          },
        }
      : createDefaultConfig({
          projectName: options?.projectName,
          adapters: options?.adapters,
        });

    const dryRun = options?.dryRun ?? false;
    const shouldApply = options?.apply ?? true;

    let wroteConfig = false;
    if (!dryRun && !loaded.exists) {
      await saveConfig(repoRoot, config, configPath);
      wroteConfig = true;
    }

    const scan = await scanRepository(repoRoot, {
      maxFileBytes: config.scanner.maxFileBytes,
      maxFiles: config.scanner.maxFiles,
      concurrency: config.scanner.concurrency,
      extraIgnore: config.scanner.extraIgnore,
      incremental: false,
      saveCache: !dryRun,
      signal: options?.signal,
    });
    const detection = await runDetectors(repoRoot, scan, this.detectors);
    const decisions = await listDecisions(repoRoot, config.memory.decisionsDir);
    const customRulesResult = await loadCustomRules(repoRoot, config.rules.customRulesDir);
    const evaluatedRules = evaluateRules(
      detection.facts,
      config,
      customRulesResult.rules,
      customRulesResult.sources,
    );
    const conventionNotes = await loadMemoryNotes(
      repoRoot,
      config.memory.conventionsDir,
      "convention",
    );
    const knowledgeNotes = await loadMemoryNotes(repoRoot, config.memory.knowledgeDir, "knowledge");

    const context = buildProjectContext({
      repoRoot,
      generatorVersion: APP_VERSION,
      config,
      scan,
      detection,
      decisions,
      evaluatedRules,
      conventions: conventionNotes.flatMap((n) => n.lines),
      knowledgeNotes: knowledgeNotes.flatMap((n) => n.lines),
    });

    const activeAdapters = resolveAdapters(config.adapters.enabled, this.adapters);

    const syncResult = await executeSync(
      repoRoot,
      context,
      activeAdapters,
      config.adapters.enabled,
      {
        dryRun: dryRun || !shouldApply,
        policy: config.adapters.managedFilePolicy,
        backupDir: config.sync.backupDir,
        maxBackups: config.sync.maxBackups,
      },
    );

    let finalContext = context;
    let finalScan = scan;
    let wroteContext = false;
    if (!dryRun && shouldApply) {
      if (syncResult.changedCount > 0 && syncResult.conflictCount === 0) {
        // Re-scan once after writing managed adapter files so context.json matches post-init state.
        finalScan = await scanRepository(repoRoot, {
          maxFileBytes: config.scanner.maxFileBytes,
          maxFiles: config.scanner.maxFiles,
          concurrency: config.scanner.concurrency,
          extraIgnore: config.scanner.extraIgnore,
          incremental: true,
          saveCache: true,
          signal: options?.signal,
        });
        finalContext = {
          ...context,
          repoFingerprint: finalScan.fingerprint,
          generatedAt: finalScan.scannedAt,
        };
      }
      await saveContext(repoRoot, finalContext, DEFAULT_CONTEXT_REL_PATH);
      wroteContext = true;
    }

    return {
      config,
      snapshot: {
        repoRoot,
        loadedConfig: { config, configPath, exists: loaded.exists || wroteConfig, warnings: [] },
        scan: finalScan,
        detection,
        decisions,
        evaluatedRules,
        ruleWarnings: customRulesResult.warnings,
        context: finalContext,
        storedContext: wroteContext ? finalContext : undefined,
        activeAdapters,
      },
      syncResult,
      wroteConfig,
      wroteContext,
    };
  }

  async sync(
    repoRootInput: string,
    options?: {
      configPath?: string;
      dryRun?: boolean;
      incremental?: boolean;
      signal?: AbortSignal;
    },
  ): Promise<{ snapshot: SnapshotBundle; syncResult: SyncResult; wroteContext: boolean }> {
    const dryRun = options?.dryRun ?? false;
    const snapshot = await this.analyze(repoRootInput, {
      configPath: options?.configPath,
      incremental: options?.incremental ?? true,
      saveCache: !dryRun,
      signal: options?.signal,
    });

    const syncResult = await executeSync(
      snapshot.repoRoot,
      snapshot.context,
      snapshot.activeAdapters,
      snapshot.loadedConfig.config.adapters.enabled,
      {
        dryRun,
        policy: snapshot.loadedConfig.config.adapters.managedFilePolicy,
        backupDir: snapshot.loadedConfig.config.sync.backupDir,
        maxBackups: snapshot.loadedConfig.config.sync.maxBackups,
      },
    );

    let wroteContext = false;
    if (!dryRun && syncResult.conflictCount === 0) {
      let contextToSave = snapshot.context;
      if (syncResult.changedCount > 0) {
        const postScan = await scanRepository(snapshot.repoRoot, {
          maxFileBytes: snapshot.loadedConfig.config.scanner.maxFileBytes,
          maxFiles: snapshot.loadedConfig.config.scanner.maxFiles,
          concurrency: snapshot.loadedConfig.config.scanner.concurrency,
          extraIgnore: snapshot.loadedConfig.config.scanner.extraIgnore,
          incremental: true,
          cacheRelPath: DEFAULT_CACHE_REL_PATH,
          saveCache: true,
          signal: options?.signal,
        });
        contextToSave = {
          ...snapshot.context,
          repoFingerprint: postScan.fingerprint,
          generatedAt: postScan.scannedAt,
        };
      }
      await saveContext(snapshot.repoRoot, contextToSave, DEFAULT_CONTEXT_REL_PATH);
      wroteContext = true;
    }

    return { snapshot, syncResult, wroteContext };
  }

  async diff(repoRootInput: string, options?: { configPath?: string; signal?: AbortSignal }) {
    const snapshot = await this.analyze(repoRootInput, {
      configPath: options?.configPath,
      incremental: true,
      saveCache: false,
      signal: options?.signal,
    });
    const planned = await planSync(
      snapshot.repoRoot,
      snapshot.context,
      snapshot.activeAdapters,
      snapshot.loadedConfig.config.adapters.enabled,
      snapshot.loadedConfig.config.adapters.managedFilePolicy,
    );
    return { snapshot, planned };
  }

  async check(
    repoRootInput: string,
    options?: { configPath?: string; signal?: AbortSignal },
  ): Promise<{ snapshot: SnapshotBundle; findings: DriftFinding[] }> {
    const snapshot = await this.analyze(repoRootInput, {
      configPath: options?.configPath,
      incremental: true,
      saveCache: false,
      signal: options?.signal,
    });
    const findings = await detectDrift({
      repoRoot: snapshot.repoRoot,
      scan: snapshot.scan,
      detection: snapshot.detection,
      storedContext: snapshot.storedContext,
      freshContext: snapshot.context,
      decisions: snapshot.decisions,
      adapters: snapshot.activeAdapters,
      enabledAdapterIds: snapshot.loadedConfig.config.adapters.enabled,
    });
    return { snapshot, findings };
  }

  async verify(
    repoRootInput: string,
    options?: {
      configPath?: string;
      executeCommands?: boolean;
      signal?: AbortSignal;
      onBeforeExecute?: (cmd: string) => void;
    },
  ): Promise<{
    snapshot: SnapshotBundle;
    findings: DriftFinding[];
    report: VerificationReport;
  }> {
    const { snapshot, findings } = await this.check(repoRootInput, {
      configPath: options?.configPath,
      signal: options?.signal,
    });
    const report = await runVerification({
      repoRoot: snapshot.repoRoot,
      scan: snapshot.scan,
      detection: snapshot.detection,
      storedContext: snapshot.storedContext,
      driftFindings: findings,
      adapters: snapshot.activeAdapters,
      enabledAdapterIds: snapshot.loadedConfig.config.adapters.enabled,
      executeCommands: options?.executeCommands ?? false,
      commandTimeoutMs: snapshot.loadedConfig.config.verification.commandTimeoutMs,
      maxOutputBytes: snapshot.loadedConfig.config.verification.maxOutputBytes,
      signal: options?.signal,
      onBeforeExecute: options?.onBeforeExecute,
    });
    return { snapshot, findings, report };
  }

  async doctor(
    repoRootInput: string,
    options?: { configPath?: string },
  ): Promise<{ checks: DoctorCheck[]; backups: BackupManifest[] }> {
    const repoRoot = path.resolve(repoRootInput);
    const checks: DoctorCheck[] = [];

    const nodeMajor = Number.parseInt(process.versions.node.split(".")[0] ?? "0", 10);
    checks.push({
      id: "node-version",
      name: "Node.js runtime",
      status: nodeMajor >= 22 ? "PASS" : "FAIL",
      detail: `Node.js ${process.versions.node} (requires >=22.12.0)`,
      suggestion:
        nodeMajor >= 22 ? undefined : "Upgrade to a supported Node.js LTS release (22, 24, or 26).",
    });

    const configPath = options?.configPath ?? DEFAULT_CONFIG_REL_PATH;
    try {
      const loaded = await loadConfig(repoRoot, configPath);
      checks.push({
        id: "config",
        name: "Configuration file",
        status: loaded.exists ? "PASS" : "WARNING",
        detail: loaded.exists
          ? `Valid config at ${configPath}`
          : `No config found at ${configPath} (defaults active).`,
        suggestion: loaded.exists
          ? undefined
          : "Run `devcontext init` to initialize this repository.",
      });
      const backups = await listBackups(repoRoot, loaded.config.sync.backupDir);
      checks.push({
        id: "backups",
        name: "Backup store",
        status: "PASS",
        detail: `${backups.length} backup(s) available in ${loaded.config.sync.backupDir}`,
      });

      const stored = await loadContext(repoRoot, DEFAULT_CONTEXT_REL_PATH);
      checks.push({
        id: "context",
        name: "Context snapshot",
        status: stored ? "PASS" : "WARNING",
        detail: stored
          ? `Schema v${stored.schemaVersion}, generated ${stored.generatedAt}`
          : "No .devcontext/context.json snapshot generated yet.",
        suggestion: stored ? undefined : "Run `devcontext generate` or `devcontext sync`.",
      });

      const activeAdapters = resolveAdapters(loaded.config.adapters.enabled, this.adapters);
      let adapterErrors = 0;
      let adapterWarns = 0;
      for (const adapter of activeAdapters) {
        const issues = await adapter.validate(repoRoot);
        adapterErrors += issues.filter((i) => i.severity === "error").length;
        adapterWarns += issues.filter((i) => i.severity === "warning").length;
      }
      checks.push({
        id: "adapters",
        name: "Adapter validation",
        status: adapterErrors > 0 ? "FAIL" : adapterWarns > 0 ? "WARNING" : "PASS",
        detail: `${activeAdapters.length} enabled adapter(s), ${adapterErrors} error(s), ${adapterWarns} warning(s)`,
        suggestion:
          adapterErrors > 0 || adapterWarns > 0
            ? "Run `devcontext check` for detailed adapter findings."
            : undefined,
      });

      return { checks, backups };
    } catch (error) {
      checks.push({
        id: "config",
        name: "Configuration file",
        status: "FAIL",
        detail: error instanceof Error ? error.message : String(error),
        suggestion: "Fix the reported config issue or restore from backup.",
      });
      return { checks, backups: [] };
    }
  }

  async restore(
    repoRootInput: string,
    backupId?: string,
    options?: { configPath?: string; force?: boolean },
  ): Promise<RestoreResult> {
    const repoRoot = path.resolve(repoRootInput);
    const loaded = await loadConfig(repoRoot, options?.configPath ?? DEFAULT_CONFIG_REL_PATH);
    return restoreBackup(repoRoot, backupId, {
      backupDir: loaded.config.sync.backupDir,
      force: options?.force,
    });
  }

  async listAvailableBackups(
    repoRootInput: string,
    configPath = DEFAULT_CONFIG_REL_PATH,
  ): Promise<BackupManifest[]> {
    const repoRoot = path.resolve(repoRootInput);
    const loaded = await loadConfig(repoRoot, configPath);
    return listBackups(repoRoot, loaded.config.sync.backupDir);
  }
}
