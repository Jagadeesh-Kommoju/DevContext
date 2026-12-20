# Release Checklist (Pre-Release — Kept Private)

Do **not** publish this package until every item below is explicitly completed and approved:

- [ ] Confirm project ownership and copyright holder name in `LICENSE`.
- [ ] Resolve npm package name collision (`devcontext` and `devcontext-cli` are already taken as of 2026-12-20); perform GitHub and trademark checks for the chosen name.
- [ ] Remove `"private": true` only after naming, ownership, license, and security review sign-off.
- [ ] Pin GitHub Actions workflow `uses:` references in `.github/workflows/ci.yml` to immutable full commit SHAs before enabling public CI.
- [ ] Push to a repository and verify CI passes on **Ubuntu, Windows, and macOS** across Node **22, 24, and 26 LTS**.
- [ ] Complete independent security review (path handling, Windows ACLs, HMAC key storage, symlink TOCTOU, AST node limits).
- [ ] Inspect direct and transitive dependency licenses and advisories (`npm audit --omit=dev`, `npm run check:licenses`).
- [ ] Verify offline install and `devcontext demo` from locally built `npm pack` tarball.
- [ ] Validate Antigravity manual paste workflow against current official documentation (`https://antigravity.google/`) and live build before claiming native integration.
- [ ] Record real maintainer pilot results in `docs/validation-report.md`.
