import type { DetectedFact, DetectorContext, DetectorPlugin, UnknownItem } from "./types.js";

interface LanguageManifestSpec {
  id: string;
  language: string;
  files: string[];
  extensions: string[];
}

const OTHER_LANGUAGE_SPECS: readonly LanguageManifestSpec[] = [
  {
    id: "python",
    language: "Python",
    files: ["pyproject.toml", "requirements.txt", "Pipfile", "setup.py", "uv.lock", "poetry.lock"],
    extensions: [".py"],
  },
  {
    id: "go",
    language: "Go",
    files: ["go.mod", "go.sum"],
    extensions: [".go"],
  },
  {
    id: "rust",
    language: "Rust",
    files: ["Cargo.toml", "Cargo.lock"],
    extensions: [".rs"],
  },
  {
    id: "java",
    language: "Java",
    files: ["pom.xml", "build.gradle", "settings.gradle"],
    extensions: [".java"],
  },
  {
    id: "kotlin",
    language: "Kotlin",
    files: ["build.gradle.kts", "settings.gradle.kts"],
    extensions: [".kt", ".kts"],
  },
  {
    id: "php",
    language: "PHP",
    files: ["composer.json", "composer.lock"],
    extensions: [".php"],
  },
  {
    id: "dart",
    language: "Dart / Flutter",
    files: ["pubspec.yaml", "pubspec.lock"],
    extensions: [".dart"],
  },
  {
    id: "swift",
    language: "Swift",
    files: ["Package.swift"],
    extensions: [".swift"],
  },
  {
    id: "dotnet",
    language: "C# / .NET",
    files: [],
    extensions: [".cs", ".csproj", ".sln"],
  },
];

/**
 * Honest basic manifest/extension detector for ecosystems outside deep JS/TS analysis.
 * Explicitly reports `supportLevel: "basic"` and lists deeper analysis as unsupported.
 */
export const otherLanguagesDetector: DetectorPlugin = {
  id: "other-languages-detector",
  description:
    "Basic manifest and extension detection for Python, Go, Rust, Java, Kotlin, PHP, Dart, Swift, and C#/.NET.",
  supportedLanguages: ["python", "go", "rust", "java", "kotlin", "php", "dart", "swift", "csharp"],

  detect(ctx: DetectorContext) {
    const facts: DetectedFact[] = [];
    const unknowns: UnknownItem[] = [];
    const unsupportedTechnologies: string[] = [];

    for (const spec of OTHER_LANGUAGE_SPECS) {
      const matchedManifests = spec.files.filter((file) => ctx.scan.fileSet.has(file));
      const matchedExtCount = spec.extensions.reduce(
        (sum, ext) => sum + (ctx.scan.extensionCounts[ext] ?? 0),
        0,
      );

      if (matchedManifests.length === 0 && matchedExtCount === 0) {
        continue;
      }

      const evidence = [];
      for (const mf of matchedManifests) {
        evidence.push({
          kind: "manifest" as const,
          source: mf,
          detail: `Detected ${spec.language} manifest file ${mf}.`,
          confidence: "high" as const,
        });
      }
      if (matchedExtCount > 0) {
        evidence.push({
          kind: "file" as const,
          source: "repository scan",
          detail: `Detected ${matchedExtCount} ${spec.language} source/project file(s) (${spec.extensions.join(", ")}).`,
          confidence: "high" as const,
        });
      }

      facts.push({
        id: `lang:${spec.id}`,
        category: "language",
        name: spec.language,
        value:
          matchedExtCount > 0
            ? `${matchedExtCount} file(s) (basic detection)`
            : "manifest detected",
        confidence: "high",
        supportLevel: "basic",
        evidence,
      });

      unsupportedTechnologies.push(
        `${spec.language}: basic manifest/file detection only (deep framework, command, and dependency analysis is not yet implemented).`,
      );
      unknowns.push({
        id: `unknown:deep-${spec.id}`,
        topic: `${spec.language} tooling & frameworks`,
        reason: `Deep ${spec.language} ecosystem detection is not implemented in this version of DevContext.`,
        suggestion:
          "Record key build/test commands and conventions manually via `.devcontext/rules/` or `devcontext memory add`.",
      });
    }

    return Promise.resolve({ facts, unknowns, unsupportedTechnologies });
  },
};
