# Creating Engineering Rules

You can add repository-specific rules without modifying DevContext by placing YAML or JSON files inside `.devcontext/rules/`:

```yaml
# .devcontext/rules/team.yaml
rules:
  - id: team-api-001
    title: Use RFC 9457 Problem Details for HTTP errors
    description: Return application/problem+json payloads on 4xx/5xx responses.
    reason: Keeps client error handling uniform across services.
    category: api
    applicableTechnologies:
      - express
      - fastify
    severity: warning
    evidenceRequired: Shared error handler returning status, title, and detail.
    verificationMethod: Integration tests verifying error response schema.
    remediation: Route errors through the shared problem-details helper.
    automaticallyVerifiable: false
    advisoryOnly: true
    # Optional contradiction detection pair:
    # conflictKey: error-envelope-format
    # stance: problem-details
```

Rules are validated against `EngineeringRuleSchema` (`src/rules/types.ts`). Invalid files produce clear warnings without crashing scans.

To detect conflicting rules, assign identical `conflictKey` values and distinct `stance` values; `devcontext rules conflicts` will flag them with exit code `2`.
