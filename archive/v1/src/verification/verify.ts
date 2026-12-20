import type { AssistantAdapter } from "../adapters/index.js";
import type { AdapterId } from "../config/index.js";
import type { ProjectContext } from "../context/index.js";
import type { DetectionOutput } from "../detectors/index.js";
import type { ScanResult } from "../scanner/index.js";
import { detectSecrets, runSafeCommand, safeReadTextFile } from "../utils/index.js";
import type { DriftFinding } from "./drift.js";

export type CheckStatus = "PASS" | "FAIL" | "WARNING" | "SKIPPED" | "UNKNOWN" | "NOT_APPLICABLE";

export interface VerificationCheckResult {
  id: string;
  name: string;
  category:
    | "configuration"
    | "freshness"
    | "instructions"
    | "security"
    | "dependencies"
    | "documentation"
    | "typecheck"
    | "lint"
    | "tests"
    | "build";
  status: CheckStatus;
  summary: string;
  evidence: string;
  limitation?: string;
  command?: string;
  durationMs?: number;
}

export interface VerificationReport {
  generatedAt: string;
  executedRepositoryCommands: boolean;
  checks: VerificationCheckResult[];
  counts: Record<CheckStatus, number>;
  hasFailures: boolean;
}

export interface VerifyOptions {
  repoRoot: string;
  scan: ScanResult;
  detection: DetectionOutput;
  storedContext?: ProjectContext;
  driftFindings: readonly DriftFinding[];
  adapters: readonly AssistantAdapter[];
  enabledAdapterIds: readonly AdapterId[];
  executeCommands?: boolean;
  commandTimeoutMs?: number;
  maxOutputBytes?: number;
  signal?: AbortSignal;
  onBeforeExecute?: (commandDisplay: string) => void;
}

function makeCounts(checks: readonly VerificationCheckResult[]): Record<CheckStatus, number> {
  const counts: Record<CheckStatus, number> = {
    PASS: 0,
    FAIL: 0,
    WARNING: 0,
    SKIPPED: 0,
    UNKNOWN: 0,
    NOT_APPLICABLE: 0,
  };
  for (const c of checks) {
    counts[c.status] += 1;
  }
  return counts;
}

function resolvePmExecutable(pm: "npm" | "pnpm" | "yarn" | "bun" | undefined): {
  command: string;
  useShell: boolean;
} {
  const tool = pm ?? "npm";
  const isWin = process.platform === "win32";
  return {
    command: tool,
    useShell: isWin,
  };
}

function buildPmArgs(
  pm: "npm" | "pnpm" | "yarn" | "bun" | undefined,
  scriptName: string,
): string[] {
  const tool = pm ?? "npm";
  if (scriptName === "test" && tool !== "yarn") {
    return ["test"];
  }
  if (tool === "yarn") {
    return [scriptName];
  }
  return ["run", scriptName];
}

