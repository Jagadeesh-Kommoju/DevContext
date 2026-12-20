# Validation Report — DevContext v0.1

**Date:** 2026-12-20  
**Platform tested:** Windows 11 (`win32 10.0.26300 x64`), Node `v24.22.1`.  
**Platforms NOT executed in this environment:** Linux and macOS (CI workflow prepared in `.github/workflows/ci.yml`, unrun remotely).

---

## 1. Synthetic Unseen Evaluation Corpus (Accuracy — Separate From Security)

Executed via `node scripts/evaluate.mjs` against a reserved synthetic corpus separate from `demo/` fixtures (**NOT real-world maintainer telemetry**):

- **Detector:** `logical-or-to-nullish@1.0.0` (scoped to property `reminderMinutes`, allowed exception `src/legacy/zero-as-default.ts`)
- **In-scope raw counts:** `TP = 12`, `FP = 0`, `TN = 12`, `FN = 0`, `skipped = 1` (`O04` malformed syntax)
- **Precision:** `1.0000` (`12 / 12`)
- **Recall:** `1.0000` (`12 / 12`)
- **False-alert rate:** `0.0000` (`0 / 12`)
- **Runtime:** `22.64 ms`
- **Out-of-scope / known-failure cases (tracked honestly):**
  - `O01` (`const m = s.reminderMinutes; const x = m || 15;`): **missed** (`observed: false`, emitted `ALIASED_PROPERTY` warning)
  - `O02` (`const { reminderMinutes } = s; const x = reminderMinutes || 15;`): **missed** (`observed: false`, emitted `DESTRUCTURED_PROPERTY`, `ALIASED_PROPERTY` warnings)
  - `O03` (`const x = s['reminderMinutes'] || 15;`): **missed** (`observed: false`, emitted `ELEMENT_ACCESS` warning)
  - `O04` (`const x = s.reminderMinutes || ;`): **skipped-incomplete** (`PARSE_DIAGNOSTIC` warning)

> **Caveat:** Synthetic `1.0` precision/recall on hand-crafted single-line expressions does **not** generalize to arbitrary production TypeScript codebases. Zero denominators are reported as `"unknown"`.

## 2. Critical Security & Reliability Checks (Tracked Separately)

Verified via `npm test`:

- Always-flag and never-flag detectors rejected by replay and blocked from approval.
- Identical files in two distinct project directories cannot share approvals.
- Tampered scope, stale detector version, expired review, revision bump, copied store file, unexpected fields, and `__proto__` keys all rejected.
- Unattended/non-TTY `review` refused with exit code `3`.
- Dry-run writes zero files; analyzed project SHA-256 unchanged across entire CLI lifecycle.
- Unsafe paths (POSIX/Windows/UNC/ADS/reserved/dot-space/traversal/config/secret/binary/oversized/symlink) refused.
- Prompt-injection strings, secret canary markers, and filenames omitted from `context` output; terminal escape and bidi characters escaped.
- Static scan of shipped `dist/*.js` confirmed zero `child_process`, zero `http`/`https`/`net`/`tls`/`dns`/`fetch`, zero `eval`/`new Function`.
- `npm audit --omit=dev`: `0 vulnerabilities`.
- Direct runtime deps: `typescript@6.0.3` (Apache-2.0, 0 transitive deps).

## 3. Unverified Guarantees

- POSIX `O_NOFOLLOW` and `0o700`/`0o600` mode enforcement have **not** been executed on Linux/macOS yet.
- Windows unprivileged symlink creation may be denied by OS policy (test guards gracefully and skips symlink creation when denied).
- No independent OS-level syscall/network tracer (e.g., `strace`/`etw`/firewall capture) was run in this session; offline/no-subprocess verification relied on static `dist/*.js` inspection and code review.
- No maintainer pilot or controlled human study has been executed.

## 4. Consent-Based Maintainer Pilot Plan

To decide whether to expand, simplify, or stop:

1. Recruit consenting maintainers of 2–3 real TypeScript repositories who already run unit tests + ESLint.
2. **Baseline (Phase A):** Run ordinary code reviews with unit tests and ESLint (including `@typescript-eslint/prefer-nullish-coalescing` with `ignorePrimitives: { string: true, number: false }` where configured). Record repeat corrections, false alarms, and setup/review minutes.
3. **Treatment (Phase B):** Add DevContext v0.1 alone on comparable tasks. Record repeat corrections, useful warnings, false alarms, skipped/incomplete checks, and human review time.
4. **Decision rule:** Do **not** infer prevented bugs from warning counts. If ESLint + unit tests match effectiveness with lower review effort, simplify DevContext or stop standalone development and contribute upstream instead.
