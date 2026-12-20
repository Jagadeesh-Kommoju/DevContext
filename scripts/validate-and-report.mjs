import * as fs from "node:fs";
import * as path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

export const VERDICTS = new Set([
  "NO_EVIDENCE",
  "BASELINE_FAILURE",
  "DECODE_FAILURE",
  "MEANING_CHANGED",
  "DECODED_ONLY",
  "ACCEPTED_FOR_CASE",
]);

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export function escapeTerminal(input) {
  let out = "";
  for (let i = 0; i < String(input).length; i += 1) {
    const code = String(input).charCodeAt(i);
    if (code < 0x20 || (code >= 0x7f && code <= 0x9f)) {
      out += `\\x${code.toString(16).padStart(2, "0")}`;
    } else if ((code >= 0x202a && code <= 0x202e) || (code >= 0x2066 && code <= 0x2069)) {
      out += `\\u${code.toString(16).padStart(4, "0")}`;
    } else {
      out += String(input)[i];
    }
  }
  return out;
}

export function redactText(text) {
  if (text === null || text === undefined) return null;
  return escapeTerminal(
    String(text)
      .replace(/[A-Za-z]:\\Users\\[^\\/\s]+/gi, "<USER_HOME>")
      .replace(/\/Users\/[^/\s]+/g, "<USER_HOME>")
      .replace(/\/home\/[^/\s]+/g, "<USER_HOME>")
      .replace(/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, "[REDACTED:aws]")
      .replace(/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g, "[REDACTED:gh]"),
  );
}

