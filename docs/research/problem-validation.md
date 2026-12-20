# Problem Validation

**Date:** 2026-12-20  
**Status:** Qualitative problem framing backed by ecosystem evidence; quantitative user-study validation is **pending** (see [evaluation-methodology.md](evaluation-methodology.md) and [validation-results.md](validation-results.md)).

---

## 1. The Problem Statement

Developers using AI coding assistants increasingly rely on persistent instruction files (`AGENTS.md`, `CLAUDE.md`, `.agents/rules/*.md`, `.cursor/rules/*.mdc`, `.github/copilot-instructions.md`). In real repositories, four recurring failure modes undermine those files:

1. **Fragmentation across assistants:** Every assistant introduces different paths, frontmatter schemas, override files, and precedence rules. Teams either repeat themselves across multiple files or leave one assistant stale.
2. **Context drift:** Instruction files are plain Markdown prose. When packages change, scripts are renamed, package managers switch, or directories move, instructions silently lie to the AI assistant — producing broken commands, deprecated APIs, or architectural violations.
3. **Unverified facts and lost decisions:** Starters and hand-written files blend verified facts with guesses, outdated tutorials, or unrecorded architectural decisions. Assistants treat stale prose as ground truth.
4. **Unsafe synchronization:** Several existing sync tools overwrite target files or wipe skill directories without preview, managed sections, secret checks, or rollback backups — making developers hesitant to automate them.

## 2. Ecosystem Signals Supporting the Problem

- Official existence of **separate** open-source tool categories to cope with these pains:
  - Format sync tools (`rulesync`, `ruler`, `ai-rulez`, `packmind`, `dot-agents`) confirm fragmentation across assistants.
  - Deterministic drift checkers (`ctxharness`) confirm Markdown instruction rot in real CI workflows.
  - Standard convergence (`AGENTS.md` donated to Linux Foundation AAIF in Dec 2025) confirms persistent repo instructions are now core infrastructure, not a temporary prompt hack.
  - ADR standards (`MADR`) confirm teams need immutable decision records — yet they remain disconnected from AI assistant context files.
  - Official assistant docs (Claude Code recommending `<200` lines, Codex `32 KiB` default cap, Cursor `.mdc` vs `.md` quirks) confirm bloated or malformed files directly degrade assistant behavior.

## 3. Who Experiences This

| Persona                           | Primary Pain                                                                                                         | Frequency                        |
| :-------------------------------- | :------------------------------------------------------------------------------------------------------------------- | :------------------------------- |
| Individual / full-stack developer | Re-explaining tech stack, test commands, and conventions in new sessions or when switching assistants                | Every project / session          |
| Team / open-source maintainer     | Keeping contributor AI instructions aligned with `package.json`, CI, and conventions without clobbering custom edits | Every dependency/architecture PR |
| Architect / tech lead             | Preventing assistants from violating accepted architecture decisions or referencing removed tools                    | Ongoing across releases          |
| CI / DX engineer                  | Ensuring instruction files never break builds or leak secrets and verifying changes deterministically offline        | Every pull request               |

## 4. Assumptions & Unverified Hypotheses

We explicitly separate confirmed ecosystem facts from untested hypotheses:

- **Confirmed:** Multiple assistants use incompatible native formats while converging around `AGENTS.md` as a shared baseline.
- **Confirmed:** Context drift and destructive overwrites are publicly documented pain points in existing tool repos/docs.
- **Hypothesis (unverified):** Combining evidence-based scanning + safe sync + drift detection + ADRs + opt-in verification in one CLI delivers measurable reductions in AI correction turns compared to hand-written `AGENTS.md` alone.
- **Hypothesis (unverified):** Developers will adopt a dedicated `.devcontext/` directory in Git rather than keeping only `AGENTS.md`.
- **Risk:** If `.devcontext/` feels too heavy or noisy, developers will abandon it. Mitigation: keep generated files concise, avoid redundant duplication, and let `init` + `sync` deliver value in under 5 minutes with minimal prompts.

## 5. Success Criteria (Measurable)

1. Onboarding: A developer in a JS/TS repo can run `init` -> preview -> apply -> `check` in under 5 minutes without internet access or API keys.
2. Evidence traceability: 100% of automatically detected facts carry explicit source evidence (file path, config key, or inspected command output) and confidence level.
3. Safety: 0 secret values emitted in generated context/reports across defensive test fixtures; 0 lost bytes of user-authored text outside managed sections across repeated `sync` and `restore`.
4. Drift accuracy: Deterministically catches removed dependencies, missing scripts, package manager changes, missing referenced directories, ADR conflicts, and cross-file contradictions on fixture repos.
5. Performance targets (to be measured, not assumed): CLI startup <500 ms where practical; 1,000-file scan <3 s; 10,000-file scan <15 s; incremental scan measurably faster than full scan.
6. Validation study: Execute A/B comparison defined in [evaluation-methodology.md](evaluation-methodology.md) and record both positive and negative results before making productivity claims.
