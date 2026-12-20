#!/usr/bin/env node
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  buildConfirmationToken,
  computeProjectBindingId,
  generateLessonId,
  invalidateApprovalForChange,
  stampApproval,
  verifyLessonApproval,
} from "./approval.js";
import { checkSourceFile } from "./checking.js";
import { compareBeforeAfter } from "./comparison.js";
import { getBuiltinDetector } from "./detectors.js";
import { parseSourceSyntax } from "./parsing.js";
import {
  renderCheckReport,
  renderReplaySummary,
  renderSafeContextSummary,
  safeText,
} from "./rendering.js";
import { runReplay } from "./replay.js";
import { validateSyntheticCase } from "./schema.js";
import {
  isValidIdentifier,
  readSelectedFileArg,
  readSelectedSourceFile,
  validateProjectRoot,
  validateRelativeSourceSyntax,
} from "./security.js";
import {
  deleteAllState,
  deleteProjectStore,
  loadOrCreateHmacKey,
  projectStoreFilePath,
  readProjectStore,
  resolveStateDir,
  withStateLock,
  writeProjectStoreAtomic,
} from "./storage.js";
import {
  APP_VERSION,
  DETECTOR_VERSION,
  DevContextError,
  EXIT,
  LESSON_SCHEMA_VERSION,
  MAX_COUNTEREXAMPLES,
} from "./types.js";
import type { ExitCode, LessonRecord, StoreDocument } from "./types.js";

export interface CliIo {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  isTTY: boolean;
  prompt?: (question: string) => Promise<string>;
}

const DEFAULT_IO: CliIo = {
  stdout: (t) => process.stdout.write(t),
  stderr: (t) => process.stderr.write(t),
  isTTY: Boolean(process.stdin.isTTY && process.stdout.isTTY),
};

const HELP_TEXT = `DevContext v${APP_VERSION} (working name, offline prototype)

Usage:
  devcontext <command> [options]

Commands:
  demo                                     Run bundled scheduling demo in temporary isolated state
  capture --before <f> --after <f> --scope <rel>  Compare before/after syntax and propose inactive lesson
  replay <id> --before <f> --after <f>     Replay detector on selected inputs, synthetic near misses & control
  review <id>                              Interactively review and approve/dismiss/add counterexample
  check --file <rel> [--baseline <rel>]    Check a selected file against approved lessons
  context --file <rel>                     Preview fixed-template, prompt-safe summary (no source/paths)
  list                                     List lessons stored for this project
  suspend <id> [--reason <code>]           Pause an approved lesson (e.g. --reason false-positive)
  revoke <id>                              Revoke an approved lesson
  delete <id> | --all                      Delete one lesson, project state, or all DevContext state
  doctor                                   Verify Node version, parser, state directory, and approvals

Options:
  --project <dir>          Target project directory (default: current directory, read-only)
  --property <name>        Disambiguate property name during capture
  --exception <rel>        Allowed-exception relative file (repeatable during capture)
  --baseline <rel>         Baseline file for check (labels existing-match vs new-match)
  --fail-on-match          Exit 1 when check finds matching approved lessons
  --dismiss                Dismiss a lesson during review
  --reason <code>          Reason code for suspend (default: manual-pause)
  --add-counterexample-prop <name>   Add synthetic counterexample property during review
  --add-counterexample-kind <kind>   number | string
  --add-counterexample-value <val>   Bounded literal value
  --all                    Delete all retained local state (with delete)
  --dry-run                Preview mutating command without writing state
  --json                   Emit machine-readable JSON
  -h, --help               Show help
  -v, --version            Show version

State storage:
  Analyzed projects remain read-only. State lives outside the project in your per-user app dir
  (Windows: %LOCALAPPDATA%\\DevContext, Linux: $XDG_DATA_HOME/devcontext, macOS: ~/Library/Application Support/DevContext),
  overridable with DEVCONTEXT_STATE_DIR (absolute path).

Exit codes:
  0  Completed (including advisory warnings)
  1  Findings reported under explicit --fail-on-match mode
  2  Invalid usage / arguments
  3  Incomplete check, failed replay, or safety/refusal error
`;

async function ask(io: CliIo, question: string): Promise<string> {
  if (io.prompt) {
    return io.prompt(question);
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await rl.question(question);
  } finally {
    rl.close();
  }
}

function findLesson(store: StoreDocument, id: string): LessonRecord {
  const found = store.lessons.find((l) => l.id === id);
  if (!found) {
    throw new DevContextError(
      "LESSON_NOT_FOUND",
      `Lesson "${safeText(id)}" not found in this project's state.`,
      EXIT.INVALID_USAGE,
      "Run `devcontext list` to inspect lessons for this project.",
    );
  }
  return found;
}

