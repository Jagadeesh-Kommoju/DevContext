# Context Engine

The context engine (`src/context/`) constructs, validates, serializes, and migrates `.devcontext/context.json` (`schemaVersion: 1`).

## Epistemic Separation

Every piece of knowledge is categorized into one of five distinct buckets so assumptions never masquerade as facts:

1. **`facts`** — Automatically detected facts backed by at least one `Evidence` record (`kind`, `source`, optional `location`, `detail`, `confidence`, and `supportLevel: "full" | "basic"`).
2. **`decisions`** — Developer-approved Architecture Decision Records loaded from `.devcontext/decisions/`.
3. **`recommendations`** — Active rules from `src/rules/` tailored to detected technologies, labeled clearly as `advisory` or `automaticallyVerifiable`.
4. **`unknowns`** — Missing signals (no lockfile, no README, malformed `package.json`, deep non-JS/TS ecosystems) left explicitly unknown rather than guessed.
5. **`conflicts`** — Disagreements across manifests (e.g., multiple lockfiles, `packageManager` mismatch) or contradictory active rules.

## Determinism & Fingerprinting

- `stableStringify()` recursively sorts object keys and drops `undefined` fields so identical repository states produce byte-for-byte identical JSON.
- `repoFingerprint` hashes sorted `(relPath, sizeBytes, sha256)` entries excluding `.devcontext/context.json` and `.devcontext/config.yaml` to avoid self-referential hash cycles.
- `toolManagedTopDirs` (`.devcontext`, `.agents`, `.agent`, `.claude`, `.cursor`, `.github`) are excluded from `architecture.topLevelDirectories` so initializing adapters does not mutate the generated directory list and break idempotency.

## Schema Migration

`migrateContextPayload()` validates `schemaVersion` and applies sequential migration functions (currently v1 has no older versions). Unknown older or newer versions fail loudly with `UNSUPPORTED_CONTEXT_VERSION` rather than silently corrupting data.
