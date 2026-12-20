import { normalizeRelPath } from "./fs-safety.js";

const SENSITIVE_BASENAMES = new Set([
  ".env",
  ".npmrc",
  ".pypirc",
  ".netrc",
  ".git-credentials",
  ".htpasswd",
  ".pgpass",
  "credentials.json",
  "token.json",
  "tokens.json",
  "kubeconfig",
  "id_rsa",
  "id_dsa",
  "id_ecdsa",
  "id_ed25519",
  "secrets.json",
  "secrets.yaml",
  "secrets.yml",
  "secret.json",
  "secret.yaml",
  "secret.yml",
]);

const ALLOWED_ENV_EXAMPLES = new Set([".env.example", ".env.sample", ".env.template", ".env.dist"]);

const SENSITIVE_EXTENSIONS = [
  ".pem",
  ".key",
  ".p12",
  ".pfx",
  ".jks",
  ".keystore",
  ".kdbx",
  ".ovpn",
  ".ppk",
];

const SENSITIVE_DIR_SEGMENTS = new Set([".ssh", ".gnupg", ".aws", ".gcloud", ".azure"]);

export function isSensitivePath(relPath: string): boolean {
  const normalized = normalizeRelPath(relPath).toLowerCase();
  const segments = normalized.split("/");
  const base = segments[segments.length - 1] ?? "";

  if (ALLOWED_ENV_EXAMPLES.has(base)) {
    return false;
  }

  if (base === ".env" || base.startsWith(".env.")) {
    return true;
  }

  if (SENSITIVE_BASENAMES.has(base)) {
    return true;
  }

  if (base.startsWith("service-account") && base.endsWith(".json")) {
    return true;
  }

  if (base.startsWith("id_rsa") || base.startsWith("id_ed25519") || base.startsWith("id_ecdsa")) {
    return true;
  }

  if (SENSITIVE_EXTENSIONS.some((ext) => base.endsWith(ext))) {
    return true;
  }

  // Flag known credential directories (e.g., .aws/credentials, .ssh/config)
  for (let i = 0; i < segments.length - 1; i += 1) {
    const seg = segments[i];
    if (seg !== undefined && SENSITIVE_DIR_SEGMENTS.has(seg)) {
      return true;
    }
  }

  return false;
}

export interface SecretFinding {
  kind: string;
  line: number;
}

interface SecretRule {
  kind: string;
  pattern: RegExp;
}

const SECRET_RULES: readonly SecretRule[] = [
  {
    kind: "private-key-block",
    pattern: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/g,
  },
  {
    kind: "aws-access-key",
    pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
  },
  {
    kind: "github-token",
    pattern: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}\b/g,
  },
  {
    kind: "github-fine-grained-token",
    pattern: /\bgithub_pat_[A-Za-z0-9_]{30,}\b/g,
  },
  {
    kind: "slack-token",
    pattern: /\bxox[baprs]-[A-Za-z0-9-]{20,}\b/g,
  },
  {
    kind: "api-key-sk",
    pattern: /\bsk-[A-Za-z0-9_-]{24,}\b/g,
  },
  {
    kind: "google-api-key",
    pattern: /\bAIza[0-9A-Za-z_-]{35}\b/g,
  },
  {
    kind: "stripe-secret-key",
    pattern: /\bsk_(?:live|test)_[0-9A-Za-z]{20,}\b/g,
  },
  {
    kind: "credential-assignment",
    pattern:
      /\b(?:password|passwd|api[_-]?key|secret[_-]?key|access[_-]?token|auth[_-]?token|client[_-]?secret)\s*[:=]\s*["'](?!your[_-]|example|changeme|placeholder|replace[_-]|<|\$\{|process\.env)[^"'\r\n]{12,}["']/gi,
  },
  {
    kind: "url-with-password",
    pattern:
      /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|https?):\/\/[^/\s:@]+:[^/\s@]{6,}@/gi,
  },
];

export function detectSecrets(text: string): SecretFinding[] {
  const findings: SecretFinding[] = [];
  const lines = text.split(/\r?\n/);

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    for (const rule of SECRET_RULES) {
      rule.pattern.lastIndex = 0;
      if (rule.pattern.test(line)) {
        findings.push({ kind: rule.kind, line: i + 1 });
      }
    }
  }
  return findings;
}

export function redactSecrets(text: string): string {
  let result = text;
  for (const rule of SECRET_RULES) {
    rule.pattern.lastIndex = 0;
    if (rule.kind === "credential-assignment") {
      result = result.replace(rule.pattern, (match) => {
        const sepIdx = match.search(/[:=]/);
        if (sepIdx === -1) {
          return "[REDACTED]";
        }
        return `${match.slice(0, sepIdx + 1)} "[REDACTED]"`;
      });
    } else if (rule.kind === "url-with-password") {
      result = result.replace(rule.pattern, (match) => {
        const protoIdx = match.indexOf("://");
        const colonIdx = match.indexOf(":", protoIdx + 3);
        return `${match.slice(0, colonIdx + 1)}[REDACTED]@`;
      });
    } else {
      result = result.replace(rule.pattern, `[REDACTED:${rule.kind}]`);
    }
  }
  return result;
}
