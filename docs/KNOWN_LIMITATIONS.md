# Known Limitations

**Last updated:** 2026-12-20

This document tracks honest boundaries, partial support, and unverified areas. Never claim these as resolved until backed by code and passing tests.

1. **Working name collision:** The npm package names `devcontext` and `devcontext-cli` are already taken by unrelated MIT projects. Do not publish publicly under either name.
2. **Deep static analysis scope:** Deep AST-free detection targets JavaScript and TypeScript projects first. Non-JS/TS languages (Python, Go, Java, Rust, PHP, Dart, Kotlin, Swift, C#/.NET) use honest manifest/file-based detection only and report deeper framework/tooling details as `unknown` or unsupported rather than guessing.
3. **No semantic / LLM-based analysis:** DevContext uses deterministic parsing and pattern checks by design. It does not understand undocumented business logic, subtle semantic contradictions written in arbitrary natural language, or implicit runtime conventions not represented in files/configs/ADRs.
4. **Assistant format drift:** External AI assistants update rule paths and frontmatter schemas frequently. Adapter specifications reflect official docs checked on 2026-12-20 and have **not** been tested live inside paid/proprietary desktop builds of Cursor, Claude Code, Codex CLI, or GitHub Copilot during automated testing.
5. **Cross-platform CI unexecuted remotely:** This project has not been pushed to GitHub; Linux and macOS CI workflows are authored and ready, while actual runtime verification in this session occurs on Windows only.
6. **Empirical productivity study pending:** No controlled A/B developer/AI task study has been executed yet (`docs/research/validation-results.md`).
7. **Package manager choice:** Repository uses `npm` lockfile v3 rather than `pnpm` due to a broken global `pnpm` shim on the initial development machine (see ADR-0002).
8. **Shell command execution limits:** When a user explicitly opts into running repo-defined commands via `devcontext verify --execute`, commands are parsed safely (or executed via `cmd.exe /d /s /c` on Windows with strict argument allowlists) after displaying the exact command. Complex compound shell pipelines may require manual execution.
9. **Incremental scan parity on plain source trees:** Measured benchmarks on Windows/Node 24 (`scripts/benchmark.mjs`) show 10,000-file full scans (~236 ms) and incremental scans (~240 ms) perform similarly when only manifests/instruction files are hashed, because directory traversal + `fs.stat` dominate while loading/validating the JSON cache offsets small hashing savings.
