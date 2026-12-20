# Changelog

## [0.1.0] — 2026-12-20 (v2 Narrow Prototype — Private)

### Changed / Pivoted

- Refocused DevContext around a single verifiable workflow: before/after TypeScript fix → redacted preview → replay with near misses & negative control → interactive TTY approval bound via HMAC-SHA256 → scoped warning check → fixed-template prompt-safe summary.
- Preserved prior broader v1 prototype under `archive/v1/`.
- Reduced runtime dependencies to a single pinned package (`typescript@6.0.3`, Apache-2.0, 0 transitive deps).

### Added

- Bundled scheduling demo (`demo/`) with table-driven behavioral unit tests and advisory fallback example.
- Strict bundled AST parser (`ts.createSourceFile` only, 50k node cap, coverage warnings for aliases/shadowing/destructuring/bracket access/parse diagnostics).
- Per-user external state store with exclusive lockfile, atomic writes, strict own-property schema validation, HMAC project identity binding, 90-day expiry, and complete delete (`delete --all`).
- CLI commands: `demo`, `capture`, `replay`, `review`, `check`, `context`, `list`, `suspend`, `revoke`, `delete`, `doctor` with exit codes `0`/`1`/`2`/`3`.
- Security policy (`SECURITY.md`), threat model (`docs/threat-model.md`), comparison notes (`docs/comparison.md`), unseen synthetic evaluation (`scripts/evaluate.mjs`), validation report (`docs/validation-report.md`), and release checklist (`docs/release-checklist.md`).
