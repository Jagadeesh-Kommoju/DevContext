import { DETECTOR_ID, DETECTOR_VERSION } from "./types.js";
import type { DetectorRef, ParsedSource } from "./types.js";

export interface ComparisonProposal {
  supported: boolean;
  detector?: DetectorRef;
  redactedPreview: string;
  rationale: string;
  existingToolAdvice: string;
  whyNotGenericReplace: string;
}

const GENERIC_EXPLANATION =
  'Replacing every `||` with `??` breaks intentional falsy checks such as `settings.title || "Reminder"` (where `""` must fall back) and boolean flags.';

const EXISTING_TOOL_ADVICE =
  "If you already run type-aware ESLint, `@typescript-eslint/prefer-nullish-coalescing` with `ignorePrimitives: { string: true, number: false }` covers this repo-wide using real types; an ordinary unit test for `0`, `5`, `null`, and `undefined` directly proves runtime correctness.";

/**
 * Compares parsed AST logical expressions from before/after files.
 * Proposes an executable rule ONLY when a single unambiguous `||` -> `??` change on a
 * property access with a non-string fallback is observed; otherwise falls back to an advisory note.
 */
export function compareBeforeAfter(
  before: ParsedSource,
  after: ParsedSource,
  preferredProperty?: string,
): ComparisonProposal {
  if (before.incomplete || after.incomplete) {
    return {
      supported: false,
      redactedPreview: "Parse incomplete (syntax diagnostics or AST node cap hit).",
      rationale:
        "Incomplete syntax parse cannot safely support an executable rule proposal. Stored as advisory note only.",
      existingToolAdvice: EXISTING_TOOL_ADVICE,
      whyNotGenericReplace: GENERIC_EXPLANATION,
    };
  }

  const beforeOrs = before.occurrences.filter((o) => {
    if (o.operator !== "||") {
      return false;
    }
    if (o.fallbackKind === "string-literal" || o.fallbackKind === "boolean-literal") {
      return false;
    }
    if (preferredProperty && o.propertyName !== preferredProperty) {
      return false;
    }
    return true;
  });

  const afterNullish = after.occurrences.filter((o) => o.operator === "??");

  const matchedTransitions: {
    propertyName: string;
    objectName: string;
    fallbackKind: string;
    line: number;
  }[] = [];

  for (const b of beforeOrs) {
    const afterStillOr = after.occurrences.some(
      (a) =>
        a.operator === "||" && a.propertyName === b.propertyName && a.objectName === b.objectName,
    );
    const becameNullish = afterNullish.some(
      (a) => a.propertyName === b.propertyName && a.objectName === b.objectName,
    );
    if (!afterStillOr && becameNullish) {
      matchedTransitions.push({
        propertyName: b.propertyName,
        objectName: b.objectName,
        fallbackKind: b.fallbackKind,
        line: b.line,
      });
    }
  }

  if (matchedTransitions.length === 0) {
    return {
      supported: false,
      redactedPreview:
        "No supported `obj.prop || <default>` -> `obj.prop ?? <default>` change observed.",
      rationale:
        "Change is outside the v0.1 supported syntax detector. Record an advisory note only; use a unit test or custom ESLint rule instead.",
      existingToolAdvice: EXISTING_TOOL_ADVICE,
      whyNotGenericReplace: GENERIC_EXPLANATION,
    };
  }

  const distinctProps = new Set(matchedTransitions.map((t) => t.propertyName));
  if (distinctProps.size > 1) {
    return {
      supported: false,
      redactedPreview: `Ambiguous: ${distinctProps.size} distinct properties transitioned (${Array.from(distinctProps).sort().join(", ")}).`,
      rationale:
        "Multiple distinct properties changed at once; re-run with `--property <name>` or store as an advisory note.",
      existingToolAdvice: EXISTING_TOOL_ADVICE,
      whyNotGenericReplace: GENERIC_EXPLANATION,
    };
  }

  const chosen = matchedTransitions[0];
  if (!chosen) {
    return {
      supported: false,
      redactedPreview: "No candidate transition.",
      rationale: "Advisory only.",
      existingToolAdvice: EXISTING_TOOL_ADVICE,
      whyNotGenericReplace: GENERIC_EXPLANATION,
    };
  }

  return {
    supported: true,
    detector: {
      id: DETECTOR_ID,
      version: DETECTOR_VERSION,
      parameters: {
        propertyName: chosen.propertyName,
        // Match across any object variable name inside scope so renamed vars/recurrences are caught,
        // while keeping scope bound to the explicitly reviewed file & property.
      },
    },
    redactedPreview:
      `property=${chosen.propertyName}, transition="||" -> "??", ` +
      `fallbackKind=${chosen.fallbackKind}, beforeLine=${chosen.line} (raw source not retained)`,
    rationale:
      "Observed `||` changed to `??` on a property access with a non-string fallback. Confirm whether numeric `0` is a valid input before replay and approval. Diff alone cannot prove intent or authorship.",
    existingToolAdvice: EXISTING_TOOL_ADVICE,
    whyNotGenericReplace: GENERIC_EXPLANATION,
  };
}
