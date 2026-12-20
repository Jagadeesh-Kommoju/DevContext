# Getting Started

Get evidence-backed, drift-checked AI coding context running in under 5 minutes — 100% locally, with zero API keys or cloud accounts.

## Prerequisites

- Node.js `>=22.12.0` (Node 22, 24, or 26 LTS)
- Git (recommended)

## Local Installation (Pre-Release)

> Note: Public npm names `devcontext` and `devcontext-cli` are occupied by unrelated packages. Until a final package name is chosen, install from source or a local tarball:

```bash
npm install
npm run build
npm pack
npm install -g ./devcontext-0.1.0.tgz
```

## Five-Minute Onboarding

1. **Initialize in any repository:**

   ```bash
   cd your-project
   devcontext init --dry-run
   devcontext init
   ```

   DevContext scans your repository safely, preserves existing `AGENTS.md` / `CLAUDE.md` content outside managed markers, creates backups under `.devcontext/backups/`, and writes `.devcontext/config.yaml` and `.devcontext/context.json`.

2. **Inspect detected facts and evidence:**

   ```bash
   devcontext scan
   devcontext explain lang:typescript
   ```

3. **Record an Architecture Decision Record (ADR):**

   ```bash
   devcontext memory add \
     --title "Use Zod for boundary validation" \
     --context "External API inputs require runtime schema checks." \
     --decision "Validate all request bodies with Zod before business logic runs." \
     --file src/api/
   ```

4. **Check for context drift:**

   ```bash
   devcontext check
   ```

5. **Run verification checks (safe by default; opt in to execute package scripts):**

   ```bash
   devcontext verify
   devcontext verify --execute
   ```

6. **Recover safely if needed:**
   ```bash
   devcontext restore --list
   devcontext restore
   ```