function replaceLesson(store: StoreDocument, updated: LessonRecord): StoreDocument {
  return {
    ...store,
    lessons: store.lessons.map((l) => (l.id === updated.id ? updated : l)),
  };
}

function sanitizeReasonCode(raw: string | undefined, fallback: string): string {
  const val = (raw ?? fallback).trim();
  if (!/^[A-Za-z0-9._-]{1,64}$/.test(val)) {
    throw new DevContextError(
      "INVALID_USAGE",
      "Reason code must match /^[A-Za-z0-9._-]{1,64}$/.",
      EXIT.INVALID_USAGE,
    );
  }
  return val;
}

function emit(io: CliIo, asJson: boolean, payload: unknown, plainText: string): void {
  if (asJson) {
    io.stdout(`${JSON.stringify(payload, null, 2)}\n`);
  } else {
    io.stdout(plainText);
  }
}

function resolveBundledDemoDir(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(here, "..", "demo");
}

async function runDemo(io: CliIo, asJson: boolean): Promise<ExitCode> {
  const demoDir = resolveBundledDemoDir();
  const tempState = await fs.mkdtemp(path.join(os.tmpdir(), "devcontext-demo-"));
  try {
    const beforeRaw = await fs.readFile(path.join(demoDir, "before", "scheduler.ts"), "utf8");
    const afterRaw = await fs.readFile(path.join(demoDir, "after", "scheduler.ts"), "utf8");
    const recurrenceRaw = await fs.readFile(
      path.join(demoDir, "examples", "recurrence.ts"),
      "utf8",
    );
    const nearMissRaw = await fs.readFile(
      path.join(demoDir, "examples", "near-miss-title.ts"),
      "utf8",
    );
    const exceptionRaw = await fs.readFile(
      path.join(demoDir, "examples", "valid-exception.ts"),
      "utf8",
    );
    const commentsRaw = await fs.readFile(
      path.join(demoDir, "examples", "comments-and-strings.ts"),
      "utf8",
    );
    const unrelatedRaw = await fs.readFile(path.join(demoDir, "examples", "unrelated.ts"), "utf8");

    const beforeParsed = parseSourceSyntax("src/scheduler.ts", beforeRaw);
    const afterParsed = parseSourceSyntax("src/scheduler.ts", afterRaw);
    const proposal = compareBeforeAfter(beforeParsed, afterParsed);
    if (!proposal.supported || !proposal.detector) {
      throw new DevContextError(
        "REPLAY_FAILED",
        "Bundled demo failed to recognize the scheduling transition.",
        EXIT.INCOMPLETE_OR_SAFETY,
      );
    }

    const demoRoot = await validateProjectRoot(demoDir);
    const hmacKey = await loadOrCreateHmacKey(tempState, true);
    if (!hmacKey) {
      throw new DevContextError(
        "IO_ERROR",
        "Unable to create isolated demo key.",
        EXIT.INCOMPLETE_OR_SAFETY,
      );
    }
    const bindingId = computeProjectBindingId(demoRoot, hmacKey);
    const now = new Date().toISOString();

    const proposedLesson: LessonRecord = {
      schemaVersion: LESSON_SCHEMA_VERSION,
      id: generateLessonId(),
      status: "proposed",
      mode: "warning",
      intent: "preserve-falsy-numeric-zero",
      projectBindingId: bindingId,
      revision: 1,
      createdAt: now,
      updatedAt: now,
      scope: {
        relativeFile: "src/scheduler.ts",
        propertyName: proposal.detector.parameters.propertyName,
        allowedExceptions: ["src/legacy-exception.ts"],
      },
      detector: proposal.detector,
      expectations: {
        mustMatchBefore: true,
        mustAcceptAfter: true,
        mustMatchRecurrence: true,
        minNearMissesAccepted: 3,
        mustAcceptNegativeControl: true,
      },
      counterexamples: [],
      revalidateOn: ["detector-version-change", "scope-change", "expiry", "false-positive-report"],
      reviewHistory: [{ action: "captured", timestamp: now, revision: 1, reasonCode: "demo" }],
    };

    const replay = runReplay(proposedLesson, beforeParsed, afterParsed);
    const withReplay: LessonRecord = { ...proposedLesson, replaySummary: replay };

    // Simulate a reviewer ONLY inside isolated temporary demo state — NEVER writes real approvals.
    const simulatedApproved = stampApproval(withReplay, hmacKey);
    const detector = getBuiltinDetector(proposal.detector.id);
    const evaluateFile = (rel: string, code: string): boolean => {
      if (!detector || !proposal.detector) {
        return false;
      }
      const p = parseSourceSyntax(rel, code);
      return detector.evaluate(p, proposal.detector, ["src/legacy-exception.ts"]).length > 0;
    };

    const checks = [
      {
        label: "before/scheduler.ts",
        flagged: evaluateFile("src/scheduler.ts", beforeRaw),
        expected: true,
      },
      {
        label: "after/scheduler.ts",
        flagged: evaluateFile("src/scheduler.ts", afterRaw),
        expected: false,
      },
      {
        label: "examples/recurrence.ts",
        flagged: evaluateFile("src/scheduler.ts", recurrenceRaw),
        expected: true,
      },
      {
        label: "examples/near-miss-title.ts",
        flagged: evaluateFile("src/scheduler.ts", nearMissRaw),
        expected: false,
      },
      {
        label: "examples/valid-exception.ts",
        flagged: evaluateFile("src/legacy-exception.ts", exceptionRaw),
        expected: false,
      },
      {
        label: "examples/comments-and-strings.ts",
        flagged: evaluateFile("src/scheduler.ts", commentsRaw),
        expected: false,
      },
      {
        label: "examples/unrelated.ts (negative control)",
        flagged: evaluateFile("src/unrelated.ts", unrelatedRaw),
        expected: false,
      },
    ];

    // Demonstrate unsupported change advisory fallback
    const advisoryProposal = compareBeforeAfter(
      parseSourceSyntax("src/title.ts", 'const t = settings.title || "Reminder";'),
      parseSourceSyntax("src/title.ts", 'const t = settings.title ?? "Reminder";'),
    );

    const contextPreview = renderSafeContextSummary(
      "src/scheduler.ts",
      [simulatedApproved],
      bindingId,
      hmacKey,
    );

    const payload = {
      simulatedDemoOnly: true,
      realApprovalGranted: false,
      proposal: {
        supported: proposal.supported,
        redactedPreview: proposal.redactedPreview,
        whyNotGenericReplace: proposal.whyNotGenericReplace,
        existingToolAdvice: proposal.existingToolAdvice,
      },
      replay,
      fixtureChecks: checks,
      advisoryFallbackDemo: {
        supported: advisoryProposal.supported,
        rationale: advisoryProposal.rationale,
      },
      contextPreview,
    };

    const plain = [
      "DevContext Scheduling Demo (ISOLATED TEMP STATE — NO REAL APPROVAL GRANTED)",
      "",
      `1. Proposal preview: ${proposal.redactedPreview}`,
      `   Why not replace all ||: ${proposal.whyNotGenericReplace}`,
      `   Existing tools note: ${proposal.existingToolAdvice}`,
      "",
      "2. Static replay verification:",
      renderReplaySummary(replay),
      "3. Bundled demo fixture outcomes:",
      ...checks.map(
        (c) =>
          `  ${c.flagged === c.expected ? "[PASS]" : "[FAIL]"} ${c.label}: observed=${c.flagged ? "flag" : "silent"} expected=${c.expected ? "flag" : "silent"}`,
      ),
      "",
      `4. Unsupported change fallback: supported=${advisoryProposal.supported} — ${advisoryProposal.rationale}`,
      "",
      "5. Simulated prompt-safe summary preview:",
      contextPreview.text,
    ].join("\n");

    emit(io, asJson, payload, plain);
    return replay.passed && checks.every((c) => c.flagged === c.expected)
      ? EXIT.OK
      : EXIT.INCOMPLETE_OR_SAFETY;
  } finally {
    await fs.rm(tempState, { recursive: true, force: true }).catch(() => undefined);
  }
}

