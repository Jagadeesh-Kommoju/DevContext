# Validation Results

**Last updated:** 2026-12-20

> **Honesty notice:** Controlled A/B AI-assistant task trials have **not** yet been conducted. Productivity improvements remain **unverified** until real trials following [evaluation-methodology.md](evaluation-methodology.md) are executed and recorded here.

---

## 1. Automated Deterministic Validation (Verified 2026-12-20, Windows 11 / Node v24.22.1)

- Test suite: **8/8 files, 43/43 tests passed** (`npm run test:coverage`).
- Critical core module line coverage: `config` 97.82%, `utils/secrets` 96.00%, `verification/drift` 95.48%, `core/service` 95.19%, `sync/engine` 92.85%, `adapters/managed-section` 92.30%, `memory/store` 91.96%. Overall: 86.17% lines, 85.84% statements, 83.78% functions, 72.48% branches.
- Injected drift detection recall (integration fixture): 12/12 injected drift codes detected (`STALE-CONTEXT`, `PACKAGE-MANAGER-CHANGED`, `REMOVED-DEP`, `MISSING-SCRIPT`, `MISSING-PATH`, `POSSIBLE-REMOVED-TECH`, `CROSS-FILE-PM`, `CROSS-FILE-TEST-RUNNER`, `ADR-MISSING-FILE`, `ADR-CONFIG-CONFLICT`, `SECRET-EXPOSED`, `MARKER-CONFLICT`); 0 false positives on negated mentions (`Do not use Prisma here.`).
- Security checks: 0 secret values leaked in drift findings or command output; malicious `postinstall`/`test` scripts never executed during scan; `verify` skips repo scripts unless `--execute` is passed; `npm audit --omit=dev` returned `0 vulnerabilities`.
- Benchmarks (`scripts/benchmark.mjs`, Ryzen 7 7840HS / 15.3 GB RAM / Node v24.22.1):
  - CLI `--version` cold start: median `288.07 ms` (min `279.97`, max `315.18`, n=5)
  - 1,000-file full scan: median `43.90 ms` (min `32.35`, max `54.21`, n=3)
  - 1,000-file incremental scan: median `42.20 ms` (min `35.18`, max `43.14`, n=3)
  - 10,000-file full scan: median `236.17 ms` (min `228.75`, max `257.27`, n=3, peak RSS `195.2 MB`)
  - 10,000-file incremental scan: median `240.49 ms` (min `233.68`, max `244.32`, n=3, peak RSS `195.2 MB`)
- Negative finding recorded: On synthetic plain `.ts` repos, incremental scan matched rather than beat full scan because `readdir`/`stat` dominates over hashing 3 manifest files while JSON cache validation adds minor overhead.

## 2. Controlled A/B Task Evaluation (Condition A vs. Condition B)

| Task  | Archetype       | `n` per Condition | Condition A (No DevContext) | Condition B (With DevContext) | Status                             |
| :---- | :-------------- | :---------------: | :-------------------------- | :---------------------------- | :--------------------------------- |
| T1–T6 | See methodology |         0         | Not run                     | Not run                       | Pending real user/assistant trials |
