# Creating Custom Adapters

DevContext supports adding AI assistant adapters via the `AssistantAdapter` interface (`src/adapters/types.ts`).

## Steps

1. Add the adapter ID to `AdapterIdSchema` in `src/config/schema.ts`.
2. Add an `AdapterSpec` entry in `src/adapters/adapters.ts` (or pass custom adapters via `new DevContextService({ adapters: [...] })` programmatically):
   - Verify the assistant's **official** instruction path, frontmatter format, and limits, recording `docsCheckedDate` and `docsSource`.
   - Set `liveIdeVerified: false` until verified inside the actual assistant binary.
   - Reuse `AGENTS.md` via `renderThinPointer()` when possible instead of duplicating full prose.
   - Preserve user content via `mergeManagedSection()`.
3. Add unit and integration tests covering:
   - First-time creation (`action: "create"`)
   - Preservation of pre-existing user prose and frontmatter
   - Idempotent repeat sync (`action: "unchanged"`)
   - Malformed marker conflict handling (`action: "conflict"`)
   - Backup and restore round-trip
4. Update `docs/architecture/adapter-system.md` and `README.md`.
