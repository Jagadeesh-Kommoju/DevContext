# Adapter System

The adapter system (`src/adapters/`) maintains cross-assistant instruction compatibility without duplicating full project context across files or relying on brittle symlinks.

## Lifecycle Interface

Every `AssistantAdapter` supports:

- `detect(repoRoot)` — Discovers existing native files and checks for DevContext managed sections.
- `validate(repoRoot)` — Checks managed-section marker integrity and assistant-specific constraints (e.g., Codex `32 KiB` default cap, Claude `<200` line guidance, Cursor `.md` vs `.mdc` warning, `AGENTS.override.md` shadowing notice).
- `render(context, allEnabledAdapters)` — Pure function returning target file payloads.
- `preview(repoRoot, context, allEnabledAdapters, policy)` — Merges into existing content and computes unified diffs without writing.
- `compare(...)` — Compares disk state against freshly rendered state.
- `apply(...)` — Delegates through `executeSync()` for secret screening, backups, and atomic writes.
- `restore(repoRoot, backupId)` — Restores from SHA-256-verified backup snapshots.

## Managed Sections

```markdown
<!-- devcontext:start id="agents-md" -->

...managed content...
<!-- devcontext:end id="agents-md" -->
```

- Text **above** and **below** markers is preserved verbatim.
- YAML frontmatter (`.mdc`, `.claude/rules/*.md`, `.instructions.md`) is preserved intact.
- Duplicate, reversed, or unclosed markers fail closed with `action: "conflict"`.

## Built-in Compatibility Matrix (Docs Checked 2026-12-20)

| Adapter ID       | Target File(s)                                       | Strategy                                                      | Live IDE Verified                |
| :--------------- | :--------------------------------------------------- | :------------------------------------------------------------ | :------------------------------- |
| `agents-md`      | `AGENTS.md`                                          | Canonical concise baseline (<28 KiB cap)                      | No (schema/unit/E2E tested only) |
| `claude-code`    | `CLAUDE.md`                                          | Thin pointer referencing `@AGENTS.md`                         | No (schema/unit/E2E tested only) |
| `antigravity`    | `.agents/rules/devcontext.md`                        | Thin workspace rule referencing `AGENTS.md`                   | No (schema/unit/E2E tested only) |
| `cursor`         | `.cursor/rules/devcontext.mdc`                       | `.mdc` with `alwaysApply: true` frontmatter                   | No (schema/unit/E2E tested only) |
| `github-copilot` | `.github/copilot-instructions.md`                    | Thin pointer referencing `AGENTS.md`                          | No (schema/unit/E2E tested only) |
| `codex`          | `AGENTS.md` (reused; validates `AGENTS.override.md`) | Avoids duplicating `AGENTS.md` when shared adapter is enabled | No (schema/unit/E2E tested only) |
