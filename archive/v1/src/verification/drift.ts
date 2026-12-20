import type { AssistantAdapter } from "../adapters/index.js";
import type { AdapterId } from "../config/index.js";
import type { ProjectContext } from "../context/index.js";
import type { DetectionOutput } from "../detectors/index.js";
import type { AdrRecord } from "../memory/index.js";
import type { ScanResult } from "../scanner/index.js";
import { detectSecrets, fileExists, safeReadTextFile } from "../utils/index.js";
import * as path from "node:path";

export type DriftSeverity = "error" | "warning" | "info";
export type DriftCertainty = "confirmed" | "possible";

export interface DriftFinding {
  id: string;
  code: string;
  severity: DriftSeverity;
  certainty: DriftCertainty;
  file: string;
  line?: number;
  expected: string;
  observed: string;
  evidence: string;
  explanation: string;
  suggestedCorrection: string;
  safeAutoFix: boolean;
}

const BUILTIN_PM_VERBS = new Set([
  "install",
  "i",
  "ci",
  "add",
  "remove",
  "rm",
  "uninstall",
  "update",
  "up",
  "upgrade",
  "outdated",
  "audit",
  "init",
  "create",
  "exec",
  "dlx",
  "pack",
  "publish",
  "login",
  "logout",
  "whoami",
  "version",
  "link",
  "unlink",
  "list",
  "ls",
  "view",
  "info",
  "cache",
  "config",
  "doctor",
  "explain",
  "run",
  "set",
  "get",
  "why",
  "dedupe",
  "prune",
  "store",
  "patch",
  "approve-builds",
  "enable",
]);

