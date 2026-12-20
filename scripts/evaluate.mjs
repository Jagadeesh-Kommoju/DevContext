import { getBuiltinDetector, parseSourceSyntax } from "../dist/index.js";

/**
 * Unseen synthetic evaluation corpus (separate from bundled demo fixtures).
 * Evaluates `logical-or-to-nullish@1.0.0` scoped to property `reminderMinutes`.
 * Critical security checks are reported separately in `npm test`, never mixed into accuracy.
 */
const detector = getBuiltinDetector("logical-or-to-nullish");
if (!detector) {
  throw new Error("Detector not found.");
}

const ref = {
  id: "logical-or-to-nullish",
  version: "1.0.0",
  parameters: { propertyName: "reminderMinutes" },
};
const allowedExceptions = ["src/legacy/zero-as-default.ts"];

const CASES = [
  // 12 Positive cases (expected: flag)
  {
    id: "P01",
    group: "pos",
    expected: true,
    file: "src/a.ts",
    code: "const x = s.reminderMinutes || 15;",
  },
  {
    id: "P02",
    group: "pos",
    expected: true,
    file: "src/a.ts",
    code: "const x = cfg.reminderMinutes || 0;",
  },
  {
    id: "P03",
    group: "pos",
    expected: true,
    file: "src/a.ts",
    code: "return props.reminderMinutes || 60;",
  },
  {
    id: "P04",
    group: "pos",
    expected: true,
    file: "src/a.ts",
    code: "const x = (opts.reminderMinutes) || 10;",
  },
  {
    id: "P05",
    group: "pos",
    expected: true,
    file: "src/a.ts",
    code: "const x = req.reminderMinutes || fallback;",
  },
  {
    id: "P06",
    group: "pos",
    expected: true,
    file: "src/a.ts",
    code: "const x = state.reminderMinutes || 5;",
  },
  {
    id: "P07",
    group: "pos",
    expected: true,
    file: "src/a.ts",
    code: "const x = userCfg.reminderMinutes || 120;",
  },
  {
    id: "P08",
    group: "pos",
    expected: true,
    file: "src/a.ts",
    code: "const x = item.reminderMinutes || defaultDelay();",
  },
  {
    id: "P09",
    group: "pos",
    expected: true,
    file: "src/a.ts",
    code: "export const d = input.reminderMinutes || 45;",
  },
  {
    id: "P10",
    group: "pos",
    expected: true,
    file: "src/a.ts",
    code: "const x = data.reminderMinutes || (30);",
  },
  {
    id: "P11",
    group: "pos",
    expected: true,
    file: "src/a.ts",
    code: "const x = model.reminderMinutes || 1;",
  },
  {
    id: "P12",
    group: "pos",
    expected: true,
    file: "src/a.ts",
    code: "const x = s.reminderMinutes || (s.backup ?? 15);",
  },

  // 12 Legitimate negative cases (expected: silent)
  {
    id: "N01",
    group: "neg",
    expected: false,
    file: "src/a.ts",
    code: "const x = s.reminderMinutes ?? 15;",
  },
  {
    id: "N02",
    group: "neg",
    expected: false,
    file: "src/a.ts",
    code: "const t = s.title || 'Reminder';",
  },
  {
    id: "N03",
    group: "neg",
    expected: false,
    file: "src/a.ts",
    code: "const r = s.maxRetries || 3;",
  },
  {
    id: "N04",
    group: "neg",
    expected: false,
    file: "src/a.ts",
    code: "const f = s.enabled || false;",
  },
  {
    id: "N05",
    group: "neg",
    expected: false,
    file: "src/a.ts",
    code: "const x = s.reminderMinutes || 'default';",
  },
  {
    id: "N06",
    group: "neg",
    expected: false,
    file: "src/a.ts",
    code: "// s.reminderMinutes || 15\nexport const ok = 1;",
  },
  {
    id: "N07",
    group: "neg",
    expected: false,
    file: "src/a.ts",
    code: "export const msg = 's.reminderMinutes || 15';",
  },
  {
    id: "N08",
    group: "neg",
    expected: false,
    file: "src/a.ts",
    code: "export const msg = `s.reminderMinutes || 30`;",
  },
  {
    id: "N09",
    group: "neg",
    expected: false,
    file: "src/legacy/zero-as-default.ts",
    code: "const x = s.reminderMinutes || 15;",
  },
  {
    id: "N10",
    group: "neg",
    expected: false,
    file: "src/a.ts",
    code: "const x = s.reminderMinutes === 0 ? 0 : (s.reminderMinutes ?? 15);",
  },
  {
    id: "N11",
    group: "neg",
    expected: false,
    file: "src/a.ts",
    code: "export function add(a: number, b: number) { return a + b; }",
  },
  {
    id: "N12",
    group: "neg",
    expected: false,
    file: "src/a.ts",
    code: "const x = s.reminderMinutes || true;",
  },

  // 4 Out-of-scope / known-limit cases (expected silent or incomplete — tracked honestly!)
  {
    id: "O01",
    group: "oos",
    expected: true,
    file: "src/a.ts",
    code: "const m = s.reminderMinutes; const x = m || 15;",
  }, // alias (expected miss!)
  {
    id: "O02",
    group: "oos",
    expected: true,
    file: "src/a.ts",
    code: "const { reminderMinutes } = s; const x = reminderMinutes || 15;",
  }, // destructure (expected miss!)
  {
    id: "O03",
    group: "oos",
    expected: true,
    file: "src/a.ts",
    code: "const x = s['reminderMinutes'] || 15;",
  }, // bracket access (expected miss!)
  {
    id: "O04",
    group: "oos",
    expected: false,
    file: "src/a.ts",
    code: "const x = s.reminderMinutes || ;",
  }, // syntax error (skipped/incomplete!)
];

