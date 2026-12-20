# Experiment Plan — Revision 2 (Option Correction After First-Run Failure)

**Created:** 2026-12-20  
**Supersedes execution option in:** `plan.md` (Revision 1 SHA-256 preserved untouched in `plan.sha256`)

## Reason for Revision

First run using exact string `--additional-properties=library=jvm-spring` copied from issue `#23791` failed on `openapi-generator-cli:7.18.0` with:

```text
java.lang.RuntimeException: Unknown library: jvm-spring
Available libraries: jvm-ktor, jvm-okhttp4, jvm-spring-webclient, jvm-spring-restclient, jvm-retrofit2, multiplatform, jvm-volley, jvm-vertx
```

Raw failure output preserved verbatim in `evidence/first-run-jvm-spring-failure.txt`.

## Change Made

- Switch `library` option from `jvm-spring` to **`jvm-spring-webclient`** and add **`serializationLibrary=jackson`** (required by `7.18.0` `KotlinClientCodegen.processJvmSpring`, since default `serializationLibrary` is `moshi`).
- All hypotheses (`H-A1`, `H-A2`, `H-A3`), specs, payloads, controls, and verdict precedence rules remain **identical** to Revision 1.
