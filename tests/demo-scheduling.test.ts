import * as fs from "node:fs/promises";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import {
  computeDelayBuggy,
  computeDelayFixed,
  computeTitleWithNullish,
  computeTitleWithOr,
} from "../demo/scheduler-math.js";
import { compareBeforeAfter, getBuiltinDetector, parseSourceSyntax } from "../src/index.js";

const DEMO_DIR = path.resolve(process.cwd(), "demo");

describe("scheduling demo: table-driven behavioral unit tests", () => {
  const delayCases: {
    input: number | null | undefined;
    buggyExpected: number;
    fixedExpected: number;
  }[] = [
    { input: 0, buggyExpected: 15, fixedExpected: 0 }, // 0 MUST survive fix!
    { input: 5, buggyExpected: 5, fixedExpected: 5 },
    { input: null, buggyExpected: 15, fixedExpected: 15 },
    { input: undefined, buggyExpected: 15, fixedExpected: 15 },
  ];

  it.each(delayCases)(
    "handles reminderMinutes=$input (buggy=$buggyExpected, fixed=$fixedExpected)",
    ({ input, buggyExpected, fixedExpected }) => {
      expect(computeDelayBuggy({ reminderMinutes: input })).toBe(buggyExpected);
      expect(computeDelayFixed({ reminderMinutes: input })).toBe(fixedExpected);
    },
  );

  it("demonstrates why generic replacement of every || with ?? breaks title fallback", () => {
    expect(computeTitleWithOr({ title: "" })).toBe("Reminder");
    expect(computeTitleWithNullish({ title: "" })).toBe("");
    expect(computeTitleWithOr({ title: "Standup" })).toBe("Standup");
    expect(computeTitleWithNullish({ title: null })).toBe("Reminder");
    expect(computeTitleWithNullish({ title: undefined })).toBe("Reminder");
  });
});

describe("scheduling demo: syntax detection vs naive lint rule vs unit test", () => {
  it("catches before & recurrence while staying silent on fix, near miss, exception, comments, strings, and unrelated", async () => {
    const before = await fs.readFile(path.join(DEMO_DIR, "before/scheduler.ts"), "utf8");
    const after = await fs.readFile(path.join(DEMO_DIR, "after/scheduler.ts"), "utf8");
    const recurrence = await fs.readFile(path.join(DEMO_DIR, "examples/recurrence.ts"), "utf8");
    const nearMiss = await fs.readFile(path.join(DEMO_DIR, "examples/near-miss-title.ts"), "utf8");
    const exception = await fs.readFile(path.join(DEMO_DIR, "examples/valid-exception.ts"), "utf8");
    const commentsStrings = await fs.readFile(
      path.join(DEMO_DIR, "examples/comments-and-strings.ts"),
      "utf8",
    );
    const shadowedAlias = await fs.readFile(
      path.join(DEMO_DIR, "examples/shadowed-and-alias.ts"),
      "utf8",
    );
    const unrelated = await fs.readFile(path.join(DEMO_DIR, "examples/unrelated.ts"), "utf8");

    const proposal = compareBeforeAfter(
      parseSourceSyntax("src/scheduler.ts", before),
      parseSourceSyntax("src/scheduler.ts", after),
    );
    expect(proposal.supported).toBe(true);
    expect(proposal.detector?.parameters.propertyName).toBe("reminderMinutes");

    const detector = getBuiltinDetector(proposal.detector?.id ?? "");
    expect(detector).toBeDefined();
    const ref = proposal.detector;
    if (!detector || !ref) {
      return;
    }
    const exceptions = ["src/legacy-exception.ts"];

    // DevContext scoped detector
    expect(
      detector.evaluate(parseSourceSyntax("src/scheduler.ts", before), ref, exceptions),
    ).toHaveLength(1);
    expect(
      detector.evaluate(parseSourceSyntax("src/scheduler.ts", after), ref, exceptions),
    ).toHaveLength(0);
    expect(
      detector.evaluate(parseSourceSyntax("src/scheduler.ts", recurrence), ref, exceptions),
    ).toHaveLength(1);
    expect(
      detector.evaluate(parseSourceSyntax("src/scheduler.ts", nearMiss), ref, exceptions),
    ).toHaveLength(0);
    expect(
      detector.evaluate(parseSourceSyntax("src/legacy-exception.ts", exception), ref, exceptions),
    ).toHaveLength(0);
    expect(
      detector.evaluate(parseSourceSyntax("src/scheduler.ts", commentsStrings), ref, exceptions),
    ).toHaveLength(0);
    expect(
      detector.evaluate(parseSourceSyntax("src/scheduler.ts", unrelated), ref, exceptions),
    ).toHaveLength(0);

    // Shadowed/alias limitation is explicitly surfaced via coverageWarnings!
    const saParsed = parseSourceSyntax("src/scheduler.ts", shadowedAlias);
    expect(saParsed.coverageWarnings.some((w) => w.code === "ALIASED_PROPERTY")).toBe(true);
    expect(saParsed.coverageWarnings.some((w) => w.code === "SHADOWED_OBJECT")).toBe(true);

    // Compare against a naive `no-restricted-syntax` rule flagging EVERY `||` operator:
    const naiveBanAllOr = (src: string): boolean =>
      parseSourceSyntax("src/scheduler.ts", src).occurrences.some((o) => o.operator === "||");
    expect(naiveBanAllOr(nearMiss)).toBe(true); // false alarm on title || "Reminder"!
    expect(naiveBanAllOr(exception)).toBe(true); // false alarm on intentional exception!
  });

  it("falls back to advisory note on unsupported/ambiguous/malformed changes", () => {
    const unsupported = compareBeforeAfter(
      parseSourceSyntax("src/a.ts", 'const t = settings.title || "Reminder";'),
      parseSourceSyntax("src/a.ts", 'const t = settings.title ?? "Reminder";'),
    );
    expect(unsupported.supported).toBe(false);

    const ambiguous = compareBeforeAfter(
      parseSourceSyntax("src/a.ts", "const a = s.x || 1; const b = s.y || 2;"),
      parseSourceSyntax("src/a.ts", "const a = s.x ?? 1; const b = s.y ?? 2;"),
    );
    expect(ambiguous.supported).toBe(false);
    expect(ambiguous.redactedPreview).toContain("Ambiguous");

    const malformed = compareBeforeAfter(
      parseSourceSyntax("src/a.ts", "const a = settings.reminderMinutes || ;"),
      parseSourceSyntax("src/a.ts", "const a = settings.reminderMinutes ?? 15;"),
    );
    expect(malformed.supported).toBe(false);
  });
});
