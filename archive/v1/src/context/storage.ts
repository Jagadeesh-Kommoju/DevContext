import { DEFAULT_CONTEXT_REL_PATH } from "../config/index.js";
import {
  DevContextError,
  safeReadJsonFile,
  safeWriteFileAtomic,
  stableStringify,
} from "../utils/index.js";
import { CONTEXT_SCHEMA_VERSION, ProjectContextSchema } from "./schema.js";
import type { ProjectContext } from "./schema.js";

export type ContextMigration = (raw: Record<string, unknown>) => Record<string, unknown>;

const MIGRATIONS: Record<number, ContextMigration> = {
  // Future migrations go here: e.g. 1 -> 2.
};

export function migrateContextPayload(raw: unknown): ProjectContext {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new DevContextError("INVALID_CONTEXT", "Context JSON root must be an object.");
  }

  let current = raw as Record<string, unknown>;
  let version = typeof current.schemaVersion === "number" ? current.schemaVersion : 0;

  while (version < CONTEXT_SCHEMA_VERSION) {
    const migrate = MIGRATIONS[version];
    if (!migrate) {
      throw new DevContextError(
        "UNSUPPORTED_CONTEXT_VERSION",
        `Cannot migrate context schemaVersion ${version} to ${CONTEXT_SCHEMA_VERSION}.`,
        {
          suggestion:
            "Re-run `devcontext generate` to rebuild context.json from current repository state.",
        },
      );
    }
    current = migrate(current);
    version = typeof current.schemaVersion === "number" ? current.schemaVersion : version + 1;
  }

  if (version > CONTEXT_SCHEMA_VERSION) {
    throw new DevContextError(
      "UNSUPPORTED_CONTEXT_VERSION",
      `Context schemaVersion ${version} is newer than supported version ${CONTEXT_SCHEMA_VERSION}.`,
      {
        suggestion: "Upgrade DevContext to read this context file.",
      },
    );
  }

  const parsed = ProjectContextSchema.safeParse(current);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((i) => `  - ${i.path.join(".") || "(root)"}: ${i.message}`)
      .join("\n");
    throw new DevContextError("INVALID_CONTEXT", `Invalid context schema:\n${details}`, {
      suggestion: "Re-run `devcontext generate` to regenerate .devcontext/context.json.",
    });
  }
  return parsed.data;
}

export function serializeContext(context: ProjectContext): string {
  return stableStringify(context, 2);
}

export async function loadContext(
  repoRoot: string,
  relPath = DEFAULT_CONTEXT_REL_PATH,
): Promise<ProjectContext | undefined> {
  const read = await safeReadJsonFile(repoRoot, relPath, 10 * 1024 * 1024);
  if (!read.ok) {
    if (read.reason === "missing") {
      return undefined;
    }
    throw new DevContextError("INVALID_CONTEXT", `Failed to read ${relPath}: ${read.detail}`, {
      suggestion: "Run `devcontext generate` to recreate context.json.",
    });
  }
  return migrateContextPayload(read.data);
}

export async function saveContext(
  repoRoot: string,
  context: ProjectContext,
  relPath = DEFAULT_CONTEXT_REL_PATH,
): Promise<string> {
  const validated = ProjectContextSchema.parse(context);
  return safeWriteFileAtomic(repoRoot, relPath, serializeContext(validated));
}
