# Project Status

**Updated:** 2026-12-20  
**Layout:** Cleaned single flattened root repository (unwanted `archive/v1/`, duplicate `STATUS.md`, and stale v1 doc files removed; earlier revisions remain in Git history if needed).

## Verified Status (Windows 11 / Node `v24.22.1` / OpenJDK `17.0.21.1`)

- [x] **DevContext CLI (`src/`, `demo/`, `tests/`):** Single runtime dep `typescript@6.0.3` (Apache-2.0, `0` transitive deps). `typecheck`, `lint`, `format:check`, `build`, `test:coverage` (`20/20`), `eval:synthetic`, `check:licenses`, `npm audit --omit=dev` (0 vulnerabilities), and `npm run demo` pass.
- [x] **Level A — Upstream OpenAPI Generator Reproduction (`7.18.0`, `7.19.0`, `7.23.0`):** Demonstrated & repeatable across 2 fresh `--offline` Gradle runs (`run1=514.4 ms`, `run2=506.8 ms`). Plan SHA-256 `9529ab7af817ab24c5abef0904e153da9c3f24ea4baf45246c009e9272d6435e`, predictions SHA-256 `b2600156a634b2869c776d0737e7be2767457a4f96ccbc792f629b8674b0f497`.
- [x] **Level B — Controlled `GET /channel` Experiment (Synthetic):** Demonstrated (`52` rows; revealed `7.18.0` `jackson-response-model` throws `MissingKotlinParameterException` on `TABLET` while standalone `jackson-enum` and `direct-decode` return `null`).
- [x] **Alternatives Comparison:** `oasdiff v1.46.0` (SHA-256 verified) flagged `response-property-enum-value-added` (`error`); minimal JUnit test matches replay evidence; historical CI & Pact Broker unavailable locally.
- [x] **Verdict/Schema/Redaction Tests (`scripts/test-verdicts.mjs`):** `5/5` passing; wired into root `npm run verify:all`.

## Open Items / Honest Product Decision

- **Level C field pilot:** Pending (`docs/level-c-candidates.md` lists `hub4j/github-api#2026`, `#1891`; `0` interviews conducted).
- **npm name collision:** `devcontext` and `devcontext-cli` are already taken; package stays `"private": true`.
- **Unverified platforms & gaps:** Linux/macOS CI not yet run remotely; OS-level network denial and container sandboxing not enforced locally.
- **Product decision:** **HOLD** on standalone product expansion until a real missed production regression, two independent team pilots, and `<30 min` second-release onboarding are verified.

## Next Command

```powershell
npm run verify:all
```
