# Security Policy — DevContext (v0.1 Working Name)

DevContext is an **offline-by-design** local CLI prototype and reproducible local JVM experiment. No guarantee of perfect security, certification, or independent security audit is claimed.

## 1. CLI Security Boundaries (`src/` → `dist/`)

1. **Offline by design:** Zero network requests, analytics, cloud sync, accounts, external models, auto-update, MCP server, or background services. Manually pasting `devcontext context` output into a hosted AI assistant crosses this boundary.
2. **No execution of analyzed code:** Zero `child_process`, shell calls, Git subprocesses, hooks, plugins, dynamic `import()` from target projects, `eval`, `new Function`, or user-supplied regexes (verified statically across `dist/*.js`).
3. **Read-only analyzed projects:** Only explicitly selected regular source files (`.ts`, `.tsx`, `.mts`, `.cts`, `.js`, `.jsx`, `.mjs`, `.cjs`, max `256 KiB`) are read. Refuses sensitive/config filenames (`.env*`, `package.json`, `tsconfig.json`, `*.pem`, `*.key`, etc.), dependency/VCS dirs (`node_modules`, `.git`, `.ssh`, `.aws`), absolute/drive/UNC/ADS/traversal paths, Windows reserved names, trailing dots/spaces, symlinks/junctions, binaries, and oversized files.
4. **External per-user state & HMAC binding:** Approvals live outside the repo and bind to canonical real path + `(dev, ino)` + revision + detector version + scope + expectations + expiry (90 days) via `hmac.key` + `crypto.createHmac("sha256")` + `timingSafeEqual`.
5. **Prompt-safe summaries:** `devcontext context` outputs fixed templates and allowlisted structured identifiers only — never raw source, comments, prose, filenames, or repo instructions.

## 2. JVM Replay Experiment Controls (`experiment/`, `harness/`, `scripts/`)

| Control                                        | Status                            | Details                                                                                                                                                       |
| :--------------------------------------------- | :-------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Official acquisition + digest verification     | **Enforced**                      | `openapi-generator-cli` JARs verified against Maven Central `.sha1`; `oasdiff v1.46.0` verified against GitHub Release SHA-256 (`scripts/acquire-tools.ps1`). |
| Acquisition separated from offline runs        | **Enforced**                      | Gradle tests execute with `--offline` after cache priming (`scripts/run-offline-twice.ps1`).                                                                  |
| No generated project scripts executed          | **Enforced**                      | Only generated Kotlin `.kt` model files enter `harness/build.gradle.kts`; generated Gradle scripts are never run.                                             |
| Strict schema & redaction in validator         | **Enforced**                      | `scripts/validate-and-report.mjs` rejects unexpected/prototype keys, invalid verdicts, and escapes control/bidi chars.                                        |
| OS-level network denial & VM/container sandbox | **Requested only (NOT enforced)** | Host firewall/container isolation was not configured in this session.                                                                                         |

## Remaining Risks & Gaps

- Same-OS-user processes or a compromised OS can read `hmac.key` and state files.
- Windows lacks POSIX `O_NOFOLLOW` (mitigated via segment-wise `lstat`, `realpath`, and `fstat` `(dev, ino)` check); automated `icacls` tightening is not executed (no subprocess allowed).
- Pattern-based secret redaction reduces risk but cannot guarantee catching every custom secret format.

References: [OWASP AI Agent Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/AI_Agent_Security_Cheat_Sheet.html), [OWASP LLM Prompt Injection Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/LLM_Prompt_Injection_Prevention_Cheat_Sheet.html). See [docs/threat-model.md](docs/threat-model.md) for details.
