import { DETECTOR_ID, DETECTOR_VERSION } from "./types.js";
import type { DetectorRef, LogicalExpressionOccurrence, ParsedSource } from "./types.js";

export interface DetectorMatch {
  line: number;
  column: number;
  objectName: string;
  propertyName: string;
  fallbackKind: LogicalExpressionOccurrence["fallbackKind"];
}

export interface BuiltinDetector {
  readonly id: string;
  readonly version: string;
  evaluate(
    parsed: ParsedSource,
    detector: DetectorRef,
    allowedExceptions: readonly string[],
  ): DetectorMatch[];
}

function normalizeCmp(relPath: string): string {
  const posix = relPath.replace(/\\/g, "/");
  return process.platform === "win32" ? posix.toLowerCase() : posix;
}

/**
 * Only bundled declarative detectors exist. No dynamic RegExp, eval, plugins, or model-generated code.
 */
export const logicalOrToNullishDetector: BuiltinDetector = {
  id: DETECTOR_ID,
  version: DETECTOR_VERSION,

  evaluate(parsed, detector, allowedExceptions) {
    const fileKey = normalizeCmp(parsed.relPath);
    if (allowedExceptions.some((ex) => normalizeCmp(ex) === fileKey)) {
      return [];
    }

    const { propertyName, objectName } = detector.parameters;
    const matches: DetectorMatch[] = [];
    for (const occ of parsed.occurrences) {
      if (occ.operator !== "||") {
        continue;
      }
      if (occ.propertyName !== propertyName) {
        continue;
      }
      if (objectName !== undefined && occ.objectName !== objectName) {
        continue;
      }
      // Valid near miss protection: only flag numeric/identifier/other non-string fallbacks.
      // String fallbacks (e.g. `settings.title || "Reminder"`) deliberately treat "" as empty.
      if (occ.fallbackKind === "string-literal" || occ.fallbackKind === "boolean-literal") {
        continue;
      }
      matches.push({
        line: occ.line,
        column: occ.column,
        objectName: occ.objectName,
        propertyName: occ.propertyName,
        fallbackKind: occ.fallbackKind,
      });
    }
    return matches;
  },
};

const REGISTRY: ReadonlyMap<string, BuiltinDetector> = new Map([
  [logicalOrToNullishDetector.id, logicalOrToNullishDetector],
]);

export function getBuiltinDetector(id: string): BuiltinDetector | undefined {
  return REGISTRY.get(id);
}

/**
 * Test-only sanity detectors used strictly inside replay verification to prove that
 * always-flag and never-flag detectors cannot pass replay.
 */
export const alwaysFlagTestDetector: BuiltinDetector = {
  id: "__always-flag-control__",
  version: "0.0.0",
  evaluate(parsed) {
    return [
      {
        line: 1,
        column: 1,
        objectName: "control",
        propertyName: parsed.relPath,
        fallbackKind: "other",
      },
    ];
  },
};

export const neverFlagTestDetector: BuiltinDetector = {
  id: "__never-flag-control__",
  version: "0.0.0",
  evaluate() {
    return [];
  },
};
