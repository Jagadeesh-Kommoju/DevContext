# Decision Report — DevContext v3 Experiment

**Date:** 2026-12-20  
**Review status:** pending-independent-review  
**Repeatable across 2 fresh offline runs:** YES  
**Elapsed (JVM test body):** run1=514.4 ms, run2=506.8 ms  
**Runtime:** Java 17.0.21.1 (Windows 11 amd64), Kotlin 2.0.21, Jackson 2.18.3, JUnit 5.11.4

## Level A — Public Upstream Reproduction (`openapi-generator-cli`)

| Case | Predicted | Observed | Root Cause | Matches |
| :--- | :--- | :--- | :--- | :--- |
| A-7.18-decode-UNKNOWN | returns-null | `null` | — | YES |
| A-7.19-decode-UNKNOWN | throws-IllegalArgumentException | THROWS `java.lang.IllegalArgumentException` | `java.lang.IllegalArgumentException` | YES |
| A-7.18-jackson-UNKNOWN | observe-independently | `null` | — | Observed (no prior claim) |
| A-7.19-jackson-UNKNOWN | observe-independently | THROWS `com.fasterxml.jackson.databind.exc.ValueInstantiationException` | `java.lang.IllegalArgumentException` | Observed (no prior claim) |
| A-7.23-decode-UNKNOWN | throws-IllegalArgumentException | THROWS `java.lang.IllegalArgumentException` | `java.lang.IllegalArgumentException` | YES |
| A-7.23-decodeOrNull-UNKNOWN | returns-null | `null` | — | YES |

## Level B — Controlled `GET /channel` Matrix (Synthetic Policy Controls Marked)

