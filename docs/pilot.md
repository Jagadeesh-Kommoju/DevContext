# Owner-Run Field Pilot Guide (Level C)

**Status:** Ready for owner-run execution; **0 interviews conducted** (never invent interviews).

---

## 1. Selection Criteria

Recruit **2–3 independent teams** that satisfy all criteria:

- Maintain **one HTTP/JSON API** and **at least two simultaneously active client or SDK releases** (mobile apps, public SDKs, or pinned service clients).
- Can identify an attributable release artifact/tag and a real past or proposed API response change (e.g., enum value added, field renamed, nullability widened).
- Authorize isolated local execution on sanitized/non-production fixtures (zero production credentials, zero customer data).

## 2. Five Neutral Interview Questions

Ask without pitching DevContext or leading toward a positive answer:

1. Walk me through the last time an API change surprised an older client or SDK version. How did you discover it?
2. Which checks exist in your CI today before an API change deploys (OpenAPI diff, contract tests, unit tests, manual QA)?
3. When those checks warn about a change like adding a response enum value, what do you actually do next?
4. Have you ever kept a breaking/risky change out of production because you could replay a real old client artifact? What stopped you from doing that regularly?
5. If a tool required maintaining a second-release artifact and explicit business expectations, how many minutes of setup and ongoing maintenance would make it not worth keeping?

## 3. Minimal Owner-Run Workflow

1. Freeze the old supported release artifact/tag and record exact build settings, revision SHA, and entry point (`ObjectMapper`, Retrofit converter, SDK decoder, app mapper).
2. Capture minimal sanitized before and after response payloads plus one unchanged control.
3. Write down reviewed business expectations _before_ running the replay (what must succeed, what must reject, what meaning changes are forbidden).
4. Run replay twice offline; record raw observations separately from verdicts (`NO_EVIDENCE`, `BASELINE_FAILURE`, `DECODE_FAILURE`, `MEANING_CHANGED`, `DECODED_ONLY`, `ACCEPTED_FOR_CASE`).
5. Compare honestly against existing CI, `oasdiff`, and a plain regression unit test.
6. Record whether an actual release decision would have changed — and whether a simpler test gives identical value with less work.

## 4. Anonymized Result Import Template (Validated Strict Schema)

```json
{
  "schemaVersion": 1,
  "origin": "owner-run-pilot",
  "reviewStatus": "pending-independent-review",
  "teamId": "team-anon-01",
  "artifactLevel": "sdk-only",
  "historicalTag": "vX.Y.Z",
  "isReconstruction": true,
  "apiChangeSummary": "Added enum value to response property",
  "baselineToolOutcome": "oasdiff-err-response-property-enum-value-added",
  "replayCases": [
    {
      "caseId": "baseline-control",
      "expected": "ACCEPTED_FOR_CASE",
      "observed": "ACCEPTED_FOR_CASE"
    },
    {
      "caseId": "candidate-change",
      "expected": "UNSUPPORTED_OR_NEW_VALUE",
      "observed": "DECODE_FAILURE"
    }
  ],
  "secondReleaseOnboardingMinutes": 0,
  "falseAlertsOnKnownGood": 0,
  "wouldChangeReleaseDecision": false,
  "notes": "No raw payloads, source code, private paths, credentials, or user counts."
}
```
