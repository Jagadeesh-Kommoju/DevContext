import type { ScanResult } from "../scanner/index.js";
import { jsTsDetector } from "./js-ts-detector.js";
import { otherLanguagesDetector } from "./other-languages.js";
import { parsePackageManifest } from "./package-json.js";
import type { DetectionOutput, DetectorPlugin } from "./types.js";

export function createBuiltinDetectors(): DetectorPlugin[] {
  return [jsTsDetector, otherLanguagesDetector];
}

export async function runDetectors(
  repoRoot: string,
  scan: ScanResult,
  plugins: readonly DetectorPlugin[] = createBuiltinDetectors(),
): Promise<DetectionOutput> {
  const manifest = scan.fileSet.has("package.json")
    ? await parsePackageManifest(repoRoot, "package.json")
    : undefined;

  const output: DetectionOutput = {
    facts: [],
    conflicts: [],
    unknowns: [],
    commands: [],
    workspaceMembers: [],
    manifest,
    existingInstructionFiles: [],
    unsupportedTechnologies: [],
    warnings: [],
  };

  for (const plugin of plugins) {
    const partial = await plugin.detect({ repoRoot, scan, manifest });
    if (partial.facts) {
      output.facts.push(...partial.facts);
    }
    if (partial.conflicts) {
      output.conflicts.push(...partial.conflicts);
    }
    if (partial.unknowns) {
      output.unknowns.push(...partial.unknowns);
    }
    if (partial.commands) {
      output.commands.push(...partial.commands);
    }
    if (partial.workspaceMembers) {
      output.workspaceMembers.push(...partial.workspaceMembers);
    }
    if (partial.existingInstructionFiles) {
      for (const f of partial.existingInstructionFiles) {
        if (!output.existingInstructionFiles.includes(f)) {
          output.existingInstructionFiles.push(f);
        }
      }
    }
    if (partial.unsupportedTechnologies) {
      output.unsupportedTechnologies.push(...partial.unsupportedTechnologies);
    }
    if (partial.warnings) {
      output.warnings.push(...partial.warnings);
    }
    if (partial.tsConfig) {
      output.tsConfig = partial.tsConfig;
    }
    if (partial.detectedPackageManager) {
      output.detectedPackageManager = partial.detectedPackageManager;
    }
  }

  output.facts.sort((a, b) => a.id.localeCompare(b.id));
  output.conflicts.sort((a, b) => a.id.localeCompare(b.id));
  output.unknowns.sort((a, b) => a.id.localeCompare(b.id));
  output.commands.sort((a, b) => a.name.localeCompare(b.name));
  output.workspaceMembers.sort((a, b) => a.relPath.localeCompare(b.relPath));
  output.existingInstructionFiles.sort();

  return output;
}