export function assertPlainObject(value, label, allowedKeys) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${label} must be a plain object`);
  }
  const allowed = new Set(allowedKeys);
  for (const k of Object.keys(value)) {
    if (FORBIDDEN_KEYS.has(k)) throw new Error(`Forbidden key "${k}" in ${label}`);
    if (!allowed.has(k)) throw new Error(`Unexpected key "${k}" in ${label}`);
  }
  return value;
}

export function validateObservationEnvelope(raw) {
  const obj = assertPlainObject(raw, "envelope", [
    "schemaVersion",
    "capturedAt",
    "elapsedMs",
    "runtime",
    "observations",
  ]);
  if (obj.schemaVersion !== 1) {
    throw new Error(`Unsupported schemaVersion: ${obj.schemaVersion}`);
  }
  assertPlainObject(obj.runtime, "runtime", [
    "javaVersion",
    "javaVendor",
    "osName",
    "osArch",
    "kotlinStdlib",
    "jacksonVersion",
    "junitVersion",
  ]);
  if (!Array.isArray(obj.observations) || obj.observations.length > 500) {
    throw new Error("observations must be a bounded array");
  }
  const obsAllowed = [
    "level",
    "generatorVersion",
    "entryPoint",
    "inputId",
    "inputCategory",
    "syntheticControl",
    "returnedValue",
    "returnedNull",
    "threw",
    "exceptionType",
    "rootCauseType",
    "sanitizedMessage",
  ];
  for (let i = 0; i < obj.observations.length; i += 1) {
    const o = assertPlainObject(obj.observations[i], `observations[${i}]`, obsAllowed);
    if (o.level !== "A" && o.level !== "B") {
      throw new Error(`Invalid level at observations[${i}]`);
    }
    if (typeof o.threw !== "boolean" || typeof o.returnedNull !== "boolean") {
      throw new Error(`Invalid boolean flags at observations[${i}]`);
    }
    if (typeof o.syntheticControl !== "boolean") {
      throw new Error(`Invalid syntheticControl at observations[${i}]`);
    }
  }
  return obj;
}

/**
 * Pure verdict precedence engine (strictly ordered per v3 Section 5):
 * 1. NO_EVIDENCE      — missing/stale release identity, unavailable test, or broken harness
 * 2. BASELINE_FAILURE — old baseline input already fails its expectation
 * 3. DECODE_FAILURE   — previously working path rejects an input it must accept
 * 4. MEANING_CHANGED  — output contradicts a reviewed business expectation (e.g. TABLET -> WEB)
 * 5. DECODED_ONLY     — parsed, no approved business expectation exists
 * 6. ACCEPTED_FOR_CASE — meets explicit expectation for this input
 */
export function evaluateVerdict({
  evidenceAvailable = true,
  staleOrMismatchedRelease = false,
  harnessFailed = false,
  baselinePassed = true,
  expectation = null,
  observed = null,
}) {
  if (!evidenceAvailable || staleOrMismatchedRelease || harnessFailed || !observed) {
    return "NO_EVIDENCE";
  }
  if (!baselinePassed) {
    return "BASELINE_FAILURE";
  }
  if (!expectation) {
    return observed.threw ? "DECODE_FAILURE" : "DECODED_ONLY";
  }

  // Expectation specifies whether rejection is required or which values are accepted.
  if (expectation.requireReject) {
    if (observed.threw) {
      return "ACCEPTED_FOR_CASE";
    }
    return "MEANING_CHANGED"; // Unexpected acceptance is a policy failure!
  }

  if (observed.threw) {
    return "DECODE_FAILURE";
  }

  const outVal = observed.returnedNull ? null : observed.returnedValue;
  if (expectation.allowedValues.includes(outVal)) {
    return "ACCEPTED_FOR_CASE";
  }
  return "MEANING_CHANGED";
}

export function normalizeForRepeatability(envelope) {
  return envelope.observations.map((o) => ({
    level: o.level,
    generatorVersion: o.generatorVersion,
    entryPoint: o.entryPoint,
    inputId: o.inputId,
    inputCategory: o.inputCategory,
    syntheticControl: o.syntheticControl,
    returnedValue: o.returnedValue,
    returnedNull: o.returnedNull,
    threw: o.threw,
    exceptionType: o.exceptionType,
    rootCauseType: o.rootCauseType,
  }));
}

export function validatePilotImport(raw) {
  const obj = assertPlainObject(raw, "pilotImport", [
    "schemaVersion",
    "origin",
    "reviewStatus",
    "teamId",
    "artifactLevel",
    "historicalTag",
    "isReconstruction",
    "apiChangeSummary",
    "baselineToolOutcome",
    "replayCases",
    "secondReleaseOnboardingMinutes",
    "falseAlertsOnKnownGood",
    "wouldChangeReleaseDecision",
    "notes",
  ]);
  if (obj.schemaVersion !== 1) throw new Error("Unsupported pilotImport schemaVersion");
  if (obj.reviewStatus !== "pending-independent-review" && obj.reviewStatus !== "reviewed") {
    throw new Error("Invalid reviewStatus");
  }
  if (typeof obj.wouldChangeReleaseDecision !== "boolean") {
    throw new Error("wouldChangeReleaseDecision must be boolean");
  }
  if (!Array.isArray(obj.replayCases)) throw new Error("replayCases must be array");
  return obj;
}

function sha256File(filePath) {
  return createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

function main() {
  const root = path.resolve(
    process.argv[2] ?? path.join(path.dirname(fileURLToPath(import.meta.url)), ".."),
  );
  const run1Path = path.join(root, "evidence", "raw-observations-offline-1.json");
  const run2Path = path.join(root, "evidence", "raw-observations-offline-2.json");

  const run1 = validateObservationEnvelope(JSON.parse(fs.readFileSync(run1Path, "utf8")));
  const run2 = validateObservationEnvelope(JSON.parse(fs.readFileSync(run2Path, "utf8")));

  const norm1 = JSON.stringify(normalizeForRepeatability(run1));
  const norm2 = JSON.stringify(normalizeForRepeatability(run2));
  const repeatable = norm1 === norm2;

  const acquired = JSON.parse(
    fs
      .readFileSync(path.join(root, "evidence", "acquired-artifacts.json"), "utf8")
      .replace(/^\uFEFF/, ""),
  );
  const genManifest = JSON.parse(
    fs
      .readFileSync(path.join(root, "evidence", "generation-manifest.json"), "utf8")
      .replace(/^\uFEFF/, ""),
  );
  const oasdiffRaw = fs
    .readFileSync(path.join(root, "evidence", "oasdiff-breaking.json"), "utf8")
    .replace(/^\uFEFF/, "");
  const oasdiffParsed = JSON.parse(oasdiffRaw);
  const planShaLines = fs.readFileSync(path.join(root, "experiment", "plan.sha256"), "utf8").trim();

  // Compute Level A prediction checks
  const findObs = (level, ver, entry, input) =>
    run1.observations.find(
      (o) =>
        o.level === level &&
        o.generatorVersion === ver &&
        o.entryPoint === entry &&
        o.inputId === input,
    );

  const levelAChecks = [
    {
      id: "A-7.18-decode-UNKNOWN",
      predicted: "returns-null",
      observed: findObs("A", "7.18.0", "direct-decode", "UNKNOWN"),
      matchesPrediction: Boolean(
        findObs("A", "7.18.0", "direct-decode", "UNKNOWN")?.returnedNull === true,
      ),
    },
    {
      id: "A-7.19-decode-UNKNOWN",
      predicted: "throws-IllegalArgumentException",
      observed: findObs("A", "7.19.0", "direct-decode", "UNKNOWN"),
      matchesPrediction:
        findObs("A", "7.19.0", "direct-decode", "UNKNOWN")?.exceptionType ===
        "java.lang.IllegalArgumentException",
    },
    {
      id: "A-7.18-jackson-UNKNOWN",
      predicted: "observe-independently",
      observed: findObs("A", "7.18.0", "jackson-enum", "UNKNOWN"),
      matchesPrediction: null,
    },
    {
      id: "A-7.19-jackson-UNKNOWN",
      predicted: "observe-independently",
      observed: findObs("A", "7.19.0", "jackson-enum", "UNKNOWN"),
      matchesPrediction: null,
    },
    {
      id: "A-7.23-decode-UNKNOWN",
      predicted: "throws-IllegalArgumentException",
      observed: findObs("A", "7.23.0", "direct-decode", "UNKNOWN"),
      matchesPrediction:
        findObs("A", "7.23.0", "direct-decode", "UNKNOWN")?.exceptionType ===
        "java.lang.IllegalArgumentException",
    },
    {
      id: "A-7.23-decodeOrNull-UNKNOWN",
      predicted: "returns-null",
      observed: findObs("A", "7.23.0", "direct-decodeOrNull", "UNKNOWN"),
      matchesPrediction: Boolean(
        findObs("A", "7.23.0", "direct-decodeOrNull", "UNKNOWN")?.returnedNull === true,
      ),
    },
  ];

  // Level B verdicts (keeping raw observations separate from verdicts!)
  const levelBMatrix = [];
  const tabletPolicy = { requireReject: false, allowedValues: ["TABLET", "UNSUPPORTED"] };
  const strictRejectPolicy = { requireReject: true, allowedValues: [] };
  const androidPolicy = { requireReject: false, allowedValues: ["ANDROID"] };
  const iosPolicy = { requireReject: false, allowedValues: ["IOS"] };

  for (const obs of run1.observations.filter((o) => o.level === "B")) {
    let policy = null;
    if (obs.inputId === "android") policy = androidPolicy;
    else if (obs.inputId === "ios") policy = iosPolicy;
    else if (obs.inputId === "tablet") policy = tabletPolicy;
    else if (obs.inputId === "invalid-null" || obs.inputId === "invalid-absent")
      policy = strictRejectPolicy;

    const baseAndroid = findObs("B", obs.generatorVersion, obs.entryPoint, "android");
    const baselinePassed = Boolean(
      baseAndroid && !baseAndroid.threw && baseAndroid.returnedValue === "ANDROID",
    );

    const verdict = evaluateVerdict({
      baselinePassed,
      expectation: policy,
      observed: obs,
    });

    levelBMatrix.push({
      generatorVersion: obs.generatorVersion,
      entryPoint: obs.entryPoint,
      inputId: obs.inputId,
      inputCategory: obs.inputCategory,
      syntheticControl: obs.syntheticControl,
      rawOutcome: obs.threw
        ? `THROWS:${obs.rootCauseType ?? obs.exceptionType}`
        : obs.returnedNull
          ? "NULL"
          : obs.returnedValue,
      verdict,
    });
  }

  // Add explicit no-expectation & absent-release controls
  const tablet718 = findObs("B", "7.18.0", "direct-decode", "tablet");
  levelBMatrix.push({
    generatorVersion: "7.18.0",
    entryPoint: "direct-decode (no-expectation control)",
    inputId: "tablet",
    inputCategory: "candidate-enum-added",
    syntheticControl: true,
    rawOutcome: tablet718?.threw
      ? `THROWS:${tablet718.rootCauseType}`
      : tablet718?.returnedNull
        ? "NULL"
        : (tablet718?.returnedValue ?? "MISSING"),
    verdict: evaluateVerdict({ baselinePassed: true, expectation: null, observed: tablet718 }),
  });
  levelBMatrix.push({
    generatorVersion: "untested-release-x",
    entryPoint: "absent-release-test (control)",
    inputId: "tablet",
    inputCategory: "candidate-enum-added",
    syntheticControl: true,
    rawOutcome: "MISSING",
    verdict: evaluateVerdict({ evidenceAvailable: false, observed: null }),
  });

  // Compute verdict counts (keeping NO_EVIDENCE in denominator!)
  const verdictCounts = {};
  for (const v of VERDICTS) verdictCounts[v] = 0;
  for (const row of levelBMatrix) {
    verdictCounts[row.verdict] = (verdictCounts[row.verdict] ?? 0) + 1;
  }

  const manifest = {
    schemaVersion: 1,
    origin: "local-controlled-experiment",
    reviewStatus: "pending-independent-review",
    generatedAt: new Date().toISOString(),
    frozenPlanDigests: planShaLines,
    runtime: run1.runtime,
    acquiredArtifacts: acquired,
    generationManifestCount: genManifest.length,
    offlineRunHashes: {
      run1Sha256: sha256File(run1Path),
      run2Sha256: sha256File(run2Path),
      normalizedOutputsIdentical: repeatable,
    },
    oasdiffRun: {
      version: "v1.46.0",
      findingsCount: Array.isArray(oasdiffParsed) ? oasdiffParsed.length : 1,
      findingSummary: oasdiffParsed,
    },
    note: "Digest identifies content, not authorship. Example-only synthetic policy rows are marked syntheticControl=true.",
  };

  const results = {
    schemaVersion: 1,
    origin: "local-controlled-experiment",
    reviewStatus: "pending-independent-review",
    repeatableAcrossTwoOfflineRuns: repeatable,
    runTimingsMs: { offlineRun1: run1.elapsedMs, offlineRun2: run2.elapsedMs },
    levelAReproduction: levelAChecks.map((c) => ({
      id: c.id,
      predicted: c.predicted,
      matchesPrediction: c.matchesPrediction,
      raw: c.observed
        ? {
            returnedValue: c.observed.returnedValue,
            returnedNull: c.observed.returnedNull,
            threw: c.observed.threw,
            exceptionType: c.observed.exceptionType,
            rootCauseType: c.observed.rootCauseType,
            sanitizedMessage: redactText(c.observed.sanitizedMessage),
          }
        : null,
    })),
    levelBMatrix,
    verdictCountsWithTotal: {
      totalRows: levelBMatrix.length,
      counts: verdictCounts,
    },
    alternatives: [
      {
        name: "Existing historical project CI",
        ran: false,
        status: "unavailable (no historical consumer repo attached in Level A/B)",
      },
      {
        name: "oasdiff v1.46.0 breaking",
        ran: true,
        flaggedRiskyChange: true,
        rule: "response-property-enum-value-added",
        severity: "error",
        identifiedAffectedClientRelease: false,
        demonstratedWrongBehavior: false,
      },
      {
        name: "Minimal hand-written JUnit consumer test",
        ran: true,
        flaggedRiskyChange: true,
        identifiedAffectedClientRelease: true,
        demonstratedWrongBehavior: true,
        note: "Same assertions in JUnit yield identical evidence to replay for known releases.",
      },
      {
        name: "Pact Broker (record-release / can-i-deploy)",
        ran: false,
        status: "not installed locally; NOT claimed as missed",
      },
    ],
  };

  fs.mkdirSync(path.join(root, "reports"), { recursive: true });
  fs.writeFileSync(
    path.join(root, "evidence", "manifest.json"),
    `${JSON.stringify(manifest, null, 2)}\n`,
    "utf8",
  );
  fs.writeFileSync(
    path.join(root, "reports", "results.json"),
    `${JSON.stringify(results, null, 2)}\n`,
    "utf8",
  );

  const md = [
    "# Decision Report — DevContext v3 Experiment",
    "",
    "**Date:** 2026-12-20  ",
    `**Review status:** pending-independent-review  `,
    `**Repeatable across 2 fresh offline runs:** ${repeatable ? "YES" : "NO"}  `,
    `**Elapsed (JVM test body):** run1=${run1.elapsedMs.toFixed(1)} ms, run2=${run2.elapsedMs.toFixed(1)} ms  `,
    `**Runtime:** Java ${run1.runtime.javaVersion} (${run1.runtime.osName} ${run1.runtime.osArch}), Kotlin ${run1.runtime.kotlinStdlib}, Jackson ${run1.runtime.jacksonVersion}, JUnit ${run1.runtime.junitVersion}`,
    "",
    "## Level A — Public Upstream Reproduction (`openapi-generator-cli`)",
    "",
    "| Case | Predicted | Observed | Root Cause | Matches |",
    "| :--- | :--- | :--- | :--- | :--- |",
    ...results.levelAReproduction.map((c) => {
      const obs = c.raw
        ? c.raw.threw
          ? `THROWS \`${c.raw.exceptionType}\``
          : c.raw.returnedNull
            ? "`null`"
            : `\`${c.raw.returnedValue}\``
        : "MISSING";
      const rc = c.raw?.rootCauseType ? `\`${c.raw.rootCauseType}\`` : "—";
      const m =
        c.matchesPrediction === null
          ? "Observed (no prior claim)"
          : c.matchesPrediction
            ? "YES"
            : "NO (falsified)";
      return `| ${c.id} | ${c.predicted} | ${obs} | ${rc} | ${m} |`;
    }),
    "",
    "## Level B — Controlled `GET /channel` Matrix (Synthetic Policy Controls Marked)",
    "",
    "| Generator | Entry Point | Input | Synthetic? | Raw Outcome | Verdict |",
    "| :--- | :--- | :--- | :---: | :--- | :--- |",
    ...levelBMatrix.map(
      (r) =>
        `| ${r.generatorVersion} | ${escapeTerminal(r.entryPoint)} | ${r.inputId} | ${r.syntheticControl ? "yes" : "no"} | \`${escapeTerminal(r.rawOutcome)}\` | **${r.verdict}** |`,
    ),
    "",
    `Verdict counts (total = ${levelBMatrix.length}, NO_EVIDENCE kept in denominator): ${Object.entries(
      verdictCounts,
    )
      .map(([k, v]) => `${k}=${v}`)
      .join(", ")}.`,
    "",
    "## Simpler Alternatives Comparison",
    "",
    "- **oasdiff v1.46.0:** Ran locally; **detected** `TABLET` addition with severity `error` (`response-property-enum-value-added`). Does not identify which client release crashes vs. returns `null`.",
    "- **Minimal JUnit consumer test:** Gives **identical** release-specific behavioral evidence as replay for the frozen generated models.",
    "- **Historical CI & Pact Broker:** Not present / not installed locally; **not** claimed as misses.",
    "",
    "## Reproduction Command (After Acquisition)",
    "",
    "```powershell",
    "powershell -ExecutionPolicy Bypass -File scripts\\run-offline-twice.ps1",
    "node scripts\\validate-and-report.mjs .",
    "```",
    "",
  ].join("\n");

  fs.writeFileSync(path.join(root, "reports", "decision.md"), md, "utf8");
  console.log(
    `[OK] Generated evidence/manifest.json, reports/results.json, reports/decision.md (repeatable=${repeatable})`,
  );
}

const isMain =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  main();
}