export async function runCli(
  argv: string[] = process.argv.slice(2),
  io: CliIo = DEFAULT_IO,
): Promise<ExitCode> {
  let parsedArgs;
  try {
    parsedArgs = parseArgs({
      args: argv,
      allowPositionals: true,
      strict: true,
      options: {
        project: { type: "string" },
        before: { type: "string" },
        after: { type: "string" },
        scope: { type: "string" },
        property: { type: "string" },
        exception: { type: "string", multiple: true },
        file: { type: "string" },
        baseline: { type: "string" },
        "fail-on-match": { type: "boolean" },
        dismiss: { type: "boolean" },
        reason: { type: "string" },
        "add-counterexample-prop": { type: "string" },
        "add-counterexample-kind": { type: "string" },
        "add-counterexample-value": { type: "string" },
        all: { type: "boolean" },
        "dry-run": { type: "boolean" },
        json: { type: "boolean" },
        help: { type: "boolean", short: "h" },
        version: { type: "boolean", short: "v" },
      },
    });
  } catch (error) {
    io.stderr(
      `[ERROR] INVALID_USAGE: ${safeText(error instanceof Error ? error.message : String(error))}\n`,
    );
    io.stderr("Run `devcontext --help` for usage.\n");
    return EXIT.INVALID_USAGE;
  }

  const opts = parsedArgs.values;
  const asJson = Boolean(opts.json);
  const dryRun = Boolean(opts["dry-run"]);

  if (opts.version) {
    emit(io, asJson, { version: APP_VERSION }, `${APP_VERSION}\n`);
    return EXIT.OK;
  }
  if (opts.help || parsedArgs.positionals.length === 0) {
    io.stdout(HELP_TEXT);
    return EXIT.OK;
  }

  const [command, positionalArg] = parsedArgs.positionals;

  try {
    if (command === "demo") {
      return await runDemo(io, asJson);
    }

    const projectDir = opts.project ?? process.cwd();
    const stateDir = resolveStateDir();

    if (command === "doctor") {
      const nodeMajor = Number.parseInt(process.versions.node.split(".")[0] ?? "0", 10);
      const checks: { name: string; ok: boolean; detail: string }[] = [
        {
          name: "node-runtime",
          ok: nodeMajor >= 22,
          detail: `Node.js ${process.versions.node} (requires >=22.12.0)`,
        },
        {
          name: "bundled-ts-parser",
          ok: typeof parseSourceSyntax === "function",
          detail: "Bundled TypeScript syntax parser ready (no target compiler loaded)",
        },
        {
          name: "state-dir",
          ok: path.isAbsolute(stateDir),
          detail: `External per-user state dir: ${safeText(stateDir)}`,
        },
      ];

      let projectBound = false;
      let lessonCount = 0;
      let invalidApprovals = 0;
      try {
        const root = await validateProjectRoot(projectDir);
        const key = await loadOrCreateHmacKey(stateDir, false);
        if (key) {
          const bindingId = computeProjectBindingId(root, key);
          const store = await readProjectStore(stateDir, bindingId);
          projectBound = true;
          lessonCount = store.lessons.length;
          for (const lesson of store.lessons) {
            if (lesson.status === "approved") {
              const check = verifyLessonApproval(
                lesson,
                bindingId,
                key,
                new Date(),
                DETECTOR_VERSION,
              );
              if (!check.valid) {
                invalidApprovals += 1;
              }
            }
          }
          checks.push({
            name: "project-store",
            ok: invalidApprovals === 0,
            detail: `lessons=${lessonCount}, invalidOrExpiredApprovals=${invalidApprovals}`,
          });
        } else {
          checks.push({
            name: "project-store",
            ok: true,
            detail: "No local state created yet (project remains read-only).",
          });
        }
      } catch (err) {
        checks.push({
          name: "project-store",
          ok: false,
          detail: safeText(err instanceof Error ? err.message : String(err)),
        });
      }

      const allOk = checks.every((c) => c.ok);
      emit(
        io,
        asJson,
        { ok: allOk, stateDir, projectBound, lessonCount, invalidApprovals, checks },
        [
          "DevContext Doctor",
          ...checks.map((c) => `  ${c.ok ? "[PASS]" : "[WARN]"} ${c.name}: ${c.detail}`),
          "  Note: Windows ACL hardening beyond per-user LOCALAPPDATA is not automatically configured by this CLI.",
        ].join("\n") + "\n",
      );
      return allOk ? EXIT.OK : EXIT.INCOMPLETE_OR_SAFETY;
    }

    if (command === "delete" && opts.all) {
      if (dryRun) {
        emit(
          io,
          asJson,
          { dryRun: true, wouldDeleteAllStateAt: stateDir },
          `[DRY-RUN] Would delete all DevContext state at ${safeText(stateDir)}\n`,
        );
        return EXIT.OK;
      }
      await deleteAllState(stateDir);
      emit(
        io,
        asJson,
        { deletedAll: true, stateDir },
        `[OK] Deleted all retained state at ${safeText(stateDir)}\n`,
      );
      return EXIT.OK;
    }

    const projectRoot = await validateProjectRoot(projectDir);

    if (command === "capture") {
      if (!opts.before || !opts.after || !opts.scope) {
        throw new DevContextError(
          "INVALID_USAGE",
          "`capture` requires --before <rel>, --after <rel>, and --scope <rel>.",
          EXIT.INVALID_USAGE,
        );
      }
      const scopeFile = validateRelativeSourceSyntax(opts.scope);
      const exceptions = (opts.exception ?? []).map(validateRelativeSourceSyntax);
      if (opts.property && !isValidIdentifier(opts.property)) {
        throw new DevContextError(
          "INVALID_USAGE",
          "Invalid --property identifier.",
          EXIT.INVALID_USAGE,
        );
      }

      const beforeRead = await readSelectedFileArg(projectRoot, opts.before);
      const afterRead = await readSelectedFileArg(projectRoot, opts.after);
      const beforeParsed = parseSourceSyntax(beforeRead.relPath, beforeRead.content);
      const afterParsed = parseSourceSyntax(afterRead.relPath, afterRead.content);
      const proposal = compareBeforeAfter(beforeParsed, afterParsed, opts.property);

      const now = new Date().toISOString();
      const id = generateLessonId();

      if (dryRun) {
        emit(
          io,
          asJson,
          { dryRun: true, id, supported: proposal.supported, proposal },
          [
            `[DRY-RUN] Capture preview (${proposal.supported ? "proposed detector" : "advisory only"}) — nothing written.`,
            `  Scope: ${safeText(scopeFile)}`,
            `  Preview: ${safeText(proposal.redactedPreview)}`,
            `  Rationale: ${safeText(proposal.rationale)}`,
            `  Existing tools: ${safeText(proposal.existingToolAdvice)}`,
          ].join("\n") + "\n",
        );
        return EXIT.OK;
      }

      const hmacKey = await loadOrCreateHmacKey(stateDir, true);
      if (!hmacKey) {
        throw new DevContextError("IO_ERROR", "Cannot create HMAC key.", EXIT.INCOMPLETE_OR_SAFETY);
      }
      const bindingId = computeProjectBindingId(projectRoot, hmacKey);

      const record: LessonRecord = {
        schemaVersion: LESSON_SCHEMA_VERSION,
        id,
        status: proposal.supported ? "proposed" : "advisory",
        mode: "warning",
        intent: proposal.supported ? "preserve-falsy-numeric-zero" : "advisory-note-only",
        projectBindingId: bindingId,
        revision: 1,
        createdAt: now,
        updatedAt: now,
        scope: {
          relativeFile: scopeFile,
          propertyName:
            proposal.detector?.parameters.propertyName ?? opts.property ?? "unknownProp",
          allowedExceptions: exceptions,
        },
        detector: proposal.detector,
        expectations: proposal.supported
          ? {
              mustMatchBefore: true,
              mustAcceptAfter: true,
              mustMatchRecurrence: true,
              minNearMissesAccepted: 3,
              mustAcceptNegativeControl: true,
            }
          : undefined,
        counterexamples: [],
        advisoryReason: proposal.supported ? undefined : proposal.rationale,
        revalidateOn: [
          "detector-version-change",
          "scope-change",
          "expiry",
          "false-positive-report",
        ],
        reviewHistory: [
          {
            action: "captured",
            timestamp: now,
            revision: 1,
            reasonCode: proposal.supported ? "supported-transition" : "advisory-fallback",
          },
        ],
      };

      await withStateLock(stateDir, async () => {
        const store = await readProjectStore(stateDir, bindingId);
        await writeProjectStoreAtomic(stateDir, {
          ...store,
          lessons: [...store.lessons, record],
        });
      });

      emit(
        io,
        asJson,
        { id: record.id, status: record.status, scope: record.scope, proposal },
        [
          `[OK] Captured ${record.id} (status: ${record.status}, inactive until replayed & approved)`,
          `  Scope: ${safeText(scopeFile)} (property: ${safeText(record.scope.propertyName)})`,
          `  Preview: ${safeText(proposal.redactedPreview)}`,
          `  Rationale: ${safeText(proposal.rationale)}`,
          `  Why not replace all ||: ${safeText(proposal.whyNotGenericReplace)}`,
          `  Existing tools: ${safeText(proposal.existingToolAdvice)}`,
          record.status === "proposed"
            ? `  Next: devcontext replay ${record.id} --before ${safeText(beforeRead.relPath)} --after ${safeText(afterRead.relPath)}`
            : "  Note: Advisory only — no executable check created.",
        ].join("\n") + "\n",
      );
      return EXIT.OK;
    }

    if (command === "replay") {
      if (!positionalArg || !opts.before || !opts.after) {
        throw new DevContextError(
          "INVALID_USAGE",
          "`replay` requires <id>, --before <rel>, and --after <rel>.",
          EXIT.INVALID_USAGE,
        );
      }
      const hmacKey = await loadOrCreateHmacKey(stateDir, false);
      if (!hmacKey) {
        throw new DevContextError(
          "LESSON_NOT_FOUND",
          "No local state exists for this project.",
          EXIT.INVALID_USAGE,
        );
      }
      const bindingId = computeProjectBindingId(projectRoot, hmacKey);
      const beforeRead = await readSelectedFileArg(projectRoot, opts.before);
      const afterRead = await readSelectedFileArg(projectRoot, opts.after);
      const beforeParsed = parseSourceSyntax(beforeRead.relPath, beforeRead.content);
      const afterParsed = parseSourceSyntax(afterRead.relPath, afterRead.content);

      const store = await readProjectStore(stateDir, bindingId);
      const lesson = findLesson(store, positionalArg);
      const summary = runReplay(lesson, beforeParsed, afterParsed);

      if (!dryRun) {
        const now = new Date().toISOString();
        const updated: LessonRecord = {
          ...lesson,
          replaySummary: summary,
          updatedAt: now,
          reviewHistory: [
            ...lesson.reviewHistory.slice(-49),
            {
              action: "replayed",
              timestamp: now,
              revision: lesson.revision,
              reasonCode: summary.passed ? "replay-pass" : "replay-fail",
            },
          ],
        };
        await withStateLock(stateDir, async () => {
          const fresh = await readProjectStore(stateDir, bindingId);
          await writeProjectStoreAtomic(stateDir, replaceLesson(fresh, updated));
        });
      }

      emit(
        io,
        asJson,
        { lessonId: lesson.id, dryRun, replay: summary },
        renderReplaySummary(summary),
      );
      return summary.passed ? EXIT.OK : EXIT.INCOMPLETE_OR_SAFETY;
    }

    if (command === "review") {
      if (!positionalArg) {
        throw new DevContextError("INVALID_USAGE", "`review` requires <id>.", EXIT.INVALID_USAGE);
      }
      const hmacKey = await loadOrCreateHmacKey(stateDir, false);
      if (!hmacKey) {
        throw new DevContextError(
          "LESSON_NOT_FOUND",
          "No local state exists for this project.",
          EXIT.INVALID_USAGE,
        );
      }
      const bindingId = computeProjectBindingId(projectRoot, hmacKey);
      const store = await readProjectStore(stateDir, bindingId);
      const lesson = findLesson(store, positionalArg);

      if (opts.dismiss) {
        if (!dryRun) {
          const now = new Date().toISOString();
          const dismissed: LessonRecord = {
            ...lesson,
            status: "dismissed",
            approvalMac: undefined,
            approvedAt: undefined,
            expiresAt: undefined,
            updatedAt: now,
            reviewHistory: [
              ...lesson.reviewHistory.slice(-49),
              {
                action: "dismissed",
                timestamp: now,
                revision: lesson.revision,
                reasonCode: "manual-dismiss",
              },
            ],
          };
          await withStateLock(stateDir, async () => {
            const fresh = await readProjectStore(stateDir, bindingId);
            await writeProjectStoreAtomic(stateDir, replaceLesson(fresh, dismissed));
          });
        }
        emit(
          io,
          asJson,
          { id: lesson.id, status: "dismissed", dryRun },
          `[OK] ${dryRun ? "[DRY-RUN] Would dismiss" : "Dismissed"} ${lesson.id}\n`,
        );
        return EXIT.OK;
      }

      if (opts["add-counterexample-prop"]) {
        const kind = opts["add-counterexample-kind"] ?? "string";
        const val = opts["add-counterexample-value"] ?? "default";
        if (lesson.counterexamples.length >= MAX_COUNTEREXAMPLES) {
          throw new DevContextError(
            "INVALID_USAGE",
            "Counterexample limit reached.",
            EXIT.INVALID_USAGE,
          );
        }
        const spec = validateSyntheticCase({
          caseId: `ce-${lesson.counterexamples.length + 1}`,
          kind: "counterexample",
          objectName: "settings",
          propertyName: opts["add-counterexample-prop"],
          fallbackKind: kind,
          fallbackValue: val,
          targetFile: lesson.scope.relativeFile,
          expectedMatch: false,
        });
        const invalidated = invalidateApprovalForChange(lesson, "counterexample-added");
        const updated: LessonRecord = {
          ...invalidated,
          counterexamples: [...lesson.counterexamples, spec],
        };
        if (!dryRun) {
          await withStateLock(stateDir, async () => {
            const fresh = await readProjectStore(stateDir, bindingId);
            await writeProjectStoreAtomic(stateDir, replaceLesson(fresh, updated));
          });
        }
        emit(
          io,
          asJson,
          {
            id: updated.id,
            revision: updated.revision,
            status: updated.status,
            dryRun,
            counterexample: spec,
          },
          `[OK] ${dryRun ? "[DRY-RUN] Would add" : "Added"} counterexample ${spec.caseId}; revision bumped to r${updated.revision} and prior approval invalidated. Re-run replay before approving.\n`,
        );
        return EXIT.OK;
      }

      // Human approval gate: NEVER allowed in non-TTY / unattended mode!
      if (!io.isTTY) {
        throw new DevContextError(
          "APPROVAL_REFUSED",
          "Interactive terminal (TTY) required for human approval. Unattended review is refused.",
          EXIT.INCOMPLETE_OR_SAFETY,
        );
      }
      if (!lesson.replaySummary?.passed || !lesson.detector) {
        throw new DevContextError(
          "APPROVAL_REFUSED",
          "Cannot approve a lesson that does not have a passing replay verification.",
          EXIT.INCOMPLETE_OR_SAFETY,
          `Run \`devcontext replay ${lesson.id} --before <f> --after <f>\` first.`,
        );
      }

      const token = buildConfirmationToken(lesson);
      io.stdout(
        [
          `Review Lesson ${lesson.id} (revision r${lesson.revision})`,
          `  Detector:   ${lesson.detector.id}@${lesson.detector.version}`,
          `  Scope file: ${safeText(lesson.scope.relativeFile)}`,
          `  Property:   ${safeText(lesson.scope.propertyName)}`,
          `  Exceptions: ${lesson.scope.allowedExceptions.join(", ") || "(none)"}`,
          `  Mode:       warning (approved rules always start in warning mode)`,
          `  Replay:     PASS (${lesson.replaySummary.outcomes.length} cases)`,
          `  Note:       ${lesson.replaySummary.behavioralTestsNote}`,
          "",
        ].join("\n"),
      );

      if (dryRun) {
        io.stdout(
          `[DRY-RUN] Would prompt for confirmation phrase "${token}". No changes written.\n`,
        );
        return EXIT.OK;
      }

      const answer = (await ask(io, `Type "${token}" to approve (anything else cancels): `)).trim();
      if (answer !== token) {
        io.stdout("Approval cancelled. Lesson remains inactive.\n");
        return EXIT.INCOMPLETE_OR_SAFETY;
      }

      const approved = stampApproval(lesson, hmacKey);
      await withStateLock(stateDir, async () => {
        const fresh = await readProjectStore(stateDir, bindingId);
        await writeProjectStoreAtomic(stateDir, replaceLesson(fresh, approved));
      });
      emit(
        io,
        asJson,
        {
          id: approved.id,
          status: approved.status,
          mode: approved.mode,
          expiresAt: approved.expiresAt,
        },
        `[OK] Approved ${approved.id}@r${approved.revision} in warning mode (expires ${approved.expiresAt}).\n`,
      );
      return EXIT.OK;
    }

    if (command === "check") {
      if (!opts.file) {
        throw new DevContextError(
          "INVALID_USAGE",
          "`check` requires --file <relative-file>.",
          EXIT.INVALID_USAGE,
        );
      }
      const read = await readSelectedSourceFile(projectRoot, opts.file);
      const baselineRead = opts.baseline
        ? await readSelectedFileArg(projectRoot, opts.baseline)
        : undefined;

      const hmacKey = await loadOrCreateHmacKey(stateDir, false);
      if (!hmacKey) {
        const parsed = parseSourceSyntax(read.relPath, read.content);
        const report = {
          file: read.relPath,
          baselineProvided: Boolean(baselineRead),
          incomplete: parsed.incomplete,
          findings: [],
          skippedLessons: [],
          coverageWarnings: parsed.coverageWarnings,
          parseErrorCount: parsed.parseErrorCount,
          exitCode: parsed.incomplete ? EXIT.INCOMPLETE_OR_SAFETY : EXIT.OK,
        };
        emit(io, asJson, report, renderCheckReport(report));
        return report.exitCode;
      }

      const bindingId = computeProjectBindingId(projectRoot, hmacKey);
      const store = await readProjectStore(stateDir, bindingId);
      const report = checkSourceFile({
        relPath: read.relPath,
        sourceText: read.content,
        baselineText: baselineRead?.content,
        lessons: store.lessons,
        projectBindingId: bindingId,
        hmacKey,
        failOnMatch: Boolean(opts["fail-on-match"]),
      });
      emit(io, asJson, report, renderCheckReport(report));
      return report.exitCode;
    }

    if (command === "context") {
      if (!opts.file) {
        throw new DevContextError(
          "INVALID_USAGE",
          "`context` requires --file <relative-file>.",
          EXIT.INVALID_USAGE,
        );
      }
      const relFile = validateRelativeSourceSyntax(opts.file);
      const hmacKey = await loadOrCreateHmacKey(stateDir, false);
      if (!hmacKey) {
        const empty = renderSafeContextSummary(relFile, [], "0".repeat(64), Buffer.alloc(32));
        emit(io, asJson, empty, empty.text);
        return EXIT.OK;
      }
      const bindingId = computeProjectBindingId(projectRoot, hmacKey);
      const store = await readProjectStore(stateDir, bindingId);
      const rendered = renderSafeContextSummary(relFile, store.lessons, bindingId, hmacKey);
      emit(io, asJson, rendered, rendered.text);
      return EXIT.OK;
    }

    if (command === "list") {
      const hmacKey = await loadOrCreateHmacKey(stateDir, false);
      if (!hmacKey) {
        emit(io, asJson, { lessons: [] }, "No lessons stored for this project.\n");
        return EXIT.OK;
      }
      const bindingId = computeProjectBindingId(projectRoot, hmacKey);
      const store = await readProjectStore(stateDir, bindingId);
      const rows = store.lessons.map((l) => ({
        id: l.id,
        revision: l.revision,
        status: l.status,
        mode: l.mode,
        file: l.scope.relativeFile,
        property: l.scope.propertyName,
        expiresAt: l.expiresAt ?? null,
      }));
      emit(
        io,
        asJson,
        { stateFile: projectStoreFilePath(stateDir, bindingId), lessons: rows },
        rows.length === 0
          ? "No lessons stored for this project.\n"
          : `${rows.map((r) => `- ${r.id}@r${r.revision} [${r.status}/${r.mode}] ${safeText(r.file)}#${safeText(r.property)}${r.expiresAt ? ` (expires ${r.expiresAt.slice(0, 10)})` : ""}`).join("\n")}\n`,
      );
      return EXIT.OK;
    }

    if (command === "suspend" || command === "revoke") {
      if (!positionalArg) {
        throw new DevContextError(
          "INVALID_USAGE",
          `\`${command}\` requires <id>.`,
          EXIT.INVALID_USAGE,
        );
      }
      const reasonCode = sanitizeReasonCode(
        opts.reason,
        command === "suspend" ? "manual-pause" : "manual-revoke",
      );
      const hmacKey = await loadOrCreateHmacKey(stateDir, false);
      if (!hmacKey) {
        throw new DevContextError(
          "LESSON_NOT_FOUND",
          "No local state exists for this project.",
          EXIT.INVALID_USAGE,
        );
      }
      const bindingId = computeProjectBindingId(projectRoot, hmacKey);
      const store = await readProjectStore(stateDir, bindingId);
      const lesson = findLesson(store, positionalArg);
      const now = new Date().toISOString();
      const updated: LessonRecord = {
        ...lesson,
        status: command === "suspend" ? "suspended" : "revoked",
        approvalMac: undefined,
        approvedAt: undefined,
        expiresAt: undefined,
        updatedAt: now,
        reviewHistory: [
          ...lesson.reviewHistory.slice(-49),
          {
            action:
              command === "suspend"
                ? reasonCode === "false-positive"
                  ? "false-positive-paused"
                  : "suspended"
                : "revoked",
            timestamp: now,
            revision: lesson.revision,
            reasonCode,
          },
        ],
      };
      if (!dryRun) {
        await withStateLock(stateDir, async () => {
          const fresh = await readProjectStore(stateDir, bindingId);
          await writeProjectStoreAtomic(stateDir, replaceLesson(fresh, updated));
        });
      }
      emit(
        io,
        asJson,
        { id: updated.id, status: updated.status, dryRun, reasonCode },
        `[OK] ${dryRun ? "[DRY-RUN] Would update" : "Updated"} ${updated.id} -> ${updated.status} (${reasonCode})\n`,
      );
      return EXIT.OK;
    }

    if (command === "delete") {
      if (!positionalArg) {
        throw new DevContextError(
          "INVALID_USAGE",
          "`delete` requires <id> or --all.",
          EXIT.INVALID_USAGE,
        );
      }
      const hmacKey = await loadOrCreateHmacKey(stateDir, false);
      if (!hmacKey) {
        throw new DevContextError(
          "LESSON_NOT_FOUND",
          "No local state exists for this project.",
          EXIT.INVALID_USAGE,
        );
      }
      const bindingId = computeProjectBindingId(projectRoot, hmacKey);
      const store = await readProjectStore(stateDir, bindingId);
      findLesson(store, positionalArg);
      const remaining = store.lessons.filter((l) => l.id !== positionalArg);
      if (!dryRun) {
        await withStateLock(stateDir, async () => {
          if (remaining.length === 0) {
            await deleteProjectStore(stateDir, bindingId);
          } else {
            await writeProjectStoreAtomic(stateDir, { ...store, lessons: remaining });
          }
        });
      }
      emit(
        io,
        asJson,
        { deleted: positionalArg, dryRun },
        `[OK] ${dryRun ? "[DRY-RUN] Would delete" : "Deleted"} ${positionalArg}\n`,
      );
      return EXIT.OK;
    }

    throw new DevContextError(
      "INVALID_USAGE",
      `Unknown command "${safeText(command ?? "")}".`,
      EXIT.INVALID_USAGE,
      "Run `devcontext --help` to see available commands.",
    );
  } catch (error) {
    if (error instanceof DevContextError) {
      if (asJson) {
        io.stdout(
          `${JSON.stringify(
            {
              ok: false,
              error: {
                code: error.code,
                message: safeText(error.message),
                hint: error.hint ? safeText(error.hint) : undefined,
              },
            },
            null,
            2,
          )}\n`,
        );
      } else {
        io.stderr(`[ERROR] ${error.code}: ${safeText(error.message)}\n`);
        if (error.hint) {
          io.stderr(`Hint: ${safeText(error.hint)}\n`);
        }
      }
      return error.exitCode;
    }
    const msg = safeText(error instanceof Error ? error.message : String(error));
    io.stderr(`[ERROR] IO_ERROR: ${msg}\n`);
    return EXIT.INCOMPLETE_OR_SAFETY;
  }
}

// Run only when invoked directly as the CLI entry point.
const isMain =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const code = await runCli(process.argv.slice(2));
  process.exitCode = code;
}
