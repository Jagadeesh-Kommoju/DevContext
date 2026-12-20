# DevContext _(working name — v0.1 private prototype)_

> **The question this tool helps answer:**  
> _"After fixing this mistake, can I trust a small check to catch it next time without interrupting correct work?"_

DevContext is an **offline-by-design, single-runtime-dependency (`typescript@6.0.3`, 0 transitive deps)** CLI prototype. It lets a maintainer compare a small before/after TypeScript fix, replay a proposed scoped detector against independent near misses and a negative control, interactively approve it in a TTY (bound with HMAC-SHA256 to one physical project and expiring after 90 days), check changed files in read-only mode, and preview a fixed-template, prompt-safe summary.

> **Pre-release notice:** Public npm names `devcontext` (`aurda012/devcontext`) and `devcontext-cli` are already taken as of 2026-12-20. Package stays `"private": true` pending ownership, license, name, and security review. Novelty and demand are **unproven**. Prior v1 prototype files are preserved under `archive/v1/`.

---

## Five-Minute Walkthrough (Offline, Bundled Demo)

Requires **Node.js `>=22.12.0`** (22, 24, or 26 LTS). No external downloads after installing local dependencies.

```bash
npm install
npm run build
npm run demo
```

What `devcontext demo` does (in an isolated temp state dir — **no real approval granted**):

1. Parses `demo/before/scheduler.ts` (`settings.reminderMinutes || 15`) and `demo/after/scheduler.ts` (`settings.reminderMinutes ?? 15`) with the bundled TypeScript syntax parser (`ts.createSourceFile` only — target config/code is never loaded or executed).
2. Prints a redacted structural preview and explains why replacing every `||` breaks `settings.title || "Reminder"`.
3. Replays `logical-or-to-nullish@1.0.0` against before, after, a distinct recurrence (`wait = settings.reminderMinutes || 30`), string/other-property/comment/string-literal near misses, an allowed exception module, and an unrelated negative control.
4. Shows an unsupported-change **advisory fallback** and prints a fixed-template prompt-safe summary.

### Manual Lifecycle Example Against a Local Copy

```bash
# Capture an inactive proposal (analyzed directory stays read-only)
node dist/cli.js capture --project ./demo --before before/scheduler.ts --after after/scheduler.ts --scope before/scheduler.ts --dry-run
node dist/cli.js capture --project ./demo --before before/scheduler.ts --after after/scheduler.ts --scope before/scheduler.ts

# Replay verification (must pass before review; replace <id> with captured lsn_* ID)
node dist/cli.js replay <id> --project ./demo --before before/scheduler.ts --after after/scheduler.ts

# Interactive TTY approval ONLY (type exact token `APPROVE <id>@r1`; unattended runs exit 3)
node dist/cli.js review <id> --project ./demo

# Check a file (exit 0 advisory warning, exit 1 with --fail-on-match, exit 3 incomplete/safety)
node dist/cli.js check --project ./demo --file examples/recurrence.ts --baseline before/scheduler.ts
node dist/cli.js check --project ./demo --file examples/near-miss-title.ts

# Preview fixed-template AI summary (no raw source, comments, prose, or paths)
node dist/cli.js context --project ./demo --file before/scheduler.ts

# Pause on false positive, add counterexample (invalidates approval), revoke, or delete
node dist/cli.js suspend <id> --project ./demo --reason false-positive
node dist/cli.js review <id> --project ./demo --add-counterexample-prop title --add-counterexample-kind string --add-counterexample-value Default
node dist/cli.js revoke <id> --project ./demo
node dist/cli.js delete <id> --project ./demo
node dist/cli.js delete --all --dry-run
```

---

## Command Reference & Exit Codes

| Command                                                              | Purpose                                                                          |
| :------------------------------------------------------------------- | :------------------------------------------------------------------------------- |
| `devcontext demo`                                                    | Run bundled scheduling demo in isolated temporary state                          |
| `devcontext capture --before <f> --after <f> --scope <rel>`          | Compare syntax in memory; propose inactive lesson or advisory note               |
| `devcontext replay <id> --before <f> --after <f>`                    | Replay detector against selected files, synthetic near misses & negative control |
| `devcontext review <id>`                                             | Interactive TTY approval, `--dismiss`, or `--add-counterexample-*`               |
| `devcontext check --file <rel> [--baseline <rel>] [--fail-on-match]` | Check selected file against approved valid lessons                               |
| `devcontext context --file <rel>`                                    | Fixed-template, prompt-safe summary preview (no auto-injection)                  |
| `devcontext list`                                                    | List lessons stored for the bound project                                        |
| `devcontext suspend <id> [--reason <code>]`                          | Pause an approved lesson (e.g., `--reason false-positive`)                       |
| `devcontext revoke <id>`                                             | Revoke an approved lesson                                                        |
| `devcontext delete <id> \| --all`                                    | Delete a lesson, project store, or all retained state                            |
| `devcontext doctor`                                                  | Verify Node version, bundled parser, state dir, and approval health              |

**Global flags:** `--project <dir>`, `--dry-run`, `--json`, `-h/--help`, `-v/--version`.  
**Exit codes:** `0` completed (including advisory warnings), `1` findings under explicit `--fail-on-match`, `2` invalid usage, `3` incomplete check, failed replay, or safety/refusal error.

## State Location, Privacy & Cleanup

- Analyzed projects are **never written to**.
- State lives externally per user (`%LOCALAPPDATA%\DevContext` on Windows, `$XDG_DATA_HOME/devcontext` or `~/.local/share/devcontext` on Linux, `~/Library/Application Support/DevContext` on macOS, or explicit absolute `DEVCONTEXT_STATE_DIR`).
- Delete everything cleanly with `devcontext delete --all`.

## Manual Example for Google Antigravity (No Native Integration Claimed)

Official Google Antigravity documentation (checked 2026-12-20, https://antigravity.google/) states Antigravity discovers rules from `<dir>/AGENTS.md` and `<dir>/.agents/rules/*.md`. DevContext does **not** inject into or modify Antigravity automatically. If you choose to share a reviewed lesson manually (note: pasting into a hosted assistant crosses the offline boundary):

1. Run `node dist/cli.js context --project <dir> --file <rel>`.
2. Review the fixed-template output confirming it contains no source code, comments, prose, or paths.
3. Manually paste only the single bullet you want into your own `.agents/rules/` note or prompt:
   ```markdown
   - [lsn_example] Rule logical-or-to-nullish@1.0.0 (warning): For property "reminderMinutes", numeric 0 is a valid value; prefer nullish coalescing (??) over logical OR (||) for non-string defaults.
   ```

## Documentation

- [SECURITY.md](SECURITY.md) · [Threat Model](docs/threat-model.md) · [Comparison Notes](docs/comparison.md)
- [Validation Report](docs/validation-report.md) · [Release Checklist](docs/release-checklist.md) · [PROJECT_STATUS.md](PROJECT_STATUS.md)
- [CONTRIBUTING.md](CONTRIBUTING.md) · [CHANGELOG.md](CHANGELOG.md) · [LICENSE](LICENSE)

## License

MIT — subject to ownership confirmation before public release.
