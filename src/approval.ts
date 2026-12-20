import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { canonicalJson } from "./schema.js";
import type { ProjectRootInfo } from "./security.js";
import { DEFAULT_EXPIRY_DAYS, DETECTOR_VERSION, DevContextError, EXIT } from "./types.js";
import type { LessonRecord } from "./types.js";

export function generateLessonId(): string {
  return `lsn_${randomBytes(8).toString("hex")}`;
}

export function generateHmacKey(): Buffer {
  return randomBytes(32);
}

/**
 * Binds approval to one physical project directory identity using a per-user HMAC key.
 * Never relies on repository-supplied IDs or editable checksums.
 * Two copied directories with identical files produce distinct projectBindingIds.
 */
export function computeProjectBindingId(projectRoot: ProjectRootInfo, hmacKey: Buffer): string {
  const canonicalPath =
    process.platform === "win32" ? projectRoot.realPath.toLowerCase() : projectRoot.realPath;
  const payload = `${canonicalPath}\0${projectRoot.dev.toString()}\0${projectRoot.ino.toString()}`;
  return createHmac("sha256", hmacKey).update(payload, "utf8").digest("hex");
}

function approvalPayload(lesson: LessonRecord): string {
  return canonicalJson({
    id: lesson.id,
    schemaVersion: lesson.schemaVersion,
    projectBindingId: lesson.projectBindingId,
    revision: lesson.revision,
    status: lesson.status,
    mode: lesson.mode,
    intent: lesson.intent,
    scope: lesson.scope,
    detector: lesson.detector,
    expectations: lesson.expectations,
    counterexamples: lesson.counterexamples,
    approvedAt: lesson.approvedAt,
    expiresAt: lesson.expiresAt,
  });
}

export function computeApprovalMac(lesson: LessonRecord, hmacKey: Buffer): string {
  return createHmac("sha256", hmacKey).update(approvalPayload(lesson), "utf8").digest("hex");
}

export function createExpiryIso(now: Date = new Date(), days = DEFAULT_EXPIRY_DAYS): string {
  return new Date(now.getTime() + days * 24 * 60 * 60 * 1000).toISOString();
}

export function buildConfirmationToken(lesson: LessonRecord): string {
  return `APPROVE ${lesson.id}@r${lesson.revision}`;
}

export interface ApprovalCheckResult {
  valid: boolean;
  reason?: string;
}

export function verifyLessonApproval(
  lesson: LessonRecord,
  expectedProjectBindingId: string,
  hmacKey: Buffer,
  now: Date = new Date(),
  currentDetectorVersion: string = DETECTOR_VERSION,
): ApprovalCheckResult {
  if (lesson.status !== "approved") {
    return { valid: false, reason: `status is "${lesson.status}" (not approved)` };
  }
  if (lesson.projectBindingId !== expectedProjectBindingId) {
    return {
      valid: false,
      reason: "project binding mismatch (approval cannot transfer across projects)",
    };
  }
  if (!lesson.detector || !lesson.expectations || !lesson.replaySummary?.passed) {
    return { valid: false, reason: "missing passing replay verification" };
  }
  if (lesson.detector.version !== currentDetectorVersion) {
    return {
      valid: false,
      reason: `detector version changed (${lesson.detector.version} != ${currentDetectorVersion}); re-review required`,
    };
  }
  if (!lesson.expiresAt || Number.isNaN(Date.parse(lesson.expiresAt))) {
    return { valid: false, reason: "missing or invalid approval expiry" };
  }
  if (Date.parse(lesson.expiresAt) <= now.getTime()) {
    return { valid: false, reason: `approval expired at ${lesson.expiresAt}; re-review required` };
  }
  if (!lesson.approvalMac) {
    return { valid: false, reason: "missing approval authentication tag" };
  }

  const expectedMac = computeApprovalMac(lesson, hmacKey);
  const actualBuf = Buffer.from(lesson.approvalMac, "hex");
  const expectedBuf = Buffer.from(expectedMac, "hex");
  if (actualBuf.length !== expectedBuf.length || !timingSafeEqual(actualBuf, expectedBuf)) {
    return {
      valid: false,
      reason: "approval authentication tag mismatch (record modified after review)",
    };
  }

  return { valid: true };
}

/**
 * Transitions a lesson into `approved` state starting strictly in `warning` mode.
 * Fails closed unless replay passed.
 */
export function stampApproval(
  lesson: LessonRecord,
  hmacKey: Buffer,
  now: Date = new Date(),
  expiryDays = DEFAULT_EXPIRY_DAYS,
): LessonRecord {
  if (!lesson.replaySummary?.passed || !lesson.detector) {
    throw new DevContextError(
      "APPROVAL_REFUSED",
      "Cannot approve a lesson without a passing replay verification.",
      EXIT.INCOMPLETE_OR_SAFETY,
      "Run `devcontext replay <id> --before <file> --after <file>` first.",
    );
  }
  const timestamp = now.toISOString();
  const approved: LessonRecord = {
    ...lesson,
    status: "approved",
    mode: "warning",
    approvedAt: timestamp,
    expiresAt: createExpiryIso(now, expiryDays),
    updatedAt: timestamp,
    reviewHistory: [
      ...lesson.reviewHistory.slice(-49),
      {
        action: "approved",
        timestamp,
        revision: lesson.revision,
        reasonCode: "interactive-human-confirmation",
      },
    ],
  };
  return {
    ...approved,
    approvalMac: computeApprovalMac(approved, hmacKey),
  };
}

/**
 * Invalidates any previous approval when scope, detector version, expectations,
 * or counterexamples change. Never silently broadens an approved rule.
 */
export function invalidateApprovalForChange(
  lesson: LessonRecord,
  reasonCode: string,
  now: Date = new Date(),
): LessonRecord {
  const timestamp = now.toISOString();
  return {
    ...lesson,
    revision: lesson.revision + 1,
    status: lesson.status === "approved" ? "proposed" : lesson.status,
    mode: "warning",
    approvedAt: undefined,
    expiresAt: undefined,
    approvalMac: undefined,
    replaySummary: undefined,
    updatedAt: timestamp,
    reviewHistory: [
      ...lesson.reviewHistory.slice(-49),
      {
        action: "invalidated",
        timestamp,
        revision: lesson.revision + 1,
        reasonCode,
      },
    ],
  };
}
