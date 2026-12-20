# Architecture Overview

DevContext is structured as a single-package TypeScript ESM application with strict separation between pure domain logic, filesystem/process I/O, assistant-specific adapters, and CLI presentation.

```mermaid
flowchart LR
  CLI["src/cli/ (Commander.js)"] --> Core["src/core/ (DevContextService)"]
  Core --> Config["src/config/ (Zod v4 YAML/JSON)"]
  Core --> Scanner["src/scanner/ (Ignore, Safe Walk, Cache)"]
  Scanner --> Detectors["src/detectors/ (JS/TS Deep + Basic Plugins)"]
  Core --> Memory["src/memory/ (MADR ADRs & Notes)"]
  Core --> Rules["src/rules/ (16 Categories + Conflicts)"]
  Detectors --> Context["src/context/ (Epistemic Context Model)"]
  Memory --> Context
  Rules --> Context
  Context --> Adapters["src/adapters/ (Managed Sections)"]
  Adapters --> Sync["src/sync/ (Diff, Backup, Atomic Write)"]
  Context --> Verify["src/verification/ (Drift + Opt-in Runner)"]
  Adapters --> Verify
  Core --> Reporting["src/reporting/ (Accessible Text & JSON)"]
  Scanner -.-> Utils["src/utils/ (FS Safety, Secrets, Hash, Diff, Process)"]
  Sync -.-> Utils
  Verify -.-> Utils
```

## Module Responsibilities

| Module              | Purity / I/O                   | Responsibility                                                                                                                                                        |
| :------------------ | :----------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/utils/`        | Mixed                          | Path containment, symlink guards, atomic writes, secret detection/redaction, hashing, LCS unified diff, ANSI theme, safe process runner.                              |
| `src/config/`       | Pure schema + FS load/save     | `.devcontext/config.yaml` validation (Zod v4), safe YAML parsing (`maxAliasCount: 25`, `uniqueKeys: true`).                                                           |
| `src/scanner/`      | FS I/O                         | Respects `.gitignore` & `.devcontextignore`, skips excluded dirs/binaries/oversized/sensitive files/symlinks, incremental metadata cache, `AbortSignal` cancellation. |
| `src/detectors/`    | Pure + bounded reads           | Deep JS/TS/Node detectors + honest basic manifest detectors for 9 additional ecosystems + `DetectorPlugin` interface.                                                 |
| `src/context/`      | Pure builder + storage         | Epistemic model separating facts, decisions, recommendations, unknowns, conflicts; deterministic JSON + schema migrations.                                            |
| `src/rules/`        | Pure evaluator + loader        | 16-category built-in packs, priority inheritance (`decision > repository > directory > technology > default`), contradiction detection.                               |
| `src/memory/`       | Pure render/parse + store      | MADR-compatible ADRs with secret blocking and superseding links.                                                                                                      |
| `src/adapters/`     | Pure render/merge + FS preview | Managed-section engine + 6 adapters (`agents-md`, `claude-code`, `antigravity`, `cursor`, `github-copilot`, `codex`).                                                 |
| `src/sync/`         | FS I/O                         | Dry-run planning, secret screening, SHA-256-verified backups, atomic writes, checksum-checked restore.                                                                |
| `src/verification/` | Pure checks + opt-in spawn     | Deterministic drift detection + verification report with `PASS`/`FAIL`/`WARNING`/`SKIPPED`/`UNKNOWN`/`NOT_APPLICABLE`.                                                |
| `src/reporting/`    | Pure                           | Human-readable non-color-dependent text formatters and canonical JSON output.                                                                                         |
| `src/core/`         | Orchestration                  | `DevContextService` coordinating all modules via dependency injection (`DevContextDeps`).                                                                             |
| `src/cli/`          | Presentation                   | Commander.js commands, global flags, interactive TTY onboarding prompt, documented exit codes (`0`/`1`/`2`/`3`).                                                      |
