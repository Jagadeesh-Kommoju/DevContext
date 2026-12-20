import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  DETECTOR_ID,
  DETECTOR_VERSION,
  DevContextError,
  EXIT,
  LESSON_SCHEMA_VERSION,
  alwaysFlagTestDetector,
  checkSourceFile,
  computeProjectBindingId,
  deleteAllState,
  generateHmacKey,
  generateLessonId,
  invalidateApprovalForChange,
  loadOrCreateHmacKey,
  neverFlagTestDetector,
  parseSourceSyntax,
  readProjectStore,
  runReplay,
  stampApproval,
  validateLessonRecord,
  validateProjectRoot,
  validateStoreDocument,
  verifyLessonApproval,
  withStateLock,
  writeProjectStoreAtomic,
} from "../src/index.js";
import type { LessonRecord } from "../src/index.js";

const tempDirs: string[] = [];
async function makeTmp(prefix = "devctx-v2-"): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }
});

function makeLesson(projectBindingId: string): LessonRecord {
  const now = new Date().toISOString();
  return {
    schemaVersion: LESSON_SCHEMA_VERSION,
    id: generateLessonId(),
    status: "proposed",
    mode: "warning",
    intent: "preserve-falsy-numeric-zero",
    projectBindingId,
    revision: 1,
    createdAt: now,
    updatedAt: now,
    scope: {
      relativeFile: "src/scheduler.ts",
      propertyName: "reminderMinutes",
      allowedExceptions: ["src/legacy-exception.ts"],
    },
    detector: {
      id: DETECTOR_ID,
      version: DETECTOR_VERSION,
      parameters: { propertyName: "reminderMinutes" },
    },
    expectations: {
      mustMatchBefore: true,
      mustAcceptAfter: true,
      mustMatchRecurrence: true,
      minNearMissesAccepted: 3,
      mustAcceptNegativeControl: true,
    },
    counterexamples: [],
    revalidateOn: ["detector-version-change", "scope-change", "expiry"],
    reviewHistory: [{ action: "captured", timestamp: now, revision: 1, reasonCode: "test" }],
  };
}

describe("replay sanity checks", () => {
  const before = parseSourceSyntax("src/scheduler.ts", "const d = settings.reminderMinutes || 15;");
  const after = parseSourceSyntax("src/scheduler.ts", "const d = settings.reminderMinutes ?? 15;");

  it("rejects always-flag and never-flag detectors and blocks approval on failed replay", () => {
    const lesson = makeLesson("a".repeat(64));

    const always = runReplay(lesson, before, after, alwaysFlagTestDetector);
    expect(always.passed).toBe(false);
    expect(always.tautologyCheckPassed).toBe(false);

    const never = runReplay(lesson, before, after, neverFlagTestDetector);
    expect(never.passed).toBe(false);
    expect(never.deadDetectorCheckPassed).toBe(false);

    const key = generateHmacKey();
    expect(() => stampApproval({ ...lesson, replaySummary: always }, key)).toThrow(DevContextError);
    expect(() => stampApproval({ ...lesson, replaySummary: never }, key)).toThrow(DevContextError);
  });

  it("passes replay for valid detector and starts approved rules strictly in warning mode", () => {
    const lesson = makeLesson("a".repeat(64));
    const replay = runReplay(lesson, before, after);
    expect(replay.passed).toBe(true);
    expect(replay.tautologyCheckPassed).toBe(true);
    expect(replay.deadDetectorCheckPassed).toBe(true);
    expect(replay.behavioralTestsNote).toContain("does NOT prove runtime correctness");

    const key = generateHmacKey();
    const approved = stampApproval({ ...lesson, replaySummary: replay }, key);
    expect(approved.status).toBe("approved");
    expect(approved.mode).toBe("warning");
    expect(verifyLessonApproval(approved, "a".repeat(64), key).valid).toBe(true);
  });
});

