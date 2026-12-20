# Threat Model — DevContext v0.1

**Last updated:** 2026-12-20  
**References:** OWASP AI Agent Security Cheat Sheet & OWASP LLM Prompt Injection Prevention Cheat Sheet (consulted via search 2026-12-20).  
**Disclaimer:** This document makes no claim of perfect security, compliance certification, or independent third-party audit.

---

## Trust Boundaries & Data Flows

```text
[Untrusted Target Project (Read-Only)]
   --explicit relative source path--> [security.ts: allowlist + lstat/realpath/fstat + 256 KiB cap]
                                            |
                                            v
                               [parsing.ts: bundled ts.createSourceFile ONLY, 50k node cap]
                                            |
                                            v
                        [comparison.ts / replay.ts / checking.ts (in-memory, no source retained)]
                                            |
         +----------------------------------+----------------------------------+
         v                                                                     v
[Per-User External State Store]                                [rendering.ts: escaped plain text / JSON /]
  hmac.key + projects/<bindingId>.json                         [fixed-template context (no source/paths)]
  (locked, atomic write, strict plain-data schema)                             |
         ^                                                                     v
         |                                                         [Optional manual paste by human]
[Interactive TTY review ONLY]                                       (crosses offline boundary!)
```

## Trust Classification

- **Untrusted:** Analyzed repositories, source files, comments, strings, filenames, paths, imported/copied state files, terminal output strings, assistant chat messages.
- **Semi-trusted:** Per-user state files on disk (still strictly schema-validated and HMAC-verified).
- **Trusted:** Installed DevContext binary, bundled `typescript@6.0.3` syntax parser, bundled detector registry (`logical-or-to-nullish@1.0.0`), physical TTY human typing `APPROVE <id>@r<rev>`.

## Abuse Cases, Controls & Residual Risks

| Abuse Case                                                                | OWASP Alignment                 | Control Implemented                                                                                                                                                                          | Residual Risk / Gap                                                                |
| :------------------------------------------------------------------------ | :------------------------------ | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------- |
| Indirect prompt injection via code comment/string/filename into AI prompt | LLM Prompt Injection Prevention | `context` uses fixed templates + allowlisted structured IDs/fields only; zero source, comments, prose, or paths emitted.                                                                     | Humans pasting outside tool output still cross boundary.                           |
| Autonomous / unattended rule approval by an AI agent                      | AI Agent Security (HITL)        | `review` requires `io.isTTY === true` and exact typed token `APPROVE <id>@r<rev>`; no `--yes` flag exists.                                                                                   | A process controlling a PTY under the same OS user could imitate a human.          |
| Arbitrary code execution via target `tsconfig`, plugin, hook, or script   | Least privilege / No exec       | Zero `child_process`, zero `eval`/`new Function`, zero target imports; uses `ts.createSourceFile` only. Verified by static `dist/*.js` test.                                                 | Relies on upstream Node.js and `typescript@6.0.3` integrity.                       |
| Path traversal, Windows reserved names, ADS, symlink/junction swap        | Input validation                | Segment-wise `lstat`, `realpath` containment, extension allowlist, secret/config denylist, reserved name/ADS/dot-space refusal, `O_NOFOLLOW` on POSIX, `fstat` `(dev, ino)` match.           | Windows lacks POSIX `O_NOFOLLOW`; narrow OS race window remains.                   |
| Cross-project approval inheritance / copied state file                    | Memory isolation                | Per-user HMAC key binds approval to canonical real path + `(dev, ino)` + revision + detector version + scope + expectations + expiry; mismatched `projectBindingId` rejected.                | Same-user process or compromised OS can read `hmac.key`.                           |
| Tampered / stale / corrupt approval or prototype pollution                | Integrity / strict schemas      | Own-property allowlists reject extra/`__proto__`/`constructor`/`prototype` keys and unknown versions; `timingSafeEqual` HMAC check; invalid/expired rules cause exit `3` (never clean pass). | No hardware keystore / OS-isolated privilege boundary.                             |
| Terminal spoofing / Trojan Source bidi                                    | Output encoding                 | `escapeTerminal()` escapes C0/C1/ANSI/bidi code points in all rendered text and errors.                                                                                                      | Host terminal rendering quirks outside ASCII escapes.                              |
| Secret leakage to disk or logs                                            | Data minimization               | Raw source/diffs/transcripts never persisted; `redactSensitiveText()` scrubs outputs; canary tests verify zero leaks.                                                                        | Custom secret formats outside regex rules can slip past redaction.                 |
| Stale backups resurrecting revoked approvals                              | Lifecycle hygiene               | No backup snapshots created; `suspend`/`revoke` clear `approvalMac`/`expiresAt`; `delete`/`delete --all` remove state directly.                                                              | OS snapshots/file-recovery tools outside CLI control.                              |
| Resource exhaustion (huge file, deep AST, lock hang)                      | DoS bounds                      | `256 KiB` file cap, `50,000` AST node cap, `2 MiB` store cap, `200` lessons cap, `3s` lock timeout.                                                                                          | Node startup/parsing memory bound depends on V8 heap limits.                       |
| State corruption on crash / concurrent writes                             | Reliability                     | Exclusive `state.lock` (`wx`) + stale-lock age check + temp `wx` + `fsync` + atomic rename.                                                                                                  | Sudden power loss on filesystems without atomic dir metadata journaling.           |
| Windows ACL exposure                                                      | Platform gap                    | Uses per-user `%LOCALAPPDATA%\DevContext` (and `0o700`/`0o600` on POSIX).                                                                                                                    | Explicit Windows `icacls` tightening is **not** automated (no subprocess allowed). |
