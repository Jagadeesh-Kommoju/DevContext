# Privacy Guarantees & Limits

**Last updated:** 2026-12-20

## Guarantees

1. **Local-only execution:** All scanning, detection, drift checking, rule evaluation, ADR management, rendering, diffing, backups, and verification run 100% locally on your machine or CI runner.
2. **Zero telemetry:** DevContext collects no analytics, crash reports, usage metrics, or device identifiers.
3. **Zero cloud / account requirements:** No API keys, no registration, no database server, no internet connection required after installation.
4. **No secret reads during scanning:** Known credential files (`.env`, `.env.*` except `.env.example`/`.sample`/`.template`/`.dist`, `*.pem`, `*.key`, `.npmrc`, `.aws/*`, `.ssh/*`, `credentials.json`, `service-account*.json`, etc.) are skipped before opening.
5. **Redacted diagnostics:** Command outputs and secret drift findings never echo matched secret values.

## What DevContext Stores on Disk (Inside Your Repository)

- `.devcontext/config.yaml` — Tool settings, enabled adapters, rule overrides.
- `.devcontext/context.json` — Deterministic snapshot of detected stack, commands, evidence, decisions, recommendations, unknowns, conflicts, and manifest dependency versions.
- `.devcontext/decisions/*.md` — Developer-authored Architecture Decision Records.
- `.devcontext/conventions/*.md`, `.devcontext/knowledge/*.md` — Optional developer-authored notes.
- `.devcontext/backups/` — Pre-sync backups (recommended in `.gitignore`; contains copies of previously managed instruction files).
- `.devcontext/cache/scan-cache.json` — File metadata (`sizeBytes`, `mtimeMs`, extension, SHA-256 of tracked manifest/instruction files only; recommended in `.gitignore`).

## Honest Limitations

- Secret regexes cannot detect every proprietary token format or high-entropy custom password. Review generated diffs (`devcontext diff` / `devcontext sync --dry-run`) before committing.
- File paths, package names, and ADR titles you place inside `AGENTS.md` or `.devcontext/context.json` become visible to whichever AI assistant reads those files and to anyone with repository access.
