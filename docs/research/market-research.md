# Market Research — AI Development Context Management

**Research date:** 2026-12-20  
**Product working name:** DevContext  
**Scope:** Ecosystem survey of AI coding assistant instruction standards, context synchronization tools, drift detectors, ADR practices, and package name availability.

---

## 1. Ecosystem Landscape (2025–2026)

AI coding assistants now rely heavily on repository-level persistent instruction files rather than relying solely on repeated chat prompts. Across 2025 and 2026, two major standardization milestones shaped the ecosystem:

1. **Linux Foundation Agentic AI Foundation (AAIF) — December 2025:**  
   OpenAI, Anthropic, and industry partners donated **`AGENTS.md`** and the **Model Context Protocol (MCP)** (alongside _goose_) to the newly formed Agentic AI Foundation under the Linux Foundation, establishing vendor-neutral governance for static agent instructions (`AGENTS.md`) and dynamic runtime tool/data connectivity (MCP).
   - Sources: https://www.linuxfoundation.org/ (press release indexed via search 2026-12-20), https://agents.md/, https://openai.com/, https://modelcontextprotocol.io/
2. **Convergence on `AGENTS.md` alongside assistant-specific extensions:**  
   Most major assistants now read `AGENTS.md` in addition to their native rule formats that add richer activation controls (path globs, always-apply flags, modular topic files, local personal overrides).

### Instruction Format Matrix (Verified via Official Documentation Search, 2026-12-20)

