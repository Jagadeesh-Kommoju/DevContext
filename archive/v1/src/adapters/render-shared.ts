import type { ProjectContext } from "../context/index.js";

const MAX_AGENTS_BYTES = 28_000; // Safely below Codex default 32 KiB project_doc_max_bytes cap.

function formatEvidenceRef(sources: readonly { source: string; location?: string }[]): string {
  const unique = Array.from(
    new Set(sources.map((s) => (s.location ? `${s.source}#${s.location}` : s.source))),
  );
  return unique.slice(0, 3).join(", ");
}

/**
 * Renders the canonical, evidence-backed AGENTS.md managed section.
 * Targets concise readability (<200 lines recommended by Claude Code and <32 KiB for Codex).
 */
export function renderAgentsMarkdown(context: ProjectContext): string {
  const lines: string[] = [];
  lines.push(`# ${context.project.name} — Project Context`);
  lines.push("");
  if (context.project.description) {
    lines.push(context.project.description);
    lines.push("");
  }
  lines.push(
    "> Generated deterministically from repository evidence by DevContext. Unknown items are explicitly listed rather than guessed. Verify commands before running them.",
  );
  lines.push("");

  // Verified Stack
  const stackCategories = new Set([
    "language",
    "framework",
    "package-manager",
    "runtime",
    "build-tool",
    "testing",
    "database",
    "orm",
    "deployment",
    "docker",
    "ci",
    "monorepo",
  ]);
  const stackFacts = context.facts.filter((f) => stackCategories.has(f.category));
  lines.push("## Detected Stack & Tooling");
  lines.push("");
  if (stackFacts.length === 0) {
    lines.push("- No supported stack manifests detected yet (basic scan completed).");
  } else {
    for (const fact of stackFacts.slice(0, 28)) {
      const ver = fact.version ? ` \`${fact.version}\`` : "";
      const support = fact.supportLevel === "basic" ? " *(basic detection)*" : "";
      const ref = formatEvidenceRef(fact.evidence);
      lines.push(`- **${fact.name}**: ${fact.value}${ver}${support} *(source: \`${ref}\`)*`);
    }
    if (stackFacts.length > 28) {
      lines.push(`- ...and ${stackFacts.length - 28} more facts in \`.devcontext/context.json\`.`);
    }
  }
  lines.push("");

  // Commands
  const primaryCmds = context.commands.filter((c) => c.category !== "other");
  lines.push("## Available Commands");
  lines.push("");
  if (primaryCmds.length === 0) {
    lines.push("- No standard scripts detected in `package.json`.");
  } else {
    for (const cmd of primaryCmds.slice(0, 16)) {
      lines.push(`- \`${cmd.command}\` — ${cmd.category} *(from \`${cmd.source}\`)*`);
    }
  }
  lines.push("");

  // Structure & Entry Points
  lines.push("## Repository Layout");
  lines.push("");
  if (context.architecture.topLevelDirectories.length > 0) {
    lines.push(
      `- Top-level directories: ${context.architecture.topLevelDirectories
        .slice(0, 16)
        .map((d) => `\`${d}/\``)
        .join(", ")}`,
    );
  }
  if (context.architecture.entryPoints.length > 0) {
    lines.push(
      `- Entry points: ${context.architecture.entryPoints
        .slice(0, 8)
        .map((e) => `\`${e}\``)
        .join(", ")}`,
    );
  }
  if (context.architecture.isMonorepo && context.architecture.workspaceMembers.length > 0) {
    lines.push("- Workspace packages:");
    for (const member of context.architecture.workspaceMembers.slice(0, 12)) {
      const fw = member.frameworks.length > 0 ? ` (${member.frameworks.join(", ")})` : "";
      lines.push(`  - \`${member.relPath}/\` — ${member.name}${fw}`);
    }
  }
  lines.push("");

  // Accepted Architecture Decisions
  const accepted = context.decisions.filter((d) => d.status === "accepted");
  if (accepted.length > 0) {
    lines.push("## Accepted Architecture Decisions");
    lines.push("");
    for (const adr of accepted.slice(0, 12)) {
      const summary = adr.decision.replace(/\s+/g, " ").slice(0, 140);
      lines.push(`- **${adr.id} — ${adr.title}**: ${summary} *(\`${adr.filePath}\`)*`);
    }
    lines.push("");
  }

  // Developer Conventions & Engineering Rules
  if (context.codingConventions.length > 0 || context.databaseConventions.length > 0) {
    lines.push("## Recorded Conventions");
    lines.push("");
    for (const line of [...context.codingConventions, ...context.databaseConventions].slice(
      0,
      12,
    )) {
      lines.push(`- ${line}`);
    }
    lines.push("");
  }

  if (context.recommendations.length > 0) {
    lines.push("## Engineering Standards");
    lines.push("");
    for (const rec of context.recommendations.slice(0, 14)) {
      const kind = rec.automaticallyVerifiable ? "verifiable" : "advisory";
      lines.push(`- [${rec.severity}/${kind}] **${rec.title}** — ${rec.remediation}`);
    }
    if (context.recommendations.length > 14) {
      lines.push(
        `- ...and ${context.recommendations.length - 14} more active rules in \`devcontext rules\`.`,
      );
    }
    lines.push("");
  }

  // Honest Unknowns, Unsupported Tech & Conflicts
  if (
    context.unknowns.length > 0 ||
    context.conflicts.length > 0 ||
    context.unsupportedTechnologies.length > 0
  ) {
    lines.push("## Unknowns, Conflicts & Limits");
    lines.push("");
    for (const conflict of context.conflicts.slice(0, 6)) {
      lines.push(
        `- **CONFLICT (${conflict.severity})**: ${conflict.title} — ${conflict.description}`,
      );
    }
    for (const unk of context.unknowns.slice(0, 6)) {
      lines.push(`- **Unknown (${unk.topic})**: ${unk.reason}`);
    }
    for (const unsup of context.unsupportedTechnologies.slice(0, 4)) {
      lines.push(`- **Limit**: ${unsup}`);
    }
    lines.push("");
  }

  lines.push("## Maintenance");
  lines.push("");
  lines.push(
    "- Run `devcontext check` to detect drift between these instructions and the repository.",
  );
  lines.push("- Run `devcontext sync --dry-run` to preview updates before applying.");
  lines.push("- Never place credentials, tokens, or `.env` values in instruction files.");

  let output = lines.join("\n");
  if (Buffer.byteLength(output, "utf8") > MAX_AGENTS_BYTES) {
    const notice =
      "\n\n*(Truncated to stay under the 32 KiB assistant instruction budget. Inspect `.devcontext/context.json` for full details.)*";
    while (Buffer.byteLength(`${output}${notice}`, "utf8") > MAX_AGENTS_BYTES) {
      output = output.slice(0, Math.floor(output.length * 0.9));
    }
    output = `${output.trimEnd()}${notice}`;
  }

  return output;
}

