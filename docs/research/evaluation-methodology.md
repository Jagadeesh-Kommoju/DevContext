# Evaluation Methodology — Does DevContext Actually Help?

**Date:** 2026-12-20  
**Status:** Protocol defined; empirical runs pending.

To avoid unsubstantiated productivity claims, DevContext will be evaluated with controlled A/B experiments comparing identical software engineering tasks on the same repository snapshots:

- **Condition A (Baseline):** No DevContext artifacts (repository as-is, or existing hand-written docs only).
- **Condition B (Treatment):** Repository initialized, scanned, synced, and verified with DevContext (including relevant rules and ADRs).

---

## 1. Task Suite (Representative, Reproducible)

Select 6+ concrete tasks across at least 3 repository archetypes (Node/TS CLI or backend API, React/Next.js frontend, monorepo):

1. Add a validated API endpoint following project conventions.
2. Add a unit test using the repo's exact test runner and layout.
3. Update or refactor a module without violating an accepted ADR.
4. Diagnose a stale-command / changed-package-manager scenario.
5. Modify code in a repo with existing custom AI instructions (ensure preservation).
6. Run verification after changes and resolve lint/type/test failures.

## 2. Controlled Conditions

- Identical repository commit SHA, assistant/model version, OS, runtime, and starting prompt intent.
- Repeat each task at least 3 times per condition (or across independent evaluators) to observe variance.
- Blind review of generated diffs where feasible for rule adherence and architecture violations.
- Record **both** positive and negative outcomes, including any cases where DevContext context bloat hurts performance or increases token usage.

## 3. Metrics Collected

| Metric                       | Definition                                                                       | Unit                   |
| :--------------------------- | :------------------------------------------------------------------------------- | :--------------------- |
| Repeated instructions        | Times developer must restate stack/command/convention already in repo            | Count per task         |
| Setup time                   | Wall-clock time from clone/open to first productive edit                         | Seconds                |
| Prompt length                | User prompt characters/tokens required to specify task accurately                | Tokens / chars         |
| Rule adherence               | Applicable engineering rules satisfied without manual follow-up                  | Satisfied / Applicable |
| Architecture violations      | Violations of accepted ADRs or documented module boundaries                      | Count                  |
| Wrong technology assumptions | Assistant suggests wrong package manager, framework, test runner, or removed dep | Count                  |
| Correction requests          | Follow-up turns needed solely to fix context misunderstandings                   | Count                  |
| Verification pass rate       | First-try typecheck/lint/test/build pass rate                                    | Passed / Runs          |
| Context accuracy             | Randomly sampled statements in generated instructions verified true against repo | Verified / Sampled     |
| Context freshness            | Drift findings detected after deliberate repo mutations                          | Caught / Injected      |
| Developer satisfaction       | Post-task rating (1–5) + qualitative friction notes                              | Likert + notes         |

## 4. Reporting Rules

- Never fabricate or extrapolate task results.
- Separate deterministic tool tests (automated in CI) from human/AI A/B task trials.
- Report exact environment, model version, sample size `n`, median, and min–max range.
- Document negative findings and failure modes in [validation-results.md](validation-results.md) and [../KNOWN_LIMITATIONS.md](../KNOWN_LIMITATIONS.md).
