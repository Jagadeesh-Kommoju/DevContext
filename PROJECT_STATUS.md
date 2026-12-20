# Project Status

**Updated:** 2026-12-20  
**Scope:** DevContext v0.1 prototype (single-question workflow: _after fixing a mistake, can I trust a small check to catch it next time without interrupting correct work?_).  
**Previous work:** Initial broader v1 prototype preserved intact under `archive/v1/`.

## Verified Work (Windows 11 / Node v24.22.1)

- [x] Research comparison saved in `docs/comparison.md` (Instinct, `agente-que-aprende`, Raphael, ESLint, regression unit test, plus npm name check).
- [x] Bundled disposable scheduling demo (`demo/`) + table-driven behavioral unit tests for `0`, `5`, `null`, `undefined`, and `""`.
- [x] Strict v2 modules separated cleanly: `types`, `security`, `schema`, `parsing`, `detectors`, `comparison`, `replay`, `approval`, `storage`, `checking`, `rendering`, `cli`.
- [x] Single runtime dependency: `typescript@6.0.3` (Apache-2.0, 0 transitive deps). Zero `child_process`, network, `eval`, or target-project compiler loading verified statically across `dist/*.js`.
- [x] `npm run typecheck`, `npm run lint`, `npm run build`, `npm run test:coverage` (4 files, 20/20 tests passing), `npm run eval:synthetic`, `npm run check:licenses`, `npm audit --omit=dev` (0 vulnerabilities).

## Failures / Pending Items / Open Decisions

- **Name collision:** `devcontext` and `devcontext-cli` are already published on npm; package remains `"private": true`.
- **`agente-que-aprende` primary repo URL:** Not uniquely located via web search; marked unknown in `docs/comparison.md`.
- **Cross-platform CI:** Linux and macOS have not been executed locally; GitHub Actions workflow prepared in `.github/workflows/ci.yml` (commit SHA pinning pending before public CI).
- **Windows ACL tightening & `O_NOFOLLOW`:** Documented as platform gaps in `SECURITY.md` and `docs/threat-model.md`.
- **Maintainer pilot:** Not executed yet; novelty and demand remain unproven.

## Next Command

```bash
npm run demo
```