function ratio(num, den) {
  return den === 0 ? "unknown" : Number((num / den).toFixed(4));
}

const t0 = performance.now();
let tp = 0;
let fp = 0;
let tn = 0;
let fn = 0;
let skipped = 0;
const failures = [];
const oosResults = [];

for (const c of CASES) {
  const parsed = parseSourceSyntax(c.file, c.code);
  if (c.group === "oos") {
    if (parsed.incomplete) {
      skipped += 1;
      oosResults.push({
        id: c.id,
        status: "skipped-incomplete",
        warnings: parsed.coverageWarnings.map((w) => w.code),
      });
    } else {
      const obs = detector.evaluate(parsed, ref, allowedExceptions).length > 0;
      oosResults.push({
        id: c.id,
        expected: c.expected,
        observed: obs,
        warnings: parsed.coverageWarnings.map((w) => w.code),
      });
    }
    continue;
  }

  if (parsed.incomplete) {
    skipped += 1;
    continue;
  }
  const observed = detector.evaluate(parsed, ref, allowedExceptions).length > 0;
  if (c.expected && observed) tp += 1;
  else if (!c.expected && observed) {
    fp += 1;
    failures.push({ id: c.id, kind: "FP" });
  } else if (!c.expected && !observed) tn += 1;
  else {
    fn += 1;
    failures.push({ id: c.id, kind: "FN" });
  }
}

const elapsedMs = Number((performance.now() - t0).toFixed(2));
console.log(
  JSON.stringify(
    {
      corpus: "synthetic-unseen-v1 (NOT real-world maintainer telemetry)",
      detector: `${ref.id}@${ref.version}`,
      inScopeCounts: { tp, fp, tn, fn, skipped },
      precision: ratio(tp, tp + fp),
      recall: ratio(tp, tp + fn),
      falseAlertRate: ratio(fp, fp + tn),
      failures,
      outOfScopeCases: oosResults,
      elapsedMs,
    },
    null,
    2,
  ),
);