| Assistant / Standard   | Primary File(s)                                                                              | Modular / Path-Scoped Files                                                   | Override / Local File                               | Key Official Behavior                                                                                                                                                                                    |
| :--------------------- | :------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------- | :-------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **AGENTS.md standard** | `AGENTS.md`                                                                                  | Nested `AGENTS.md` in subdirectories                                          | None defined in core spec                           | Plain Markdown, no required schema or frontmatter; closest directory takes precedence; user prompts override. (Source: https://agents.md/)                                                               |
| **Google Antigravity** | `<dir>/AGENTS.md` or `<dir>/GEMINI.md`, `<dir>/.agents/AGENTS.md`, `<dir>/.agents/GEMINI.md` | `<dir>/.agents/rules/*.md` (legacy compat: `<dir>/.agent/rules/*.md`)         | User chat prompts                                   | Cumulative rules scanned up to repo root; skills live separately in `.agents/skills/`. (Source: https://antigravity.google/)                                                                             |
| **Claude Code**        | `CLAUDE.md`, subdirectory `CLAUDE.md`                                                        | `.claude/rules/*.md` (YAML frontmatter `paths:` list for path-scoped loading) | `CLAUDE.local.md` (gitignored)                      | Keep root `CLAUDE.md` concise (<200 lines recommended); unscoped `.claude/rules/` load at session start; path-scoped load dynamically. (Source: https://claude.com/)                                     |
| **OpenAI Codex CLI**   | `AGENTS.md` (global `~/.codex/AGENTS.md`, root, nested)                                      | Subdirectory `AGENTS.md`                                                      | `AGENTS.override.md` (per directory level & global) | Reads `AGENTS.override.md` instead of `AGENTS.md` at a given level; project docs capped (default ~32 KiB `project_doc_max_bytes`); requires restart to reload. (Sources: https://agents.md/, Codex docs) |
| **Cursor**             | `AGENTS.md` (and legacy `.cursorrules`)                                                      | `.cursor/rules/*.mdc` (frontmatter: `description`, `globs`, `alwaysApply`)    | User Rules in settings; Team Rules                  | `.mdc` extension required in `.cursor/rules/` (plain `.md` ignored there); precedence: Team > Project `.mdc` > `AGENTS.md` > User.                                                                       |
| **GitHub Copilot**     | `.github/copilot-instructions.md` (also discovers `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`)     | `.github/instructions/**/*.instructions.md` (frontmatter: `applyTo`)          | Personal user instructions                          | Precedence on GitHub.com chat: Personal > Path-specific > Repo-wide > Agent (`AGENTS.md`/`CLAUDE.md`) > Org. (Source: GitHub Docs)                                                                       |

> **Research caveat:** Exact URL redirect targets from search results are summarized at domain level where search returned Google grounding redirect links. Verify exact upstream URLs and current frontmatter edge cases whenever updating adapters against newer assistant releases.

---

## 2. Adjacent Ecosystem Layers

1. **Static instruction sync tools** (`rulesync`, `ruler`, `ai-rulez`, `dot-agents`, `packmind`): Centralize prose rules in a single folder and emit tool-specific files. Most assume the user authors rules manually and do not perform evidence-based repository scanning or drift checking against real configs.
2. **Codebase packers for LLMs** (`repomix`): Bundle source code into XML/Markdown/JSON with token counts and Secretlint filtering. Solves ad-hoc prompt context packing rather than persistent instruction lifecycle, ADRs, or drift detection.
3. **Deterministic instruction drift checkers** (`ctxharness`): Compare AI instruction files against real files/scripts in CI without calling an LLM. Validates the market demand for non-LLM, deterministic context verification.
4. **Architecture Decision Records** (`MADR`, `adr-tools`): Capture engineering decisions in Git-tracked Markdown. Historically decoupled from AI coding assistant instruction generation and verification.
5. **Model Context Protocol (MCP)**: Major `2026-07-28` specification update moved MCP toward a stateless request/response core with HTTP header routing (`Mcp-Method`, `Mcp-Name`), cacheable lists, and Multi Round-Trip Requests (MRTR). Complements static context files: static context files exist in-repo with zero running server, while MCP serves dynamic runtime tools/data. (Source: https://modelcontextprotocol.io/)

---

## 3. Runtime & Toolchain Landscape (Verified 2026-12-20)

- **Node.js LTS schedule:** Node 20 reached EOL on April 30, 2026. Active/Maintenance LTS versions are Node 22 (EOL April 30, 2027), Node 24 (EOL April 30, 2028), and Node 26 (Active LTS since October 28, 2026, EOL April 30, 2029).
- **TypeScript 7.x compatibility note:** TypeScript `7.1.2` is published on npm (native Go-based rewrite), but `typescript-eslint@8.76.0` specifies peer dependency `"typescript": ">=4.8.4 <6.1.0"`. Selecting `typescript@6.0.3` avoids peer conflicts and alias workarounds while keeping strict typing and full ESLint 10 integration.

---

## 4. Working Name Availability Check ("DevContext")

Checked on **2026-12-20** via direct `npm view` queries and web search.

> **Important finding:** The working name **`DevContext` is NOT available as an unscoped npm package name**, and multiple active GitHub projects and a hosted product already use similar names.

| Name / Registry               | Status                                   | Observed Existing Project                                                                                                          |
| :---------------------------- | :--------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------- |
| npm: `devcontext`             | **TAKEN**                                | `devcontext@1.0.7` (MIT), MCP server with `bin: devcontext`, repo `https://github.com/aurda012/devcontext` (maintainer `aurda012`) |
| npm: `devcontext-cli`         | **TAKEN**                                | `devcontext-cli@1.3.10` (MIT), Claude Code session-hooks CLI (Portuguese description referencing DevContext)                       |
| GitHub: `aiurda/devcontext`   | **EXISTS**                               | MCP server for continuous project-centric context awareness                                                                        |
| GitHub: `IAmUnbounded/devctx` | **EXISTS**                               | CLI tool (`devctx`) for cross-agent session handoff                                                                                |
| Web: `devcontext.com.br`      | **EXISTS**                               | Hosted/web product referencing persistent AI project memory                                                                        |
| npm: `ctxdrift`               | **404 (not published as of 2026-12-20)** | Candidate alternative; GitHub & trademark checks still required                                                                    |
| npm: `context-drift`          | **404 (not published as of 2026-12-20)** | Candidate alternative; GitHub & trademark checks still required                                                                    |
| npm: `agentctx`               | **404 (not published as of 2026-12-20)** | Candidate alternative; GitHub & trademark checks still required                                                                    |

**Trademark note:** No formal USPTO/EUIPO trademark clearance search was performed. "DevContext" is a descriptive compound term, so trademark risk should be assessed before commercial branding or public release.

**Action taken in this repository:** Keep "DevContext" as the internal working name per specification, set `"private": true` in `package.json` to prevent accidental publishing over the existing `devcontext` npm package, and require explicit selection of an available scoped or unique package name before any public npm release.

---

## 5. Research Limitations

- Download counts, GitHub star counts, and commercial pricing figures were **not** retrieved or recorded because they were not directly verified in official API responses.
- Official doc checks relied on search summaries dated 2026-12-20 rather than direct interactive browser inspection of every documentation page.
- No live user interviews or quantitative market-size surveys were conducted.
