# Rules Engine

The rules engine (`src/rules/`) evaluates built-in and repository-local engineering rule packs against detected repository facts.

## Priority Hierarchy (Highest to Lowest)

1. `decision` (5) — Explicit ADR-backed choices
2. `repository` (4) — Repository-wide custom rules in `.devcontext/rules/*.yaml|json`
3. `directory` (3) — Scoped custom rules declaring `scope`
4. `technology` (2) — Technology-specific built-in rules (e.g., TypeScript, React, Express, Prisma)
5. `default` (1) — Universal engineering baselines

## Categories (16)

`general`, `typescript`, `frontend`, `backend`, `mobile`, `api`, `database`, `performance`, `security`, `testing`, `accessibility`, `documentation`, `error-handling`, `observability`, `git`, `dependencies`.

## Advisory vs. Automatically Verifiable

Every rule explicitly sets `automaticallyVerifiable` and `advisoryOnly`. Documentation alone never counts as compliance. Verifiable rules cite exact checks (`tsconfig.json`, `package.json`, secret regex scan, lockfile consistency, opt-in script execution).

## Contradiction Detection

Rules may declare `conflictKey` and `stance` (for example, `ts-001` declares `conflictKey: "ts-strict-mode"`, `stance: "strict-on"`). If two active rules share a `conflictKey` with different stances, `evaluateRules()` reports a `RuleContradiction` surfaced in `devcontext rules conflicts`, `devcontext status`, and `context.json#conflicts`.