const NEGATION_PATTERN =
  /\b(not|no|never|don't|do not|avoid|without|removed|replaced|deprecated|instead of|migrated from|legacy|formerly)\b/i;

function hasProseNegation(line: string): boolean {
  // Strip inline code spans so script/file names like `deploy-legacy` or `no-emit`
  // are not misclassified as prose negations.
  const withoutCode = line.replace(/`[^`\r\n]*`/g, " ");
  return NEGATION_PATTERN.test(withoutCode);
}

const KNOWN_FRAMEWORKS: { token: string; pkgs: string[]; label: string }[] = [
  { token: "next.js", pkgs: ["next"], label: "Next.js" },
  { token: "react native", pkgs: ["react-native"], label: "React Native" },
  { token: "vitest", pkgs: ["vitest"], label: "Vitest" },
  { token: "jest", pkgs: ["jest"], label: "Jest" },
  { token: "cypress", pkgs: ["cypress"], label: "Cypress" },
  { token: "playwright", pkgs: ["@playwright/test", "playwright"], label: "Playwright" },
  { token: "prisma", pkgs: ["prisma", "@prisma/client"], label: "Prisma" },
  { token: "drizzle", pkgs: ["drizzle-orm"], label: "Drizzle ORM" },
  { token: "typeorm", pkgs: ["typeorm"], label: "TypeORM" },
  { token: "express", pkgs: ["express"], label: "Express" },
  { token: "fastify", pkgs: ["fastify"], label: "Fastify" },
  { token: "nestjs", pkgs: ["@nestjs/core"], label: "NestJS" },
];

const REPO_PATH_PREFIXES = [
  "src/",
  "app/",
  "apps/",
  "packages/",
  "lib/",
  "tests/",
  "test/",
  "docs/",
  "scripts/",
  "prisma/",
  ".github/",
  ".devcontext/",
  ".claude/",
  ".agents/",
  ".agent/",
  ".cursor/",
];

function extractReferencedScripts(line: string): { pm: string; script: string }[] {
  const results: { pm: string; script: string }[] = [];
  // Match `npm run foo`, `pnpm run foo`, `yarn run foo`, `bun run foo`, `npm test`, `pnpm test`, `yarn foo`
  const explicitRun = /\b(npm|pnpm|yarn|bun)\s+run\s+([A-Za-z0-9:_-]+)/g;
  let match: RegExpExecArray | null;
  while ((match = explicitRun.exec(line)) !== null) {
    const pm = match[1];
    const script = match[2];
    if (pm && script) {
      results.push({ pm, script });
    }
  }

  const testCmd = /\b(npm|pnpm|yarn|bun)\s+(test)\b/g;
  while ((match = testCmd.exec(line)) !== null) {
    const pm = match[1];
    const script = match[2];
    if (pm && script) {
      results.push({ pm, script });
    }
  }

  const directPm = /\b(pnpm|yarn)\s+([a-z][A-Za-z0-9:_-]*)\b/g;
  while ((match = directPm.exec(line)) !== null) {
    const pm = match[1];
    const verb = match[2];
    if (pm && verb && !BUILTIN_PM_VERBS.has(verb) && verb !== "test" && verb !== "run") {
      results.push({ pm, script: verb });
    }
  }

  return results;
}

function isCandidateRepoPath(raw: string): boolean {
  if (raw.length < 3 || raw.length > 160) {
    return false;
  }
  if (
    raw.includes("*") ||
    raw.includes("<") ||
    raw.includes(">") ||
    raw.includes("{") ||
    raw.includes("...") ||
    raw.includes("://") ||
    raw.includes(" ") ||
    raw.includes("#") ||
    raw.startsWith("@") ||
    raw.startsWith("/") ||
    raw.startsWith("~") ||
    raw.startsWith("./")
  ) {
    return false;
  }
  return REPO_PATH_PREFIXES.some((prefix) => raw.startsWith(prefix));
}

function stripTrailingPunctuation(p: string): string {
  return p.replace(/[.,;:)'"]+$/, "");
}

export interface DriftCheckInput {
  repoRoot: string;
  scan: ScanResult;
  detection: DetectionOutput;
  storedContext?: ProjectContext;
  freshContext: ProjectContext;
  decisions: readonly AdrRecord[];
  adapters: readonly AssistantAdapter[];
  enabledAdapterIds: readonly AdapterId[];
}

export async function detectDrift(input: DriftCheckInput): Promise<DriftFinding[]> {
  const findings: DriftFinding[] = [];
  const { repoRoot, scan, detection, storedContext, freshContext, decisions } = input;
  const manifest =
    detection.manifest && !detection.manifest.parseError ? detection.manifest : undefined;
  const availableScripts = new Set(Object.keys(manifest?.scripts ?? {}));
  const currentDeps = new Set([
    ...Object.keys(manifest?.dependencies ?? {}),
    ...Object.keys(manifest?.devDependencies ?? {}),
    ...Object.keys(manifest?.peerDependencies ?? {}),
  ]);

  let seq = 1;
  const nextId = (prefix: string): string => `${prefix}-${String(seq++).padStart(3, "0")}`;

  // 1. Stale context.json fingerprint
  if (storedContext && storedContext.repoFingerprint !== scan.fingerprint) {
    findings.push({
      id: nextId("DRIFT"),
      code: "DRIFT-STALE-CONTEXT",
      severity: "warning",
      certainty: "confirmed",
      file: ".devcontext/context.json",
      expected: `repoFingerprint ${scan.fingerprint.slice(0, 12)}`,
      observed: `repoFingerprint ${storedContext.repoFingerprint.slice(0, 12)}`,
      evidence: "Tracked repository files or manifests changed since context.json was generated.",
      explanation: "Stored project context no longer matches the current repository snapshot.",
      suggestedCorrection: "Run `devcontext sync` (or `devcontext generate`) to refresh context.",
      safeAutoFix: true,
    });
  }

  // 2. Package manager change or lockfile conflict
  if (
    storedContext?.project.packageManager &&
    detection.detectedPackageManager &&
    storedContext.project.packageManager !== detection.detectedPackageManager
  ) {
    findings.push({
      id: nextId("DRIFT"),
      code: "DRIFT-PACKAGE-MANAGER-CHANGED",
      severity: "error",
      certainty: "confirmed",
      file: ".devcontext/context.json",
      expected: detection.detectedPackageManager,
      observed: storedContext.project.packageManager,
      evidence: "Detected lockfile / packageManager field differs from stored context snapshot.",
      explanation: "The repository package manager changed after context generation.",
      suggestedCorrection: "Run `devcontext sync` to update commands in generated instructions.",
      safeAutoFix: true,
    });
  }

  for (const conflict of detection.conflicts) {
    findings.push({
      id: nextId("DRIFT"),
      code: `DRIFT-${conflict.id.toUpperCase().replace(/[^A-Z0-9]+/g, "-")}`,
      severity: conflict.severity,
      certainty: "confirmed",
      file: conflict.sources[0]?.source ?? "package.json",
      expected: "Consistent configuration across repository manifests",
      observed: conflict.description,
      evidence: conflict.sources.map((s) => `${s.source}: ${s.detail}`).join("; "),
      explanation: conflict.title,
      suggestedCorrection: "Resolve the conflicting files/settings and re-run `devcontext check`.",
      safeAutoFix: false,
    });
  }

  // 3. Removed dependencies referenced in stored snapshot
  if (storedContext?.manifestSnapshot && manifest) {
    const oldDeps = new Set([
      ...Object.keys(storedContext.manifestSnapshot.dependencies),
      ...Object.keys(storedContext.manifestSnapshot.devDependencies),
    ]);
    for (const oldDep of oldDeps) {
      if (!currentDeps.has(oldDep)) {
        findings.push({
          id: nextId("DRIFT"),
          code: "DRIFT-REMOVED-DEP",
          severity: "warning",
          certainty: "confirmed",
          file: "package.json",
          expected: `Dependency "${oldDep}" absent from generated context`,
          observed: `Snapshot in .devcontext/context.json still lists "${oldDep}"`,
          evidence: `Removed from package.json since previous context snapshot.`,
          explanation: `A previously tracked dependency ("${oldDep}") was removed.`,
          suggestedCorrection:
            "Run `devcontext sync` and remove outdated references in manual docs.",
          safeAutoFix: true,
        });
      }
    }
  }

  // 4. Inspect instruction files & README.md for stale scripts, missing paths, removed frameworks, secrets, contradictions
  const docTargets = Array.from(
    new Set([
      ...detection.existingInstructionFiles,
      ...(scan.fileSet.has("README.md") ? ["README.md"] : []),
    ]),
  ).sort();

  const filePmMentions = new Map<string, Set<string>>();
  const fileTestMentions = new Map<string, Set<string>>();

  for (const relPath of docTargets) {
    const read = await safeReadTextFile(repoRoot, relPath, { maxBytes: 512_000 });
    if (!read.ok) {
      continue;
    }

    // Secret check (never print secret values!)
    const secretHits = detectSecrets(read.content);
    for (const hit of secretHits) {
      findings.push({
        id: nextId("DRIFT"),
        code: "DRIFT-SECRET-EXPOSED",
        severity: "error",
        certainty: "confirmed",
        file: relPath,
        line: hit.line,
        expected: "Zero secrets or credentials inside instruction/doc files",
        observed: `Potential ${hit.kind} detected (value redacted)`,
        evidence: `${relPath}:${hit.line} matched rule "${hit.kind}".`,
        explanation:
          "AI instruction files are read into model contexts and typically committed to Git.",
        suggestedCorrection:
          "Remove the secret immediately, rotate the credential, and replace with a placeholder or env variable name.",
        safeAutoFix: false,
      });
    }

    const lines = read.content.split(/\r?\n/);
    const seenScriptsInFile = new Set<string>();
    const seenPathsInFile = new Set<string>();
    const seenFrameworksInFile = new Set<string>();
    const pms = new Set<string>();
    const testRunners = new Set<string>();
    let inManagedBlock = false;

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i] ?? "";
      const lineNo = i + 1;

      if (line.includes("<!-- devcontext:start ")) {
        inManagedBlock = true;
        continue;
      }
      if (line.includes("<!-- devcontext:end ")) {
        inManagedBlock = false;
        continue;
      }

      const refs = extractReferencedScripts(line);
      const negated = hasProseNegation(line);
      for (const ref of refs) {
        if (!negated && !inManagedBlock) {
          pms.add(ref.pm);
        }
        if (
          manifest &&
          !negated &&
          !availableScripts.has(ref.script) &&
          !seenScriptsInFile.has(ref.script)
        ) {
          seenScriptsInFile.add(ref.script);
          findings.push({
            id: nextId("DRIFT"),
            code: "DRIFT-MISSING-SCRIPT",
            severity: "error",
            certainty: "confirmed",
            file: relPath,
            line: lineNo,
            expected: `Script "${ref.script}" defined in package.json#scripts`,
            observed: `Instruction references "${ref.pm} ${ref.script === "test" ? "test" : `run ${ref.script}`}", which is missing from package.json`,
            evidence: `${relPath}:${lineNo} references script "${ref.script}".`,
            explanation: "AI assistants or developers following this command will fail.",
            suggestedCorrection: `Add script "${ref.script}" to package.json or update ${relPath} to use an existing script.`,
            safeAutoFix: false,
          });
        }
      }

      // Backticked repo paths
      const backtickRegex = /`([^`\r\n]+)`/g;
      let bt: RegExpExecArray | null;
      while ((bt = backtickRegex.exec(line)) !== null) {
        const token = stripTrailingPunctuation(bt[1]?.trim() ?? "");
        if (!isCandidateRepoPath(token) || seenPathsInFile.has(token)) {
          continue;
        }
        if (negated) {
          continue;
        }
        // Only check when path is not a known future directory DevContext hasn't created yet unless it's outside .devcontext/
        if (
          token === ".devcontext/decisions/" ||
          token === ".devcontext/knowledge/" ||
          token === ".devcontext/rules/" ||
          token === ".devcontext/context.json"
        ) {
          continue;
        }
        seenPathsInFile.add(token);
        const targetDiskPath = path.join(repoRoot, token.replace(/\/$/, ""));
        if (!(await fileExists(targetDiskPath))) {
          findings.push({
            id: nextId("DRIFT"),
            code: "DRIFT-MISSING-PATH",
            severity: "warning",
            certainty: "confirmed",
            file: relPath,
            line: lineNo,
            expected: `Referenced path "${token}" exists in repository`,
            observed: `Path "${token}" was not found on disk`,
            evidence: `${relPath}:${lineNo} cites \`${token}\`.`,
            explanation: "Stale file/directory references mislead AI assistants about repo layout.",
            suggestedCorrection: `Update or remove the reference to \`${token}\` in ${relPath}.`,
            safeAutoFix: false,
          });
        }
      }

      // Framework/tooling references missing from package.json (possible mismatch).
      // Skip DevContext's own managed section where rule remediations mention example tools.
      if (manifest && !negated && !inManagedBlock) {
        const lower = line.toLowerCase();
        for (const fw of KNOWN_FRAMEWORKS) {
          if (
            (fw.token === "vitest" || fw.token === "jest") &&
            new RegExp(`\\b${fw.token}\\b`).test(lower)
          ) {
            testRunners.add(fw.token);
          }
          if (
            !seenFrameworksInFile.has(fw.token) &&
            new RegExp(`\\b${fw.token.replace(".", "\\.")}\\b`).test(lower) &&
            !fw.pkgs.some((p) => currentDeps.has(p))
          ) {
            // Skip plain README prose mentioning comparisons unless clearly an instruction file.
            if (relPath === "README.md") {
              continue;
            }
            seenFrameworksInFile.add(fw.token);
            findings.push({
              id: nextId("DRIFT"),
              code: "DRIFT-POSSIBLE-REMOVED-TECH",
              severity: "warning",
              certainty: "possible",
              file: relPath,
              line: lineNo,
              expected: `${fw.label} present in package.json dependencies`,
              observed: `${relPath}:${lineNo} mentions ${fw.label}, but none of [${fw.pkgs.join(", ")}] are declared in package.json`,
              evidence: `Line matched "${fw.label}" without negation keywords.`,
              explanation:
                "The project may have replaced or removed this library, or the mention may be historical/advisory (e.g., workspace-nested dependency).",
              suggestedCorrection: `Verify whether ${fw.label} is still used (or in a sub-package); update ${relPath} if obsolete.`,
              safeAutoFix: false,
            });
          }
        }
      }
    }

    if (relPath !== "README.md") {
      if (pms.size > 0) {
        filePmMentions.set(relPath, pms);
      }
      if (testRunners.size > 0) {
        fileTestMentions.set(relPath, testRunners);
      }
    }
  }

  // 5. Cross-assistant instruction contradictions (package manager & test runner)
  const pmOwners = new Map<string, string[]>();
  for (const [file, pms] of filePmMentions.entries()) {
    for (const pm of pms) {
      const list = pmOwners.get(pm) ?? [];
      list.push(file);
      pmOwners.set(pm, list);
    }
  }
  if (pmOwners.size > 1) {
    const summary = Array.from(pmOwners.entries())
      .map(([pm, files]) => `${pm} (${files.join(", ")})`)
      .join(" vs ");
    findings.push({
      id: nextId("DRIFT"),
      code: "DRIFT-CROSS-FILE-PM",
      severity: "warning",
      certainty: "possible",
      file: Array.from(filePmMentions.keys())[0] ?? "AGENTS.md",
      expected: "Consistent package manager commands across all instruction files",
      observed: summary,
      evidence: `Instruction files invoke conflicting package managers: ${summary}.`,
      explanation: "Different assistants may execute incompatible install/run commands.",
      suggestedCorrection:
        "Standardize instruction files on the repository's primary package manager.",
      safeAutoFix: false,
    });
  }

  const testOwners = new Map<string, string[]>();
  for (const [file, runners] of fileTestMentions.entries()) {
    for (const r of runners) {
      const list = testOwners.get(r) ?? [];
      list.push(file);
      testOwners.set(r, list);
    }
  }
  if (testOwners.size > 1) {
    const summary = Array.from(testOwners.entries())
      .map(([r, files]) => `${r} (${files.join(", ")})`)
      .join(" vs ");
    findings.push({
      id: nextId("DRIFT"),
      code: "DRIFT-CROSS-FILE-TEST-RUNNER",
      severity: "warning",
      certainty: "possible",
      file: Array.from(fileTestMentions.keys())[0] ?? "AGENTS.md",
      expected: "Consistent test runner guidance across instruction files",
      observed: summary,
      evidence: `Instruction files mention different test runners: ${summary}.`,
      explanation:
        "Conflicting test-runner instructions lead assistants to write wrong assertions or flags.",
      suggestedCorrection: "Align all instruction files with the active test framework.",
      safeAutoFix: false,
    });
  }

  // 6. ADR conflicts against current repo files/config
  for (const adr of decisions) {
    if (adr.status !== "accepted") {
      continue;
    }
    for (const relFile of adr.relatedFiles) {
      if (!(await fileExists(path.join(repoRoot, relFile)))) {
        findings.push({
          id: nextId("DRIFT"),
          code: "DRIFT-ADR-MISSING-FILE",
          severity: "warning",
          certainty: "confirmed",
          file: adr.filePath,
          expected: `Related file "${relFile}" exists`,
          observed: `File "${relFile}" referenced by accepted ${adr.id} does not exist`,
          evidence: `${adr.filePath} lists \`${relFile}\` in relatedFiles.`,
          explanation: "Architecture decision references a moved or deleted file.",
          suggestedCorrection: `Update ${adr.id} relatedFiles or supersede the decision via \`devcontext memory supersede ${adr.id}\`.`,
          safeAutoFix: false,
        });
      }
    }

    if (detection.detectedPackageManager) {
      const lower = adr.decision.toLowerCase();
      for (const otherPm of ["npm", "pnpm", "yarn", "bun"] as const) {
        if (otherPm === detection.detectedPackageManager) {
          continue;
        }
        if (
          !NEGATION_PATTERN.test(adr.decision) &&
          new RegExp(`\\buse\\s+${otherPm}\\b`).test(lower)
        ) {
          findings.push({
            id: nextId("DRIFT"),
            code: "DRIFT-ADR-CONFIG-CONFLICT",
            severity: "warning",
            certainty: "possible",
            file: adr.filePath,
            expected: `Package manager matches accepted ${adr.id} ("use ${otherPm}")`,
            observed: `Repository currently detects "${detection.detectedPackageManager}"`,
            evidence: `${adr.filePath} states a preference for ${otherPm}, while current lockfile/config detects ${detection.detectedPackageManager}.`,
            explanation:
              "Accepted architectural decision may conflict with actual repository tooling.",
            suggestedCorrection: `Either align repository tooling with ${adr.id} or supersede ${adr.id}.`,
            safeAutoFix: false,
          });
        }
      }
    }
  }

  // 7. Enabled adapter output outdated check
  for (const adapter of input.adapters) {
    const previews = await adapter.preview(
      repoRoot,
      freshContext,
      input.enabledAdapterIds,
      "managed-section",
    );
    for (const preview of previews) {
      if (preview.action === "conflict") {
        findings.push({
          id: nextId("DRIFT"),
          code: "DRIFT-MARKER-CONFLICT",
          severity: "error",
          certainty: "confirmed",
          file: preview.relPath,
          expected: "Valid DevContext managed section markers",
          observed: preview.conflictReason ?? "Marker conflict",
          evidence: `Adapter "${adapter.id}" reported conflict while planning ${preview.relPath}.`,
          explanation: "Broken managed-section markers block safe synchronization.",
          suggestedCorrection: `Repair or remove the malformed marker comment in ${preview.relPath}.`,
          safeAutoFix: false,
        });
      } else if (preview.action === "update" || preview.action === "create") {
        findings.push({
          id: nextId("DRIFT"),
          code: preview.action === "create" ? "DRIFT-ADAPTER-MISSING" : "DRIFT-ADAPTER-OUTDATED",
          severity: "info",
          certainty: "confirmed",
          file: preview.relPath,
          expected: `Managed section synced for adapter "${adapter.id}"`,
          observed:
            preview.action === "create"
              ? `${preview.relPath} has not been generated yet`
              : `${preview.relPath} differs from freshly rendered context (+${preview.diff.addedLines}/-${preview.diff.removedLines} lines)`,
          evidence: `Comparing ${preview.relPath} against freshly scanned repository context.`,
          explanation: "Generated AI instruction file is missing or out of date.",
          suggestedCorrection:
            "Run `devcontext sync --dry-run` to preview, then `devcontext sync`.",
          safeAutoFix: true,
        });
      }
    }
  }

  return findings;
}