/**
 * Thin pointer section for native assistant files when `AGENTS.md` is enabled,
 * avoiding duplicate prose and keeping files concise.
 */
export function renderThinPointer(
  context: ProjectContext,
  heading: string,
  hasSharedAgentsMd: boolean,
  extraGuidance: string[],
): string {
  if (!hasSharedAgentsMd) {
    return renderAgentsMarkdown(context);
  }

  const primaryCmds = context.commands
    .filter(
      (c) =>
        c.category === "test" ||
        c.category === "typecheck" ||
        c.category === "lint" ||
        c.category === "build",
    )
    .slice(0, 5);

  const lines: string[] = [
    `## ${heading}`,
    "",
    `Read \`AGENTS.md\` at the repository root as the canonical project context for **${context.project.name}**.`,
    "Do not duplicate full context here; keep tool-specific overrides concise.",
  ];

  if (primaryCmds.length > 0) {
    lines.push("");
    lines.push("Quick verification commands:");
    for (const cmd of primaryCmds) {
      lines.push(`- \`${cmd.command}\` (${cmd.category})`);
    }
  }

  if (extraGuidance.length > 0) {
    lines.push("");
    for (const g of extraGuidance) {
      lines.push(`- ${g}`);
    }
  }

  return lines.join("\n");
}