| Generator | Entry Point | Input | Synthetic? | Raw Outcome | Verdict |
| :--- | :--- | :--- | :---: | :--- | :--- |
| 7.18.0 | jackson-response-model | android | no | `ANDROID` | **ACCEPTED_FOR_CASE** |
| 7.18.0 | direct-decode | android | no | `ANDROID` | **ACCEPTED_FOR_CASE** |
| 7.19.0 | jackson-response-model | android | no | `ANDROID` | **ACCEPTED_FOR_CASE** |
| 7.19.0 | direct-decode | android | no | `ANDROID` | **ACCEPTED_FOR_CASE** |
| 7.23.0 | jackson-response-model | android | no | `ANDROID` | **ACCEPTED_FOR_CASE** |
| 7.23.0 | direct-decode | android | no | `ANDROID` | **ACCEPTED_FOR_CASE** |
| 7.23.0 | direct-decodeOrNull | android | no | `ANDROID` | **ACCEPTED_FOR_CASE** |
| 7.18.0 | synthetic-policy:wrong-mapper | android | yes | `ANDROID` | **ACCEPTED_FOR_CASE** |
| 7.18.0 | synthetic-policy:correct-fallback | android | yes | `ANDROID` | **ACCEPTED_FOR_CASE** |
| 7.18.0 | synthetic-policy:strict-decoder | android | yes | `ANDROID` | **ACCEPTED_FOR_CASE** |
| 7.18.0 | jackson-response-model | ios | no | `IOS` | **ACCEPTED_FOR_CASE** |
| 7.18.0 | direct-decode | ios | no | `IOS` | **ACCEPTED_FOR_CASE** |
| 7.19.0 | jackson-response-model | ios | no | `IOS` | **ACCEPTED_FOR_CASE** |
| 7.19.0 | direct-decode | ios | no | `IOS` | **ACCEPTED_FOR_CASE** |
| 7.23.0 | jackson-response-model | ios | no | `IOS` | **ACCEPTED_FOR_CASE** |
| 7.23.0 | direct-decode | ios | no | `IOS` | **ACCEPTED_FOR_CASE** |
| 7.23.0 | direct-decodeOrNull | ios | no | `IOS` | **ACCEPTED_FOR_CASE** |
| 7.18.0 | synthetic-policy:wrong-mapper | ios | yes | `IOS` | **ACCEPTED_FOR_CASE** |
| 7.18.0 | synthetic-policy:correct-fallback | ios | yes | `IOS` | **ACCEPTED_FOR_CASE** |
| 7.18.0 | synthetic-policy:strict-decoder | ios | yes | `IOS` | **ACCEPTED_FOR_CASE** |
| 7.18.0 | jackson-response-model | tablet | no | `THROWS:com.fasterxml.jackson.module.kotlin.MissingKotlinParameterException` | **DECODE_FAILURE** |
| 7.18.0 | direct-decode | tablet | no | `NULL` | **MEANING_CHANGED** |
| 7.19.0 | jackson-response-model | tablet | no | `THROWS:java.lang.IllegalArgumentException` | **DECODE_FAILURE** |
| 7.19.0 | direct-decode | tablet | no | `THROWS:java.lang.IllegalArgumentException` | **DECODE_FAILURE** |
| 7.23.0 | jackson-response-model | tablet | no | `THROWS:java.lang.IllegalArgumentException` | **DECODE_FAILURE** |
| 7.23.0 | direct-decode | tablet | no | `THROWS:java.lang.IllegalArgumentException` | **DECODE_FAILURE** |
| 7.23.0 | direct-decodeOrNull | tablet | no | `NULL` | **MEANING_CHANGED** |
| 7.18.0 | synthetic-policy:wrong-mapper | tablet | yes | `WEB` | **MEANING_CHANGED** |
| 7.18.0 | synthetic-policy:correct-fallback | tablet | yes | `UNSUPPORTED` | **ACCEPTED_FOR_CASE** |
| 7.18.0 | synthetic-policy:strict-decoder | tablet | yes | `THROWS:IllegalArgumentException` | **DECODE_FAILURE** |
| 7.18.0 | jackson-response-model | invalid-null | no | `THROWS:com.fasterxml.jackson.module.kotlin.MissingKotlinParameterException` | **ACCEPTED_FOR_CASE** |
| 7.18.0 | direct-decode | invalid-null | no | `NULL` | **MEANING_CHANGED** |
| 7.19.0 | jackson-response-model | invalid-null | no | `THROWS:com.fasterxml.jackson.module.kotlin.MissingKotlinParameterException` | **ACCEPTED_FOR_CASE** |
| 7.19.0 | direct-decode | invalid-null | no | `THROWS:java.lang.IllegalArgumentException` | **ACCEPTED_FOR_CASE** |
| 7.23.0 | jackson-response-model | invalid-null | no | `THROWS:com.fasterxml.jackson.module.kotlin.MissingKotlinParameterException` | **ACCEPTED_FOR_CASE** |
| 7.23.0 | direct-decode | invalid-null | no | `THROWS:java.lang.IllegalArgumentException` | **ACCEPTED_FOR_CASE** |
| 7.23.0 | direct-decodeOrNull | invalid-null | no | `NULL` | **MEANING_CHANGED** |
| 7.18.0 | synthetic-policy:wrong-mapper | invalid-null | yes | `WEB` | **MEANING_CHANGED** |
| 7.18.0 | synthetic-policy:correct-fallback | invalid-null | yes | `UNSUPPORTED` | **MEANING_CHANGED** |
| 7.18.0 | synthetic-policy:strict-decoder | invalid-null | yes | `THROWS:IllegalArgumentException` | **ACCEPTED_FOR_CASE** |
| 7.18.0 | jackson-response-model | invalid-absent | no | `THROWS:com.fasterxml.jackson.module.kotlin.MissingKotlinParameterException` | **ACCEPTED_FOR_CASE** |
| 7.18.0 | direct-decode | invalid-absent | no | `THROWS:java.util.NoSuchElementException` | **ACCEPTED_FOR_CASE** |
| 7.19.0 | jackson-response-model | invalid-absent | no | `THROWS:com.fasterxml.jackson.module.kotlin.MissingKotlinParameterException` | **ACCEPTED_FOR_CASE** |
| 7.19.0 | direct-decode | invalid-absent | no | `THROWS:java.util.NoSuchElementException` | **ACCEPTED_FOR_CASE** |
| 7.23.0 | jackson-response-model | invalid-absent | no | `THROWS:com.fasterxml.jackson.module.kotlin.MissingKotlinParameterException` | **ACCEPTED_FOR_CASE** |
| 7.23.0 | direct-decode | invalid-absent | no | `THROWS:java.util.NoSuchElementException` | **ACCEPTED_FOR_CASE** |
| 7.23.0 | direct-decodeOrNull | invalid-absent | no | `THROWS:java.util.NoSuchElementException` | **ACCEPTED_FOR_CASE** |
| 7.18.0 | synthetic-policy:wrong-mapper | invalid-absent | yes | `WEB` | **MEANING_CHANGED** |
| 7.18.0 | synthetic-policy:correct-fallback | invalid-absent | yes | `UNSUPPORTED` | **MEANING_CHANGED** |
| 7.18.0 | synthetic-policy:strict-decoder | invalid-absent | yes | `THROWS:IllegalArgumentException` | **ACCEPTED_FOR_CASE** |
| 7.18.0 | direct-decode (no-expectation control) | tablet | yes | `NULL` | **DECODED_ONLY** |
| untested-release-x | absent-release-test (control) | tablet | yes | `MISSING` | **NO_EVIDENCE** |

Verdict counts (total = 52, NO_EVIDENCE kept in denominator): NO_EVIDENCE=1, BASELINE_FAILURE=0, DECODE_FAILURE=6, MEANING_CHANGED=9, DECODED_ONLY=1, ACCEPTED_FOR_CASE=35.

## Simpler Alternatives Comparison

- **oasdiff v1.46.0:** Ran locally; **detected** `TABLET` addition with severity `error` (`response-property-enum-value-added`). Does not identify which client release crashes vs. returns `null`.
- **Minimal JUnit consumer test:** Gives **identical** release-specific behavioral evidence as replay for the frozen generated models.
- **Historical CI & Pact Broker:** Not present / not installed locally; **not** claimed as misses.

## Reproduction Command (After Acquisition)

```powershell
powershell -ExecutionPolicy Bypass -File scripts\run-offline-twice.ps1
node scripts\validate-and-report.mjs .
```
