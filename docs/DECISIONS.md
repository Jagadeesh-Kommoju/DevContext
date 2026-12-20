# Architecture Decision Log — DevContext

Decisions made during design and implementation of DevContext itself. Uses a lightweight ADR format.

---

## ADR-0001: Keep Working Name "DevContext" with `"private": true` Until Name Resolution

- **Date:** 2026-12-20
- **Status:** Accepted
- **Context:** `npm view` verified that `devcontext@1.0.7` (`aurda012/devcontext`, MIT) and `devcontext-cli@1.3.10` (MIT) are already published on npm. Multiple GitHub repos also use the name.
- **Decision:** Retain "DevContext" as the working product name and CLI binary name locally, set `"private": true` in `package.json` to prevent accidental publication over an existing package, and document candidate unscoped/scoped renaming options (`ctxdrift`, `context-drift`, `agentctx`, or a maintainer-owned npm scope) before any public release.
- **Alternatives considered:**
  - Silently renaming the entire product without user approval (violates specification continuity).
  - Leaving `"private": false` with `"name": "devcontext"` (risks accidental publish conflict and misleads release automation).
- **Consequences:** Local `npm pack` and local tarball install still work cleanly; public npm publish is intentionally blocked until ownership/naming is confirmed.

## ADR-0002: Use `npm` (Lockfile v3) Instead of `pnpm` in This Repository

- **Date:** 2026-12-20
- **Status:** Accepted (Reversible)
- **Context:** The specification recommends `pnpm` and asks to evaluate tooling against current compatibility and maintainability. On this Windows host, the global `pnpm.cmd` shim failed (`The system cannot find the path specified`), while `npm 11.19.1` is bundled with Node 24 LTS.
- **Decision:** Use `npm` with `package-lock.json` for local development and CI reliability; avoid npm-only script quirks so migrating to `pnpm` later remains trivial.
- **Alternatives considered:** Modifying global `AppData` pnpm binaries (out of scope and brittle on user machines).
- **Consequences:** Zero extra package-manager bootstrap step on Windows/Linux/macOS; slightly slower installs and more disk usage than `pnpm` content-addressable store.

## ADR-0003: Select TypeScript `6.0.x` (Not `7.1.x`) for Tooling Compatibility

- **Date:** 2026-12-20
- **Status:** Accepted (Revisit when `typescript-eslint` supports TS 7.x)
- **Context:** TypeScript `7.1.2` is the native Go rewrite, but `typescript-eslint@8.76.0` requires peer dependency `"typescript": ">=4.8.4 <6.1.0"`.
- **Decision:** Pin `typescript` to `^6.0.3` and build directly with `tsc` (`tsconfig.build.json`) without bundlers.
- **Alternatives considered:** Dual-alias workaround (`@typescript/typescript6` + `@typescript/native`) adds installation complexity and confusion for open-source contributors.
- **Consequences:** Zero peer-dependency warnings, strict type-aware ESLint 10 support, fast compile with simple debugging and clean stack traces.

## ADR-0004: Minimal Runtime Dependencies (4 Packages)

- **Date:** 2026-12-20
- **Status:** Accepted
- **Context:** Security, supply-chain risk, startup latency, and offline install size all degrade with heavy dependency trees.
- **Decision:** Runtime dependencies are strictly `commander` (MIT), `zod` (MIT), `yaml` (ISC), and `ignore` (MIT). Implement ANSI color handling, unified line diffing, hashing, atomic writes, backup/restore, interactive prompts, and safe process spawning with Node.js built-ins.
- **Consequences:** Tiny install footprint, minimal licensing burden, fast startup, small attack surface; slightly more owned utility code (covered directly by unit tests).

## ADR-0005: Shared `AGENTS.md` + Thin Native Adapters with Managed Sections

- **Date:** 2026-12-20
- **Status:** Accepted
- **Context:** Duplicating full project context into 5+ files causes bloat and intra-repo drift, while symlinks fail on unprivileged Windows hosts and cannot express tool-specific frontmatter (`.mdc`, `.instructions.md`, `.claude/rules/` `paths:`).
- **Decision:** Generate one rich, concise `AGENTS.md` (canonical cross-assistant baseline) and thin format-specific adapter files wrapped in explicit markers (`<!-- devcontext:start id="..." -->` / `<!-- devcontext:end id="..." -->`). Never overwrite content outside managed markers; create SHA-256-verified backups before writes.
- **Consequences:** Cross-platform safe (no symlinks required), preserves developer prose, minimizes token duplication, and supports deterministic restore.

## ADR-0006: Fail-Closed Security for Scanning, Repo Commands, and Untrusted Content

- **Date:** 2026-12-20
- **Status:** Accepted
- **Context:** Developer repositories can contain secrets, malicious scripts, symlinks pointing outside the repo, prompt-injection text inside docs/comments, or malformed configs.
- **Decision:**
  - Scanner never executes repository code, never reads secret files/values (`.env*`, private keys, credential stores), skips binaries and oversized files, and rejects symlinks escaping the repo root or looping.
  - Repository-defined commands in `verify` require explicit opt-in (`--run-commands` / `--execute`), print the exact command before execution, enforce cwd containment, timeouts, and output caps.
  - Existing instruction text and repository files are treated strictly as untrusted data and never override core rules or emit secrets.
- **Consequences:** Some checks report `SKIPPED` or `UNKNOWN` instead of auto-running scripts — explicitly prioritizing safety and truthfulness over convenience.

## ADR-0007: Support Node.js `>=22.12.0` (Active/Maintenance LTS)

- **Date:** 2026-12-20
- **Status:** Accepted
- **Context:** Node 20 reached EOL on 2026-04-30; `commander@15.1.0` specifies `engines.node: ">=22.12.0"`. Node 22, 24, and 26 are the supported LTS lines.
- **Decision:** Set `engines.node: ">=22.12.0"` and configure CI matrix for Node 22, 24, and 26 across Ubuntu, Windows, and macOS.
- **Consequences:** Matches upstream ecosystem support without carrying EOL Node 20 compatibility hacks.
