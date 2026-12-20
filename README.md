# DevContext

## What Is the Idea?

Most engineering rules, AI instructions, and schema checks fail in one of two ways: they either **cry wolf on valid code** or **miss what actually breaks when code runs**.

**DevContext** tests one simple, practical idea:

> **Before trusting a check — or shipping an API change — replay small concrete examples against real code and show exactly what passes, what fails, and what stays silent.**

This repository contains two working local prototypes exploring that idea side by side:

### 1. Mistake-to-Check CLI (`src/`, `demo/`, `tests/`)

**Question:** _"After fixing a bug, can I trust a small check to catch it next time without interrupting correct work?"_

- **Example:** In a scheduling app, `0` minutes is a valid reminder delay.
  - Buggy: `const delay = settings.reminderMinutes || 15` (`0` silently becomes `15`!)
  - Fixed: `const delay = settings.reminderMinutes ?? 15` (`0` survives)
  - Valid near miss: `const title = settings.title || "Reminder"` (`""` _should_ become `"Reminder"` — so replacing every `||` with `??` would break valid code)
- **Workflow:** Compare before/after syntax in memory → replay against the fix, a distinct recurrence, near misses, comments/strings, exceptions, and a negative control → require interactive human TTY approval (bound to one project via HMAC-SHA256, expires in 90 days) → warn on scoped files → preview a short fixed-template AI summary (no raw source, comments, prose, or paths).
- **Zero model training, zero cloud, zero telemetry, 1 runtime dependency (`typescript@6.0.3`, 0 transitive deps).**

### 2. Frozen Client API Replay Experiment (`experiment/`, `harness/`, `evidence/`, `reports/`)

**Question:** _"If a backend adds an enum value like `TABLET`, what actually happens inside older client releases already shipped?"_

- We generated **real** Kotlin models using released `openapi-generator-cli` **`7.18.0`**, **`7.19.0`**, and **`7.23.0`** (verified against Maven Central SHA-1 digests) and replayed `GET /channel` payloads offline on OpenJDK 17 / Kotlin `2.0.21` / Jackson `2.18.3` / JUnit `5.11.4`.
- **What replay revealed that schema diff alone (`oasdiff`) could not:**
  - `oasdiff v1.46.0` correctly flagged `TABLET` as `error [response-property-enum-value-added]` — contract risk only.
  - `7.18.0` `ChannelType.decode("TABLET")` returned `null`, **but** `ChannelResponse` (non-nullable field) threw `MissingKotlinParameterException`.
  - `7.19.0` threw `IllegalArgumentException` (with outdated KDoc still claiming `null`).
  - `7.23.0` (PR `#23823`) kept `decode()` strict and added `decodeOrNull()`.
- All verdicts are explicit and never turn missing data into a pass: `NO_EVIDENCE`, `BASELINE_FAILURE`, `DECODE_FAILURE`, `MEANING_CHANGED`, `DECODED_ONLY`, `ACCEPTED_FOR_CASE`.

---

## Honest Status: What Works vs. What Is NOT Proven

| Area                                                             | Status             | Notes                                                                                        |
| :--------------------------------------------------------------- | :----------------- | :------------------------------------------------------------------------------------------- |
| TypeScript CLI (`src/`, `dist/cli.js`)                           | **Working**        | 11 commands, `20/20` Vitest tests, offline `npm run demo`, `0` audit vulns                   |
| OpenAPI Kotlin experiment (`experiment/`, `harness/`)            | **Working**        | Repeatable across 2 fresh `--offline` Gradle runs (`514.4 ms` / `506.8 ms`)                  |
| Verdict/schema/redaction validator (`scripts/test-verdicts.mjs`) | **Working**        | `5/5` tests passing                                                                          |
| Unseen synthetic corpus (`scripts/evaluate.mjs`)                 | **Synthetic only** | `TP=12, FP=0, TN=12, FN=0, skipped=1`; misses aliases/destructuring/bracket access by design |
| Real mobile device builds (Android/iOS)                          | **Not tested**     | Experiment runs on JVM only                                                                  |
| Real production outage replay (Level C)                          | **Pending**        | SDK candidates shortlisted (`hub4j/github-api#2026`, `#1891`)                                |
| User interviews / market demand                                  | **Unproven**       | `0` interviews conducted; standalone product decision is currently **HOLD**                  |
| Linux / macOS CI execution                                       | **Unrun remotely** | Workflow exists in `.github/workflows/ci.yml`; tested locally on Windows 11                  |

### When Simpler Existing Tools Are Already Better

- **For `delay = 0` bugs:** A plain **unit test** proves runtime behavior directly, and type-aware ESLint (`@typescript-eslint/prefer-nullish-coalescing` with `ignorePrimitives: { string: true, number: false }`) inspects real types repo-wide — stronger than syntax-only matching.
- **For API contract diffs:** **`oasdiff`** immediately catches added response enum values at PR time.
- **Where replay still adds something:** Showing exact release- and entry-point-specific behavior (e.g., `null` vs. `MissingKotlinParameterException` vs. `IllegalArgumentException`) when multiple shipped client versions coexist.

