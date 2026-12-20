# Contributing to DevContext

Thank you for helping keep DevContext small, honest, and safe.

## Local Setup

Requires **Node.js `>=22.12.0`** (22, 24, or 26 LTS).

```bash
npm install
npm run typecheck
npm run lint
npm run format:check
npm run build
npm run test:coverage
npm run eval:synthetic
npm run check:licenses
```

## Rules for Changes

- Keep runtime dependencies minimal and pinned exact (currently only `typescript@6.0.3`).
- Never introduce network calls, subprocess/shell execution, dynamic code evaluation, or arbitrary user regexes into `src/`.
- Never write into analyzed target projects.
- Do not store raw source code, diffs, transcripts, or secrets in state files.
- Never claim static syntax replay proves runtime correctness.
- Add failing-then-passing tests for every security, replay, or approval behavior change.
- Update `docs/validation-report.md` and `PROJECT_STATUS.md` when behavior or limits change.
