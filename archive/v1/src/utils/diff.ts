export interface DiffSummary {
  changed: boolean;
  addedLines: number;
  removedLines: number;
  unified: string;
}

const MAX_LCS_CELLS = 250_000;

function splitLines(content: string): string[] {
  if (content === "") {
    return [];
  }
  const normalized = content.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  if (lines[lines.length - 1] === "") {
    lines.pop();
  }
  return lines;
}

type EditOp =
  | { type: "equal"; line: string }
  | { type: "remove"; line: string }
  | { type: "add"; line: string };

function computeEdits(before: string[], after: string[]): EditOp[] {
  // Trim common prefix and suffix to shrink DP table dramatically.
  let prefix = 0;
  while (prefix < before.length && prefix < after.length && before[prefix] === after[prefix]) {
    prefix += 1;
  }

  let suffix = 0;
  while (
    suffix < before.length - prefix &&
    suffix < after.length - prefix &&
    before[before.length - 1 - suffix] === after[after.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  const midA = before.slice(prefix, before.length - suffix);
  const midB = after.slice(prefix, after.length - suffix);

  const ops: EditOp[] = [];
  for (let i = 0; i < prefix; i += 1) {
    ops.push({ type: "equal", line: before[i] ?? "" });
  }

  if (midA.length === 0 && midB.length === 0) {
    // identical
  } else if (midA.length * midB.length > MAX_LCS_CELLS) {
    for (const line of midA) {
      ops.push({ type: "remove", line });
    }
    for (const line of midB) {
      ops.push({ type: "add", line });
    }
  } else {
    const m = midA.length;
    const n = midB.length;
    const width = n + 1;
    const table = new Int32Array((m + 1) * width);

    for (let i = m - 1; i >= 0; i -= 1) {
      for (let j = n - 1; j >= 0; j -= 1) {
        if (midA[i] === midB[j]) {
          table[i * width + j] = (table[(i + 1) * width + (j + 1)] ?? 0) + 1;
        } else {
          const down = table[(i + 1) * width + j] ?? 0;
          const right = table[i * width + (j + 1)] ?? 0;
          table[i * width + j] = down >= right ? down : right;
        }
      }
    }

    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (midA[i] === midB[j]) {
        ops.push({ type: "equal", line: midA[i] ?? "" });
        i += 1;
        j += 1;
      } else if ((table[(i + 1) * width + j] ?? 0) >= (table[i * width + (j + 1)] ?? 0)) {
        ops.push({ type: "remove", line: midA[i] ?? "" });
        i += 1;
      } else {
        ops.push({ type: "add", line: midB[j] ?? "" });
        j += 1;
      }
    }
    while (i < m) {
      ops.push({ type: "remove", line: midA[i] ?? "" });
      i += 1;
    }
    while (j < n) {
      ops.push({ type: "add", line: midB[j] ?? "" });
      j += 1;
    }
  }

  for (let i = before.length - suffix; i < before.length; i += 1) {
    ops.push({ type: "equal", line: before[i] ?? "" });
  }

  return ops;
}

export function createUnifiedDiff(
  filePath: string,
  beforeContent: string,
  afterContent: string,
  contextLines = 3,
): DiffSummary {
  if (beforeContent.replace(/\r\n/g, "\n") === afterContent.replace(/\r\n/g, "\n")) {
    return { changed: false, addedLines: 0, removedLines: 0, unified: "" };
  }

  const beforeLines = splitLines(beforeContent);
  const afterLines = splitLines(afterContent);
  const ops = computeEdits(beforeLines, afterLines);

  let addedLines = 0;
  let removedLines = 0;
  const changedIndices: number[] = [];

  for (let i = 0; i < ops.length; i += 1) {
    const op = ops[i];
    if (op?.type === "add") {
      addedLines += 1;
      changedIndices.push(i);
    } else if (op?.type === "remove") {
      removedLines += 1;
      changedIndices.push(i);
    }
  }

  if (changedIndices.length === 0) {
    return { changed: false, addedLines: 0, removedLines: 0, unified: "" };
  }

  // Group changed indices into contiguous hunks with surrounding context.
  const hunks: { start: number; end: number }[] = [];
  for (const idx of changedIndices) {
    const start = Math.max(0, idx - contextLines);
    const end = Math.min(ops.length - 1, idx + contextLines);
    const last = hunks[hunks.length - 1];
    if (last && start <= last.end + 1) {
      last.end = Math.max(last.end, end);
    } else {
      hunks.push({ start, end });
    }
  }

  const output: string[] = [`--- a/${filePath}`, `+++ b/${filePath}`];

  for (const hunk of hunks) {
    let oldLine = 1;
    let newLine = 1;
    for (let i = 0; i < hunk.start; i += 1) {
      const op = ops[i];
      if (op?.type === "equal") {
        oldLine += 1;
        newLine += 1;
      } else if (op?.type === "remove") {
        oldLine += 1;
      } else if (op?.type === "add") {
        newLine += 1;
      }
    }

    let oldCount = 0;
    let newCount = 0;
    const hunkLines: string[] = [];
    for (let i = hunk.start; i <= hunk.end; i += 1) {
      const op = ops[i];
      if (!op) {
        continue;
      }
      if (op.type === "equal") {
        oldCount += 1;
        newCount += 1;
        hunkLines.push(` ${op.line}`);
      } else if (op.type === "remove") {
        oldCount += 1;
        hunkLines.push(`-${op.line}`);
      } else {
        newCount += 1;
        hunkLines.push(`+${op.line}`);
      }
    }

    output.push(`@@ -${oldLine},${oldCount} +${newLine},${newCount} @@`);
    output.push(...hunkLines);
  }

  return {
    changed: true,
    addedLines,
    removedLines,
    unified: `${output.join("\n")}\n`,
  };
}
