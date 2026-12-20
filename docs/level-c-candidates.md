# Level C — Public Historical Candidate Shortlist

**Date:** 2026-12-20  
**Status:** **PENDING** (real SDK candidates identified; full attributed before/after release replay with historical CI baseline & independent reviewer has **not** yet been executed). Do **not** promote SDK candidates to mobile field evidence.

---

## Strongest Verified Public Candidates

### 1. `hub4j/github-api#2026` — `GHIssueStateReason` missing `reopened`

- **URL:** https://github.com/hub4j/github-api/issues/2026
- **Dates:** Opened `2025-02-10T18:22:59Z`, closed `2025-02-14T17:51:34Z`
- **Verified behavior from issue:** Console warning observed: `org.kohsuke.github.internal.EnumUtils getEnumOrDefault — WARNING: Unknown value reopened for enum class org.kohsuke.github.GHIssueStateReason, defaulting to UNKNOWN`.
- **Type:** **SDK-only** (Java library). Illustrates tolerant fallback (`UNKNOWN`) vs. silent loss of specific state (`reopened`).
- **Missing evidence for qualifying Level C report:** Exact prior released Maven artifact tag tested against a frozen minimal JSON fixture + linked fix PR commit + historical CI run log + independent reviewer sign-off.

### 2. `hub4j/github-api#1891` — Enforce `UNKNOWN` value on all API enums (citing `#1885`)

- **URL:** https://github.com/hub4j/github-api/issues/1891
- **Date:** Opened `2024-07-01T18:24:14Z` (still open at check time)
- **Verified statement from maintainer:** _"Adding new values is not considered a breaking change by GitHub. This has caused `hub4j/github-api` calls to start failing unexpectedly in the past - the new value is not recognized and we throw an exception during deserialization."_
- **Missing evidence for qualifying Level C report:** Linking `#1885` directly to the exact released tag, before/after fixture, and rerun showing `old passed -> candidate failed -> remedy restored` (twice offline).

### 3. `OpenAPITools/openapi-generator#22662` & `#23791`

- **URLs:** https://github.com/OpenAPITools/openapi-generator/issues/22662 (`2026-01-10` → `2026-01-12`), https://github.com/OpenAPITools/openapi-generator/issues/23791 (`2026-05-14` → `2026-05-22`)
- **Why this is Level A, NOT Level C:** Demonstrates a real **code-generator** behavior regression across `7.18.0` → `7.19.0` → `7.23.0` (`#23823`), **not** a previously shipped production mobile/consumer app outage caused by a backend API change.

### 4. `OpenAPITools/openapi-generator#22534` — Kotlin numeric enums deserialized by ordinal

- **URL:** https://github.com/OpenAPITools/openapi-generator/issues/22534 (`2025-12-12`)
- **Type:** Generator bug (secondary candidate; not a backend enum addition).

## Next Step for Level C

Select `hub4j/github-api` tag prior to `#2026` fix vs. fixed tag (SDK-only), capture minimal sanitized fixture + historical `mvn`/test status, replay twice offline, and keep clearly labeled **SDK-only** (not mobile field evidence). For real mobile apps, run the owner-supplied pilot defined in [pilot.md](pilot.md).
