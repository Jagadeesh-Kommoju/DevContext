# Implementation Plan — DevContext

**Last updated:** 2026-12-20

## Architecture & Module Map

Single-package TypeScript ESM project (`src/`) separating pure domain logic from I/O and CLI presentation:

- `src/utils/` — Filesystem safety (path containment, symlink loop/escape guard, atomic writes, bounded concurrency), secret redaction & sensitive-file denylist, deterministic JSON/YAML helpers, unified line diff, hashing, ANSI formatting (`NO_COLOR` / `--no-color` / TTY-aware), safe process spawning, logger.
- `src/config/` — Zod schemas & loader/saver for `.devcontext/config.yaml`, defaults, migration helpers.
- `src/scanner/` — `.gitignore` + `.devcontextignore` filtering, binary/oversized file skipping, cancellation (`AbortSignal`), incremental metadata+hash cache, directory walker.
- `src/detectors/` — Pure detector registry interface + JS/TS deep detectors (languages, frameworks, package managers, runtimes, deps, build tools, test frameworks, DB/ORM, deployment, Docker, CI/CD, AI instruction files, docs, monorepos, entry points, dev commands) + lightweight honest stub/manifest detectors for Python, Go, Java, Rust, PHP, Dart, Kotlin, Swift, C#/.NET.
- `src/context/` — Structured context model separating `facts`, `decisions`, `recommendations`, `unknowns`, `conflicts`; deterministic builder, serializer, schema migration, evidence traceability.
- `src/rules/` — 16-category built-in engineering rule packs, inheritance & override resolution (decisions > repo > dir > tech > defaults), advisory vs. verifiable separation, contradiction detector.
- `src/memory/` — Git-friendly `.devcontext/` project memory: MADR-compatible ADRs (`add`, `update`, `list`, `search`, `review`, `supersede`), conventions, knowledge entries, secret screening, untrusted-data framing.
- `src/adapters/` — Adapter interface (`detect`, `validate`, `render`, `preview`, `apply`, `compare`, `restore`), managed-section parser/merger, adapters for `agents-md`, `claude-code`, `antigravity`, `cursor`, `github-copilot`, `codex`, plus compatibility matrix metadata.
- `src/sync/` — Safe sync planner, conflict detector, atomic backup/restore manager (`.devcontext/backups/<timestamp>-<id>/` with SHA-256 manifest), idempotency verification.
- `src/verification/` — Drift detection engine (removed deps, missing scripts, package manager mismatch, framework changes, missing referenced dirs, ADR-config conflicts, cross-assistant contradictions, stale context hash) + verification runner (local deterministic checks + explicit opt-in repository commands) with honest status taxonomy (`PASS`, `FAIL`, `WARNING`, `SKIPPED`, `UNKNOWN`, `NOT_APPLICABLE`).
- `src/reporting/` — Concise human-readable text formatters, `--json` envelopes, CI summary formatter, `explain` formatter.
- `src/core/` — High-level orchestration services (`init`, `scan`, `status`, `generate`, `sync`, `check`, `verify`, `diff`, `doctor`, `explain`, `restore`) using explicit interfaces & DI.
- `src/cli/` — Commander.js CLI definition, global flags (`--dry-run`, `--json`, `--verbose`, `--quiet`, `--no-color`, `--config`, `--output`, `--ci`, `--offline`, `--yes`), exit codes, interactive prompt helper (zero extra deps, using `node:readline/promises` with non-TTY fallback).

## Exit Codes

- `0` — Success (no blocking errors or drift failures under current mode)
- `1` — Operational or validation error (invalid config, unsafe path, missing initialization, unexpected failure)
- `2` — Verification failure, blocking drift findings (e.g., `--ci` or `check`/`verify` with `FAIL`/high-severity drift), or unresolved conflicts
- `3` — Cancelled by user or aborted via signal

## Verification Gates

After core implementation:

1. `npm run typecheck` (`tsc --noEmit`)
2. `npm run lint` (`eslint .`)
3. `npm run format:check` (`prettier --check .`)
4. `npm run build` (`tsc -p tsconfig.build.json`)
5. `npm test` (`vitest run`) & `npm run test:coverage`
6. `node scripts/benchmark.mjs` (reproducible local benchmarks recorded verbatim)
7. `npm pack` + install tarball into isolated temp directory + invoke `devcontext` offline
8. `npm audit --omit=dev` & license inventory script
