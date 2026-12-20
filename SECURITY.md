# Security Policy — DevContext (v0.1 Working Name)

DevContext v0.1 is an **offline-by-design** local CLI prototype. No guarantee of perfect security, certification, or independent security audit is claimed.

## Security Boundaries & Guarantees

1. **Offline by default and by design:** Zero network requests, analytics, cloud sync, accounts, external models, auto-update, MCP server, or background services. Manually pasting `devcontext context` output into a hosted AI assistant crosses this boundary.
2. **No execution of analyzed code:** Zero `child_process`, shell calls, Git subprocesses, hooks, user scripts, plugins, dynamic `import()` from target projects, `eval`, `new Function`, or user-supplied regexes in the shipped CLI. Verified by automated static scan of `dist/*.js`.
3. **Read-only analyzed projects:** Only explicitly selected regular source files (`.ts`, `.tsx`, `.mts`, `.cts`, `.js`, `.jsx`, `.mjs`, `.cjs`, max `256 KiB`) are read. Refuses sensitive/config filenames (`.env*`, `package.json`, `tsconfig.json`, `*.pem`, `*.key`, etc.), dependency/VCS dirs (`node_modules`, `.git`, `.ssh`, `.aws`), absolute/drive/UNC/ADS/traversal paths, Windows reserved device names (`CON`, `PRN`, `AUX`, `NUL`, `COM1`–`9`, `LPT1`–`9`), trailing dots/spaces, symlinks/junctions, binaries, and oversized files.
4. **External per-user state:** All state lives outside analyzed repos (`%LOCALAPPDATA%\DevContext` on Windows, `$XDG_DATA_HOME/devcontext` or `~/.local/share/devcontext` on Linux, `~/Library/Application Support/DevContext` on macOS, or explicit absolute `DEVCONTEXT_STATE_DIR`).
5. **Project-bound HMAC approvals:** Approvals use per-user `hmac.key` + `crypto.createHmac("sha256")` + `crypto.timingSafeEqual` bound to canonical real directory path, `(dev, ino)`, rule revision, detector version, scope, expectations, counterexamples, and expiry (default 90 days). Never relies on repo-supplied IDs or editable checksums.
6. **Prompt-safe summaries:** `devcontext context` emits fixed templates and allowlisted structured identifiers ONLY — never raw source, comments, user prose, filenames, paths, or repo instructions.
7. **No retained source snippets or secrets:** Only redacted previews and bounded declarative parameters are kept. Control characters and Unicode bidi overrides are escaped before terminal display.

## Reporting Vulnerabilities

Do not open public issues with exploit details or real credentials. Use private vulnerability reporting once a public host is created.

## Key Limitations

- Same-OS-user processes or a compromised OS can read `hmac.key` and state files.
- Windows ACL tightening beyond default per-user `%LOCALAPPDATA%` is not automatically executed (no shell/`icacls` subprocess).
- Windows lacks POSIX `O_NOFOLLOW`; TOCTOU mitigation relies on segment-wise `lstat`, `realpath`, and `fstat` `(dev, ino)` equality checks.
- Pattern-based secret redaction reduces disclosure risk but cannot guarantee detecting every custom secret format.

References: [OWASP AI Agent Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/AI_Agent_Security_Cheat_Sheet.html), [OWASP LLM Prompt Injection Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/LLM_Prompt_Injection_Prevention_Cheat_Sheet.html). See [docs/threat-model.md](docs/threat-model.md) for full threat analysis.