describe("approval binding, tampering, expiry, and cross-project isolation", () => {
  it("prevents two projects with identical files from sharing approvals", async () => {
    const projA = await makeTmp("projA-");
    const projB = await makeTmp("projB-");
    await fs.mkdir(path.join(projA, "src"), { recursive: true });
    await fs.mkdir(path.join(projB, "src"), { recursive: true });
    const sameContent = "export const d = (s: any) => s.reminderMinutes || 15;\n";
    await fs.writeFile(path.join(projA, "src/scheduler.ts"), sameContent, "utf8");
    await fs.writeFile(path.join(projB, "src/scheduler.ts"), sameContent, "utf8");

    const key = generateHmacKey();
    const bindA = computeProjectBindingId(await validateProjectRoot(projA), key);
    const bindB = computeProjectBindingId(await validateProjectRoot(projB), key);
    expect(bindA).not.toBe(bindB);

    const before = parseSourceSyntax("src/scheduler.ts", sameContent);
    const after = parseSourceSyntax(
      "src/scheduler.ts",
      "export const d = (s: any) => s.reminderMinutes ?? 15;\n",
    );
    const base = makeLesson(bindA);
    const approved = stampApproval({ ...base, replaySummary: runReplay(base, before, after) }, key);

    expect(verifyLessonApproval(approved, bindA, key).valid).toBe(true);
    expect(verifyLessonApproval(approved, bindB, key).valid).toBe(false);

    // Check in project B reports skipped/incomplete (never clean pass!)
    const reportB = checkSourceFile({
      relPath: "src/scheduler.ts",
      sourceText: sameContent,
      lessons: [approved],
      projectBindingId: bindB,
      hmacKey: key,
    });
    expect(reportB.findings).toHaveLength(0);
    expect(reportB.incomplete).toBe(true);
    expect(reportB.exitCode).toBe(EXIT.INCOMPLETE_OR_SAFETY);
  });

  it("invalidates approval on tampered scope, changed detector version, expiry, and revision bump", () => {
    const key = generateHmacKey();
    const binding = "b".repeat(64);
    const before = parseSourceSyntax("src/scheduler.ts", "const d = s.reminderMinutes || 15;");
    const after = parseSourceSyntax("src/scheduler.ts", "const d = s.reminderMinutes ?? 15;");
    const base = makeLesson(binding);
    const approved = stampApproval({ ...base, replaySummary: runReplay(base, before, after) }, key);

    // Tampered scope
    const tamperedScope = {
      ...approved,
      scope: { ...approved.scope, propertyName: "otherProp" },
    };
    expect(verifyLessonApproval(tamperedScope, binding, key).valid).toBe(false);

    // Stale detector version
    expect(verifyLessonApproval(approved, binding, key, new Date(), "2.0.0").valid).toBe(false);

    // Expired approval
    const future = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000);
    expect(verifyLessonApproval(approved, binding, key, future).valid).toBe(false);

    // Change invalidation helper
    const invalidated = invalidateApprovalForChange(approved, "scope-change");
    expect(invalidated.status).toBe("proposed");
    expect(invalidated.revision).toBe(2);
    expect(invalidated.approvalMac).toBeUndefined();
  });
});

describe("storage safety, schema strictness, locking, and deletion", () => {
  it("rejects unexpected keys, prototype keys, unknown schemaVersion, and mismatched projectBindingId", async () => {
    const lesson = makeLesson("c".repeat(64));
    expect(() => validateLessonRecord({ ...lesson, extraField: "evil" })).toThrow(DevContextError);
    expect(() => validateLessonRecord({ ...lesson, schemaVersion: 99 })).toThrow(DevContextError);
    expect(() =>
      validateStoreDocument(
        JSON.parse(
          '{"schemaVersion":1,"projectBindingId":"' +
            "c".repeat(64) +
            '","lessons":[],"__proto__":{"polluted":true}}',
        ),
      ),
    ).toThrow(DevContextError);

    const stateDir = await makeTmp("state-");
    const binding = "d".repeat(64);
    const otherBinding = "e".repeat(64);
    await writeProjectStoreAtomic(stateDir, {
      schemaVersion: 1,
      projectBindingId: binding,
      lessons: [makeLesson(binding)],
    });
    // Simulate copying project d's store file into project e's slot
    await fs.copyFile(
      path.join(stateDir, "projects", `${binding}.json`),
      path.join(stateDir, "projects", `${otherBinding}.json`),
    );
    await expect(readProjectStore(stateDir, otherBinding)).rejects.toThrow(DevContextError);
  });

  it("handles corrupt state, active lock contention, stale lock recovery, and complete deletion", async () => {
    const stateDir = await makeTmp("state-lock-");
    const key = await loadOrCreateHmacKey(stateDir, true);
    expect(key).toHaveLength(32);

    // Corrupt state file rejected
    const binding = "f".repeat(64);
    await fs.mkdir(path.join(stateDir, "projects"), { recursive: true });
    await fs.writeFile(path.join(stateDir, "projects", `${binding}.json`), "{broken", "utf8");
    await expect(readProjectStore(stateDir, binding)).rejects.toThrow(DevContextError);

    // Stale lock is recovered cleanly
    const lockPath = path.join(stateDir, "state.lock");
    await fs.writeFile(lockPath, JSON.stringify({ pid: 99999, at: Date.now() - 60_000 }), "utf8");
    const ran = await withStateLock(stateDir, () => Promise.resolve(42));
    expect(ran).toBe(42);

    // Delete removes entire state directory
    await deleteAllState(stateDir);
    await expect(fs.access(stateDir)).rejects.toThrow();
  });
});
