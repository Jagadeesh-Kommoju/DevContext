# Configuration Guide

DevContext stores configuration in `.devcontext/config.yaml` (override via `--config <path>`). All paths are validated to stay inside the repository root.

```yaml
schemaVersion: 1

project:
  name: my-app
  description: Optional human summary shown in AGENTS.md

scanner:
  maxFileBytes: 1048576 # 1 MiB
  concurrency: 16 # 1–64
  extraIgnore: [] # Additional gitignore-style patterns
  maxFiles: 100000

adapters:
  enabled:
    - agents-md
    - claude-code
    - antigravity
    # Optional:
    # - cursor
    # - github-copilot
    # - codex
  managedFilePolicy: managed-section # or skip-existing

rules:
  # enabledCategories: [general, typescript, security, testing]
  disabledRuleIds: []
  overrides:
    ts-001:
      severity: warning
      reason: Gradual strict-mode migration in progress
  customRulesDir: .devcontext/rules

memory:
  decisionsDir: .devcontext/decisions
  conventionsDir: .devcontext/conventions
  knowledgeDir: .devcontext/knowledge
  reportsDir: .devcontext/reports

verification:
  failOnSeverity: error
  commandTimeoutMs: 60000
  maxOutputBytes: 131072

sync:
  backupDir: .devcontext/backups
  maxBackups: 20
```

## Ignoring Files

DevContext respects `.gitignore`, `.devcontextignore`, default artifact exclusions (`node_modules`, `dist`, `build`, `coverage`, `.git`, etc.), and an unconditional sensitive-file denylist (`.env*`, `*.pem`, `*.key`, `.aws/*`, `.ssh/*`, `.npmrc`, etc.).
