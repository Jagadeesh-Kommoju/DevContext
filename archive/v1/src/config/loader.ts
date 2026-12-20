import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import {
  DevContextError,
  resolveContainedPath,
  safeReadTextFile,
  safeWriteFileAtomic,
} from "../utils/index.js";
import {
  CONFIG_SCHEMA_VERSION,
  DEFAULT_CONFIG_REL_PATH,
  DevContextConfigSchema,
  createDefaultConfig,
} from "./schema.js";
import type { DevContextConfig } from "./schema.js";

export interface LoadedConfig {
  config: DevContextConfig;
  configPath: string;
  exists: boolean;
  warnings: string[];
}

export function parseConfigContent(raw: string, sourceLabel: string): DevContextConfig {
  let parsed: unknown;
  const trimmed = raw.trim();
  if (trimmed === "") {
    throw new DevContextError("INVALID_CONFIG", `Configuration file is empty: ${sourceLabel}`, {
      suggestion: "Run `devcontext init` to recreate a valid configuration file.",
    });
  }

  try {
    if (sourceLabel.toLowerCase().endsWith(".json")) {
      parsed = JSON.parse(raw.replace(/^\uFEFF/, ""));
    } else {
      parsed = parseYaml(raw, {
        maxAliasCount: 25,
        uniqueKeys: true,
        strict: true,
      });
    }
  } catch (error) {
    throw new DevContextError(
      "INVALID_CONFIG",
      `Failed to parse configuration file ${sourceLabel}: ${error instanceof Error ? error.message : String(error)}`,
      {
        cause: error,
        suggestion: "Fix the YAML/JSON syntax errors or restore from a backup.",
      },
    );
  }

  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new DevContextError(
      "INVALID_CONFIG",
      `Configuration file must be a mapping/object: ${sourceLabel}`,
    );
  }

  const candidate = parsed as Record<string, unknown>;
  if (candidate.schemaVersion !== undefined && candidate.schemaVersion !== CONFIG_SCHEMA_VERSION) {
    throw new DevContextError(
      "UNSUPPORTED_CONFIG_VERSION",
      `Unsupported config schemaVersion "${String(candidate.schemaVersion)}" in ${sourceLabel}. Expected ${CONFIG_SCHEMA_VERSION}.`,
      {
        suggestion: "Check DevContext release notes for configuration migration guidance.",
      },
    );
  }

  const result = DevContextConfigSchema.safeParse(candidate);
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `  - ${issue.path.join(".") || "(root)"}: ${issue.message}`)
      .join("\n");
    throw new DevContextError(
      "INVALID_CONFIG",
      `Invalid configuration in ${sourceLabel}:\n${details}`,
      {
        suggestion: "Fix the reported fields in your configuration file and retry.",
      },
    );
  }

  return result.data;
}

export async function loadConfig(
  repoRoot: string,
  configRelPath = DEFAULT_CONFIG_REL_PATH,
): Promise<LoadedConfig> {
  // Enforce path containment before reading.
  await resolveContainedPath(repoRoot, configRelPath);
  const read = await safeReadTextFile(repoRoot, configRelPath, { maxBytes: 512_000 });
  if (!read.ok) {
    if (read.reason === "missing") {
      return {
        config: createDefaultConfig(),
        configPath: configRelPath,
        exists: false,
        warnings: [],
      };
    }
    throw new DevContextError(
      "INVALID_CONFIG",
      `Unable to read configuration file ${configRelPath}: ${read.detail}`,
    );
  }

  const config = parseConfigContent(read.content, configRelPath);

  // Verify configured subpaths stay within repoRoot.
  const subpaths = [
    config.rules.customRulesDir,
    config.memory.decisionsDir,
    config.memory.conventionsDir,
    config.memory.knowledgeDir,
    config.memory.reportsDir,
    config.sync.backupDir,
  ];
  for (const subpath of subpaths) {
    await resolveContainedPath(repoRoot, subpath);
  }

  return {
    config,
    configPath: configRelPath,
    exists: true,
    warnings: [],
  };
}

export function serializeConfigYaml(config: DevContextConfig): string {
  const header =
    "# DevContext configuration (schema v1)\n" +
    "# Local-first and privacy-first: no telemetry, no cloud uploads, no automatic script execution.\n\n";
  return `${header}${stringifyYaml(config, { lineWidth: 100 })}`;
}

export async function saveConfig(
  repoRoot: string,
  config: DevContextConfig,
  configRelPath = DEFAULT_CONFIG_REL_PATH,
): Promise<string> {
  const validated = DevContextConfigSchema.parse(config);
  const content = serializeConfigYaml(validated);
  return safeWriteFileAtomic(repoRoot, configRelPath, content);
}
