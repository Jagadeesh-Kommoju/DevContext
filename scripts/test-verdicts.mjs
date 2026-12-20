import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  escapeTerminal,
  evaluateVerdict,
  redactText,
  validateObservationEnvelope,
  validatePilotImport,
} from "./validate-and-report.mjs";

describe("v3 verdict precedence & schema & redaction tests", () => {
  it("never reports success on missing, stale, or failed harness evidence", () => {
    assert.equal(evaluateVerdict({ evidenceAvailable: false, observed: null }), "NO_EVIDENCE");
    assert.equal(
      evaluateVerdict({
        staleOrMismatchedRelease: true,
        observed: { threw: false, returnedNull: false, returnedValue: "ANDROID" },
      }),
      "NO_EVIDENCE",
    );
    assert.equal(
      evaluateVerdict({
        harnessFailed: true,
        observed: { threw: false, returnedNull: false, returnedValue: "ANDROID" },
      }),
      "NO_EVIDENCE",
    );
  });

  it("enforces BASELINE_FAILURE before decode or meaning checks", () => {
    assert.equal(
      evaluateVerdict({
        baselinePassed: false,
        observed: { threw: true, returnedNull: false, returnedValue: null },
      }),
      "BASELINE_FAILURE",
    );
  });

  it("distinguishes expected rejection, unexpected acceptance, decoded-only, decode failure, and silent substitution", () => {
    // Expected rejection passes
    assert.equal(
      evaluateVerdict({
        expectation: { requireReject: true, allowedValues: [] },
        observed: { threw: true, returnedNull: false, returnedValue: null },
      }),
      "ACCEPTED_FOR_CASE",
    );
    // Unexpected acceptance is a policy failure (MEANING_CHANGED)
    assert.equal(
      evaluateVerdict({
        expectation: { requireReject: true, allowedValues: [] },
        observed: { threw: false, returnedNull: true, returnedValue: null },
      }),
      "MEANING_CHANGED",
    );
    // No expectation -> DECODED_ONLY
    assert.equal(
      evaluateVerdict({
        expectation: null,
        observed: { threw: false, returnedNull: false, returnedValue: "TABLET" },
      }),
      "DECODED_ONLY",
    );
    // Silent substitution TABLET -> WEB -> MEANING_CHANGED
    assert.equal(
      evaluateVerdict({
        expectation: { requireReject: false, allowedValues: ["TABLET", "UNSUPPORTED"] },
        observed: { threw: false, returnedNull: false, returnedValue: "WEB" },
      }),
      "MEANING_CHANGED",
    );
    // Strict rejection when acceptance required -> DECODE_FAILURE
    assert.equal(
      evaluateVerdict({
        expectation: { requireReject: false, allowedValues: ["TABLET", "UNSUPPORTED"] },
        observed: { threw: true, returnedNull: false, returnedValue: null },
      }),
      "DECODE_FAILURE",
    );
    // Explicit UNSUPPORTED fallback -> ACCEPTED_FOR_CASE
    assert.equal(
      evaluateVerdict({
        expectation: { requireReject: false, allowedValues: ["TABLET", "UNSUPPORTED"] },
        observed: { threw: false, returnedNull: false, returnedValue: "UNSUPPORTED" },
      }),
      "ACCEPTED_FOR_CASE",
    );
  });

  it("rejects unknown schema versions, unexpected keys, and prototype keys", () => {
    assert.throws(() => validateObservationEnvelope({ schemaVersion: 99 }));
    assert.throws(() =>
      validateObservationEnvelope({
        schemaVersion: 1,
        capturedAt: "x",
        elapsedMs: 1,
        runtime: {
          javaVersion: "17",
          javaVendor: "ms",
          osName: "win",
          osArch: "x64",
          kotlinStdlib: "2.0.21",
          jacksonVersion: "2.18.3",
          junitVersion: "5.11.4",
        },
        observations: [],
        evil: true,
      }),
    );
    assert.throws(() => validatePilotImport(JSON.parse('{"schemaVersion":1,"__proto__":{"a":1}}')));
  });

  it("redacts paths/secrets and escapes control/bidi sequences", () => {
    const fakeAws = `AKIA${"1234567890ABCDEF"}`;
    const cleaned = redactText(`C:\\Users\\alice\\secret ${fakeAws}\x1b[31m\u202e`);
    assert.equal(cleaned.includes("alice"), false);
    assert.equal(cleaned.includes(fakeAws), false);
    assert.equal(cleaned.includes("\x1b"), false);
    assert.equal(escapeTerminal("a\u202eb").includes("\\u202e"), true);
  });
});
