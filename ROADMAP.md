# Roadmap

## Completed in `0.1.0` (Phases 0–5 Core Implementation)

- Ecosystem research, competitor analysis, naming collision verification
- Strict TypeScript 6 foundation, minimal 4-package runtime footprint
- Safe JS/TS repository scanner + honest basic detection for 9 additional ecosystems
- Epistemic context model + deterministic serialization + schema migration hooks
- 16-category rules engine with contradiction detection
- MADR-compatible project memory (ADRs)
- 6 AI assistant adapters with managed sections, atomic backups, and restore
- Deterministic context drift detection + opt-in verification runner
- Full CLI, JSON/CI modes, tests, benchmarks, CI workflows, documentation

## Near-Term (Before Public v1.0)

- Resolve final unscoped/scoped npm package name (avoiding `devcontext` / `devcontext-cli` collisions).
- Live IDE verification matrix runs inside current builds of Antigravity, Claude Code, Codex CLI, Cursor, and GitHub Copilot.
- Run controlled A/B task evaluations (`docs/research/evaluation-methodology.md`) and publish positive + negative results.
- Expand deep detectors for Python (`pyproject.toml`), Go (`go.mod`), and Rust (`Cargo.toml`).
- Optimize incremental scan cache (e.g., compact binary/flat format or skip cache load when manifest count is small).
- Push to GitHub and verify Ubuntu/macOS/Windows CI matrix runs.

## Deferred Until Core Is Validated

- VS Code extension
- Local web dashboard
- Optional MCP server (note collision with existing `aurda012/devcontext`)
- Optional local LLM semantic drift checks
- Team/enterprise policy synchronization