> **Naming & publishing notice:** Public npm names `devcontext` (`aurda012/devcontext`) and `devcontext-cli` are already taken as of 2026-12-20. This repo keeps `"private": true` in `package.json` pending ownership, name, license, and security review.

---

## Project Layout

| Path                      | Role                                                                                                                                                       |
| :------------------------ | :--------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/`                    | DevContext v0.1 CLI source (zero `child_process`, network, or `eval` in `dist/`)                                                                           |
| `demo/`                   | Disposable scheduling example (`before`, `after`, `recurrence`, near miss, exception, comments/strings, unrelated)                                         |
| `tests/`                  | Vitest suite (`demo-scheduling`, `replay-approval-storage`, `security-and-cli`, `cli-flows`)                                                               |
| `experiment/`, `harness/` | Frozen OpenAPI 3.0.3 specs, plans, payloads, and Kotlin/JUnit 5 Gradle harness                                                                             |
| `evidence/`, `reports/`   | Verified checksums, 2x offline observations, `manifest.json`, `results.json`, `decision.md`                                                                |
| `scripts/`                | `evaluate.mjs`, `check-licenses.mjs`, `acquire-tools.ps1`, `generate-clients.ps1`, `run-offline-twice.ps1`, `test-verdicts.mjs`, `validate-and-report.mjs` |
| `docs/`                   | `comparison.md`, `threat-model.md`, `validation-report.md`, `release-checklist.md`, `level-c-candidates.md`, `pilot.md`                                    |

---

## Quick Start (Windows PowerShell)

Requires **Node.js `>=22.12.0`** (22, 24, or 26 LTS). Optional `npm run v3:verify` also requires OpenJDK 17 and cached Gradle `8.12`.

```powershell
# 1. Install pinned dependencies once
npm install

# 2. Verify everything runnable on Node (typecheck, lint, format, build, tests, eval, licenses, v3 validator & report)
npm run verify:all

# 3. Run the bundled offline scheduling demo (temporary isolated state; no real approval granted)
npm run demo

# 4. Re-run the offline Kotlin/Gradle replay experiment (2x) + verdict tests + report
npm run v3:verify
```

On a fresh clone where `.tools/` and `generated/` do not exist yet:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\acquire-tools.ps1
powershell -ExecutionPolicy Bypass -File scripts\generate-clients.ps1
```

## CLI Commands (`node dist/cli.js`)

| Command                                                                     | Purpose                                                                                    |
| :-------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------- |
| `demo`                                                                      | Run bundled scheduling demo in isolated temp state                                         |
| `capture --before <f> --after <f> --scope <rel>`                            | Compare syntax in memory; store inactive proposal or advisory note                         |
| `replay <id> --before <f> --after <f>`                                      | Replay detector against before/after, recurrence, near misses & negative control           |
| `review <id>`                                                               | Interactive TTY approval (`APPROVE <id>@r<rev>`), `--dismiss`, or `--add-counterexample-*` |
| `check --file <rel> [--baseline <rel>] [--fail-on-match]`                   | Check selected file against approved non-expired lessons                                   |
| `context --file <rel>`                                                      | Preview fixed-template AI summary (no source, comments, prose, or paths)                   |
| `list` / `suspend <id>` / `revoke <id>` / `delete <id> \| --all` / `doctor` | Lifecycle management, health check, and cleanup                                            |

**Global flags:** `--project <dir>`, `--dry-run`, `--json`, `-h/--help`, `-v/--version`.  
**Exit codes:** `0` completed (including advisory warnings), `1` findings under `--fail-on-match`, `2` invalid usage, `3` incomplete check, failed replay, or safety/refusal error.

## Privacy, State & Manual Antigravity Use

- Analyzed projects stay **read-only**. State lives externally per user (`%LOCALAPPDATA%\DevContext` on Windows, `$XDG_DATA_HOME/devcontext` or `~/.local/share/devcontext` on Linux, `~/Library/Application Support/DevContext` on macOS, or explicit absolute `DEVCONTEXT_STATE_DIR`). Delete everything with `node dist/cli.js delete --all`.
- No automatic AI injection. For Google Antigravity (rules in `AGENTS.md` or `.agents/rules/*.md`, checked 2026-12-20 at https://antigravity.google/), run `node dist/cli.js context --project <dir> --file <rel>`, review it, and manually copy only the fixed-template bullet if desired (pasting into a hosted assistant crosses the offline boundary).

## Documentation

- [PROJECT_STATUS.md](PROJECT_STATUS.md) · [SECURITY.md](SECURITY.md) · [CONTRIBUTING.md](CONTRIBUTING.md) · [CHANGELOG.md](CHANGELOG.md)
- [docs/comparison.md](docs/comparison.md) · [docs/threat-model.md](docs/threat-model.md) · [docs/validation-report.md](docs/validation-report.md) · [docs/release-checklist.md](docs/release-checklist.md)
- [docs/level-c-candidates.md](docs/level-c-candidates.md) · [docs/pilot.md](docs/pilot.md) · [reports/decision.md](reports/decision.md)

## License

MIT — subject to ownership confirmation before public release.
