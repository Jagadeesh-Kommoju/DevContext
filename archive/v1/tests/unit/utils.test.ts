import * as fs from "node:fs/promises";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  DevContextError,
  ExitCode,
  createTheme,
  createUnifiedDiff,
  detectSecrets,
  isProbablyBinary,
  isSafeCommandName,
  isSensitivePath,
  mapWithConcurrency,
  redactSecrets,
  resolveContainedPath,
  runSafeCommand,
  safeReadJsonFile,
  safeReadTextFile,
  safeWriteFileAtomic,
  sha256,
  shortHash,
  shouldUseColor,
  stableStringify,
  throwIfAborted,
} from "../../src/utils/index.js";
import { createTempRepo, readText, removeDir } from "../helpers.js";

const tempDirs: string[] = [];
async function makeRepo(files: Record<string, string | Buffer> = {}): Promise<string> {
  const dir = await createTempRepo(files);
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await removeDir(dir);
    }
  }
});

describe("utils/hash", () => {
  it("produces deterministic canonical JSON regardless of key order", () => {
    const a = stableStringify({ b: 2, a: { y: 1, x: 2 }, u: undefined });
    const b = stableStringify({ a: { x: 2, y: 1 }, b: 2 });
    expect(a).toBe(b);
    expect(sha256(a)).toBe(sha256(b));
    expect(shortHash("abc", 8)).toHaveLength(8);
  });
});

describe("utils/fs-safety", () => {
  it("blocks path traversal and null bytes", async () => {
    const repo = await makeRepo({ "a.txt": "ok" });
    await expect(resolveContainedPath(repo, "../outside.txt")).rejects.toThrow(DevContextError);
    await expect(resolveContainedPath(repo, "bad\0path.txt")).rejects.toThrow(DevContextError);
    const ok = await resolveContainedPath(repo, "nested/new.txt");
    expect(ok.startsWith(await fs.realpath(repo))).toBe(true);
  });

  it("reads text, rejects binary, oversized, and invalid JSON gracefully", async () => {
    const repo = await makeRepo({
      "hello.txt": "hello world",
      "bin.dat": Buffer.from([0x00, 0x01, 0x02, 0x03]),
      "big.txt": "x".repeat(2048),
      "bad.json": "{not valid json",
      "bom.json": '\uFEFF{"ok":true}',
    });

    const ok = await safeReadTextFile(repo, "hello.txt");
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.content).toBe("hello world");
    }

    const bin = await safeReadTextFile(repo, "bin.dat");
    expect(bin.ok).toBe(false);
    if (!bin.ok) {
      expect(bin.reason).toBe("binary");
    }
    expect(isProbablyBinary(Buffer.from("plain ascii\nline 2"))).toBe(false);

    const big = await safeReadTextFile(repo, "big.txt", { maxBytes: 1024 });
    expect(big.ok).toBe(false);
    if (!big.ok) {
      expect(big.reason).toBe("too-large");
    }

    const bad = await safeReadJsonFile(repo, "bad.json");
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      expect(bad.reason).toBe("invalid-json");
    }

    const bom = await safeReadJsonFile(repo, "bom.json");
    expect(bom.ok).toBe(true);
    if (bom.ok) {
      expect(bom.data).toEqual({ ok: true });
    }
  });

  it("writes atomically and preserves Unicode paths", async () => {
    const repo = await makeRepo();
    await safeWriteFileAtomic(repo, "docs/日本語/notes.md", "updated content");
    expect(await readText(repo, "docs/日本語/notes.md")).toBe("updated content");
    // Ensure no leftover temp files.
    const entries = await fs.readdir(path.join(repo, "docs", "日本語"));
    expect(entries).toEqual(["notes.md"]);
  });

  it("refuses writes outside repository root", async () => {
    const repo = await makeRepo();
    await expect(safeWriteFileAtomic(repo, "../escape.txt", "no")).rejects.toThrow(DevContextError);
  });

  it("respects bounded concurrency and cancellation", async () => {
    let active = 0;
    let peak = 0;
    const out = await mapWithConcurrency([1, 2, 3, 4, 5, 6], 2, async (n) => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 15));
      active -= 1;
      return n * 10;
    });
    expect(out).toEqual([10, 20, 30, 40, 50, 60]);
    expect(peak).toBeLessThanOrEqual(2);

    const ac = new AbortController();
    ac.abort();
    expect(() => throwIfAborted(ac.signal)).toThrow(DevContextError);
    await expect(mapWithConcurrency([1, 2], 2, async (n) => n, ac.signal)).rejects.toMatchObject({
      exitCode: ExitCode.Cancelled,
    });
  });
});