export async function runVerification(options: VerifyOptions): Promise<VerificationReport> {
  const {
    repoRoot,
    scan,
    detection,
    storedContext,
    driftFindings,
    adapters,
    executeCommands = false,
  } = options;
  const checks: VerificationCheckResult[] = [];
  const manifest =
    detection.manifest && !detection.manifest.parseError ? detection.manifest : undefined;

  // 1. Configuration / manifest validity
  if (detection.manifest?.parseError) {
    checks.push({
      id: "cfg-manifest",
      name: "Manifest validation (package.json)",
      category: "configuration",
      status: "FAIL",
      summary: "package.json failed to parse.",
      evidence: detection.manifest.parseError,
    });
  } else if (manifest) {
    checks.push({
      id: "cfg-manifest",
      name: "Manifest validation (package.json)",
      category: "configuration",
      status: "PASS",
      summary: "package.json parsed cleanly.",
      evidence: `Found ${Object.keys(manifest.scripts).length} script(s) and ${Object.keys(manifest.dependencies).length + Object.keys(manifest.devDependencies).length} dependency entries.`,
    });
  } else {
    checks.push({
      id: "cfg-manifest",
      name: "Manifest validation (package.json)",
      category: "configuration",
      status: "NOT_APPLICABLE",
      summary: "No package.json present at repository root.",
      evidence: "Non-Node.js or empty repository.",
    });
  }

  // 2. Context freshness
  if (!storedContext) {
    checks.push({
      id: "ctx-freshness",
      name: "Context freshness",
      category: "freshness",
      status: "UNKNOWN",
      summary: "No .devcontext/context.json snapshot exists yet.",
      evidence: "Run `devcontext init` or `devcontext generate` to establish a baseline snapshot.",
    });
  } else if (storedContext.repoFingerprint === scan.fingerprint) {
    checks.push({
      id: "ctx-freshness",
      name: "Context freshness",
      category: "freshness",
      status: "PASS",
      summary: "Stored context fingerprint matches current repository state.",
      evidence: `fingerprint=${scan.fingerprint.slice(0, 12)}`,
    });
  } else {
    checks.push({
      id: "ctx-freshness",
      name: "Context freshness",
      category: "freshness",
      status: "WARNING",
      summary: "Stored context snapshot is outdated.",
      evidence: `stored=${storedContext.repoFingerprint.slice(0, 12)}, current=${scan.fingerprint.slice(0, 12)}`,
    });
  }

  // 3. Instruction consistency & adapter validation
  const adapterIssues = [];
  for (const adapter of adapters) {
    adapterIssues.push(...(await adapter.validate(repoRoot)));
  }
  const errorIssues = adapterIssues.filter((i) => i.severity === "error");
  const warnIssues = adapterIssues.filter((i) => i.severity === "warning");
  const driftErrors = driftFindings.filter(
    (f) => f.severity === "error" && f.code !== "DRIFT-SECRET-EXPOSED",
  );
  const driftWarnings = driftFindings.filter((f) => f.severity === "warning");

  if (errorIssues.length > 0 || driftErrors.length > 0) {
    checks.push({
      id: "inst-consistency",
      name: "Instruction consistency & drift",
      category: "instructions",
      status: "FAIL",
      summary: `${errorIssues.length + driftErrors.length} error(s) and ${warnIssues.length + driftWarnings.length} warning(s) found.`,
      evidence: [
        ...errorIssues.map((i) => `${i.file}: ${i.message}`),
        ...driftErrors.map((d) => `${d.file}: ${d.observed}`),
      ]
        .slice(0, 5)
        .join(" | "),
    });
  } else if (warnIssues.length > 0 || driftWarnings.length > 0) {
    checks.push({
      id: "inst-consistency",
      name: "Instruction consistency & drift",
      category: "instructions",
      status: "WARNING",
      summary: `${warnIssues.length + driftWarnings.length} warning(s) found across instructions/drift checks.`,
      evidence: [
        ...warnIssues.map((i) => `${i.file}: ${i.message}`),
        ...driftWarnings.map((d) => `${d.file}: ${d.observed}`),
      ]
        .slice(0, 5)
        .join(" | "),
    });
  } else {
    checks.push({
      id: "inst-consistency",
      name: "Instruction consistency & drift",
      category: "instructions",
      status: "PASS",
      summary: "No instruction conflicts or drift errors/warnings detected.",
      evidence: `Checked ${adapters.length} adapter(s) and ${detection.existingInstructionFiles.length} existing instruction file(s).`,
      limitation: "Checks deterministic rules only; does not validate arbitrary prose semantics.",
    });
  }

  // 4. Secret scan across instruction files and context.json
  const secretTargets = [...detection.existingInstructionFiles];
  if (scan.fileSet.has(".devcontext/context.json")) {
    secretTargets.push(".devcontext/context.json");
  }
  const secretFilesFlagged: string[] = [];
  for (const rel of secretTargets) {
    const read = await safeReadTextFile(repoRoot, rel, { maxBytes: 1_048_576 });
    if (read.ok && detectSecrets(read.content).length > 0) {
      secretFilesFlagged.push(rel);
    }
  }
  if (secretFilesFlagged.length > 0) {
    checks.push({
      id: "sec-instructions",
      name: "Secret screening (instructions & context)",
      category: "security",
      status: "FAIL",
      summary: `Potential secret pattern(s) detected in ${secretFilesFlagged.length} file(s).`,
      evidence: `Flagged files (values redacted): ${secretFilesFlagged.join(", ")}`,
    });
  } else {
    checks.push({
      id: "sec-instructions",
      name: "Secret screening (instructions & context)",
      category: "security",
      status: "PASS",
      summary: "No secret patterns detected in instruction files or context snapshot.",
      evidence: `Scanned ${secretTargets.length} file(s) using deterministic secret regex rules.`,
      limitation: "Pattern matching cannot guarantee detection of every custom credential format.",
    });
  }

  // 5. Dependency / lockfile consistency
  const pmConflict = detection.conflicts.find(
    (c) => c.id === "conflict:package-manager-mismatch" || c.id === "conflict:multiple-lockfiles",
  );
  if (pmConflict) {
    checks.push({
      id: "dep-consistency",
      name: "Package manager & lockfile consistency",
      category: "dependencies",
      status: pmConflict.severity === "error" ? "FAIL" : "WARNING",
      summary: pmConflict.title,
      evidence: pmConflict.description,
    });
  } else if (detection.detectedPackageManager) {
    checks.push({
      id: "dep-consistency",
      name: "Package manager & lockfile consistency",
      category: "dependencies",
      status: "PASS",
      summary: `Consistent package manager detected: ${detection.detectedPackageManager}.`,
      evidence: `No competing lockfiles or packageManager mismatches found.`,
    });
  } else {
    checks.push({
      id: "dep-consistency",
      name: "Package manager & lockfile consistency",
      category: "dependencies",
      status: manifest ? "UNKNOWN" : "NOT_APPLICABLE",
      summary: manifest
        ? "No lockfile or packageManager field found."
        : "Not applicable without a Node.js manifest.",
      evidence: manifest ? "Cannot verify lockfile consistency." : "No package.json.",
    });
  }

  // 6. Documentation references (README.md)
  const docMissingRefs = driftFindings.filter(
    (f) =>
      f.file === "README.md" &&
      (f.code === "DRIFT-MISSING-SCRIPT" || f.code === "DRIFT-MISSING-PATH"),
  );
  if (!scan.fileSet.has("README.md")) {
    checks.push({
      id: "doc-refs",
      name: "Documentation references (README.md)",
      category: "documentation",
      status: "WARNING",
      summary: "No README.md found at repository root.",
      evidence: "Missing README.md reduces human and AI onboarding clarity.",
    });
  } else if (docMissingRefs.length > 0) {
    checks.push({
      id: "doc-refs",
      name: "Documentation references (README.md)",
      category: "documentation",
      status: "WARNING",
      summary: `README.md contains ${docMissingRefs.length} stale script or path reference(s).`,
      evidence: docMissingRefs
        .slice(0, 3)
        .map((d) => `${d.file}:${d.line ?? "?"} ${d.observed}`)
        .join(" | "),
    });
  } else {
    checks.push({
      id: "doc-refs",
      name: "Documentation references (README.md)",
      category: "documentation",
      status: "PASS",
      summary: "README.md exists and checked script/path references match repository state.",
      evidence: "Verified scripts and backticked repo paths in README.md.",
      limitation: "Does not verify external URLs or arbitrary prose accuracy.",
    });
  }

  // 7. Repository-defined checks: typecheck, lint, test, build (STRICT opt-in!)
  const scriptChecks: {
    id: string;
    name: string;
    category: VerificationCheckResult["category"];
    candidates: string[];
  }[] = [
    {
      id: "cmd-typecheck",
      name: "Type checking",
      category: "typecheck",
      candidates: ["typecheck", "type-check", "check-types"],
    },
    { id: "cmd-lint", name: "Linting", category: "lint", candidates: ["lint"] },
    { id: "cmd-tests", name: "Automated tests", category: "tests", candidates: ["test"] },
    {
      id: "cmd-build",
      name: "Build validation",
      category: "build",
      candidates: ["build", "compile"],
    },
  ];

  const pmExec = resolvePmExecutable(detection.detectedPackageManager);
  for (const spec of scriptChecks) {
    const matchedScript = manifest ? spec.candidates.find((c) => c in manifest.scripts) : undefined;

    if (!matchedScript) {
      checks.push({
        id: spec.id,
        name: spec.name,
        category: spec.category,
        status: "NOT_APPLICABLE",
        summary: `No matching script (${spec.candidates.join("/")}) in package.json.`,
        evidence: manifest
          ? "Script absent from package.json#scripts."
          : "No package.json present.",
      });
      continue;
    }

    const args = buildPmArgs(detection.detectedPackageManager, matchedScript);
    const cmdDisplay = `${pmExec.command} ${args.join(" ")}`;

    if (!executeCommands) {
      checks.push({
        id: spec.id,
        name: spec.name,
        category: spec.category,
        status: "SKIPPED",
        summary: `Skipped "${cmdDisplay}" — repository command execution requires explicit opt-in (--execute).`,
        evidence: `Defined at package.json#scripts.${matchedScript}`,
        command: cmdDisplay,
        limitation:
          "Not executed. Re-run with `devcontext verify --execute` after reviewing package.json scripts.",
      });
      continue;
    }

    options.onBeforeExecute?.(cmdDisplay);
    const result = await runSafeCommand({
      command: pmExec.command,
      args,
      cwd: repoRoot,
      repoRoot,
      timeoutMs: options.commandTimeoutMs,
      maxOutputBytes: options.maxOutputBytes,
      useShell: pmExec.useShell,
      signal: options.signal,
    });

    if (result.cancelled) {
      checks.push({
        id: spec.id,
        name: spec.name,
        category: spec.category,
        status: "SKIPPED",
        summary: `Command "${cmdDisplay}" was cancelled.`,
        evidence: "Cancelled via abort signal.",
        command: cmdDisplay,
        durationMs: result.durationMs,
      });
      continue;
    }

    if (result.timedOut) {
      checks.push({
        id: spec.id,
        name: spec.name,
        category: spec.category,
        status: "FAIL",
        summary: `Command "${cmdDisplay}" timed out after ${result.durationMs} ms.`,
        evidence: "Process terminated due to timeout.",
        command: cmdDisplay,
        durationMs: result.durationMs,
      });
      continue;
    }

    const snippetSource = (result.stderr || result.stdout).trim();
    const snippet = snippetSource ? snippetSource.slice(-400) : "(no output)";
    if (result.exitCode === 0) {
      checks.push({
        id: spec.id,
        name: spec.name,
        category: spec.category,
        status: "PASS",
        summary: `Command "${cmdDisplay}" succeeded (exit 0 in ${result.durationMs} ms).`,
        evidence: result.truncated ? `${snippet} [output truncated]` : snippet,
        command: cmdDisplay,
        durationMs: result.durationMs,
      });
    } else {
      checks.push({
        id: spec.id,
        name: spec.name,
        category: spec.category,
        status: "FAIL",
        summary: `Command "${cmdDisplay}" failed (exit ${result.exitCode ?? result.error ?? "unknown"}).`,
        evidence: result.error ? `${result.error}\n${snippet}` : snippet,
        command: cmdDisplay,
        durationMs: result.durationMs,
      });
    }
  }

  const counts = makeCounts(checks);
  return {
    generatedAt: new Date().toISOString(),
    executedRepositoryCommands: executeCommands,
    checks,
    counts,
    hasFailures: counts.FAIL > 0,
  };
}