describe("utils/secrets", () => {
  it("flags sensitive file paths while permitting .env.example", () => {
    expect(isSensitivePath(".env")).toBe(true);
    expect(isSensitivePath(".env.local")).toBe(true);
    expect(isSensitivePath(".env.example")).toBe(false);
    expect(isSensitivePath("certs/server.pem")).toBe(true);
    expect(isSensitivePath("keys/deploy.key")).toBe(true);
    expect(isSensitivePath(".aws/credentials")).toBe(true);
    expect(isSensitivePath(".npmrc")).toBe(true);
    expect(isSensitivePath("service-account-prod.json")).toBe(true);
    expect(isSensitivePath("src/index.ts")).toBe(false);
  });

  it("detects and redacts synthetic secret patterns without exposing values", () => {
    const fakeAws = `AKIA${"1234567890ABCDEF"}`;
    const fakeToken = `ghp_${"abcdefghijklmnopqrstuvwxyz123456"}`;
    const fakeDbUrl = "postgres://admin:supersecretpw@db.example.local:5432/app";
    const sample = `aws=${fakeAws}\ntok=${fakeToken}\ndb=${fakeDbUrl}\npassword="mySuperSecretValue99"\npassword="example_placeholder_value"`;

    const hits = detectSecrets(sample);
    expect(hits.some((h) => h.kind === "aws-access-key")).toBe(true);
    expect(hits.some((h) => h.kind === "github-token")).toBe(true);
    expect(hits.some((h) => h.kind === "url-with-password")).toBe(true);
    expect(hits.some((h) => h.kind === "credential-assignment")).toBe(true);

    const redacted = redactSecrets(sample);
    expect(redacted).not.toContain(fakeAws);
    expect(redacted).not.toContain(fakeToken);
    expect(redacted).not.toContain("supersecretpw");
    expect(redacted).not.toContain("mySuperSecretValue99");
    expect(redacted).toContain("example_placeholder_value");
  });
});

describe("utils/diff and utils/ansi", () => {
  it("generates accurate unified diffs and returns unchanged when equal", () => {
    const same = createUnifiedDiff("a.md", "line1\nline2\n", "line1\r\nline2\r\n");
    expect(same.changed).toBe(false);

    const diff = createUnifiedDiff("a.md", "a\nb\nc\n", "a\nB\nc\nd\n");
    expect(diff.changed).toBe(true);
    expect(diff.addedLines).toBe(2);
    expect(diff.removedLines).toBe(1);
    expect(diff.unified).toContain("--- a/a.md");
    expect(diff.unified).toContain("+++ b/a.md");
    expect(diff.unified).toContain("-b");
    expect(diff.unified).toContain("+B");
  });

  it("disables ANSI codes when requested", () => {
    expect(shouldUseColor(true)).toBe(false);
    const plain = createTheme(false);
    expect(plain.green("[PASS]")).toBe("[PASS]");
    const colored = createTheme(true);
    expect(colored.green("[PASS]")).toContain("\u001b[32m");
  });
});

describe("utils/process", () => {
  it("rejects unsafe command names and cwd outside repo", async () => {
    const repo = await makeRepo();
    expect(isSafeCommandName("npm")).toBe(true);
    expect(isSafeCommandName("sh;rm")).toBe(false);
    await expect(
      runSafeCommand({
        command: "node",
        args: ["-e", "process.exit(0)"],
        cwd: path.dirname(repo),
        repoRoot: repo,
      }),
    ).rejects.toThrow(DevContextError);
  });

  it("enforces timeout and caps output while redacting secrets", async () => {
    const repo = await makeRepo();
    const ok = await runSafeCommand({
      command: process.execPath,
      args: ["-e", "console.log('AKIA' + '1234567890ABCDEF')"],
      cwd: repo,
      repoRoot: repo,
      timeoutMs: 5000,
    });
    expect(ok.exitCode).toBe(0);
    expect(ok.stdout).not.toContain("AKIA1234567890ABCDEF");
    expect(ok.stdout).toContain("[REDACTED:aws-access-key]");

    const truncated = await runSafeCommand({
      command: process.execPath,
      args: ["-e", "process.stdout.write('x'.repeat(20000))"],
      cwd: repo,
      repoRoot: repo,
      maxOutputBytes: 1024,
    });
    expect(truncated.truncated).toBe(true);
    expect(truncated.stdout.length).toBeLessThanOrEqual(1024);

    const timedOut = await runSafeCommand({
      command: process.execPath,
      args: ["-e", "setTimeout(() => {}, 10000)"],
      cwd: repo,
      repoRoot: repo,
      timeoutMs: 200,
    });
    expect(timedOut.timedOut).toBe(true);
  });
});
