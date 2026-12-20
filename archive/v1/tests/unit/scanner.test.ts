import * as fs from "node:fs/promises";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { scanRepository } from "../../src/scanner/index.js";
import { DevContextError, ExitCode } from "../../src/utils/index.js";
import { createTempRepo, removeDir } from "../helpers.js";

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

describe("scanner/scanRepository", () => {
  it("respects .gitignore, .devcontextignore, excluded dirs, binary, oversized, and sensitive files", async () => {
    const repo = await makeRepo({
      ".gitignore": "ignored.log\ntmp-out/\n",
      ".devcontextignore": "private-notes.md\n",
      "src/index.ts": "export const x = 1;\n",
      "src/café-模块.ts": "export const unicode = true;\n",
      "ignored.log": "skip me",
      "tmp-out/a.txt": "skip dir",
      "private-notes.md": "skip devcontextignore",
      "node_modules/pkg/index.js": "skip dep dir",
      "dist/index.js": "skip artifact",
      ".env": "SECRET_KEY=should_never_be_read",
      "keys/prod.pem": "-----BEGIN PRIVATE KEY-----",
      "assets/logo.png": Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x00]),
      "huge.txt": "a".repeat(4096),
      "package.json": JSON.stringify({ name: "scan-test" }),
    });

    const result = await scanRepository(repo, { maxFileBytes: 2048, incremental: false });
    expect(result.fileSet.has("src/index.ts")).toBe(true);
    expect(result.fileSet.has("src/café-模块.ts")).toBe(true);
    expect(result.fileSet.has("package.json")).toBe(true);

    expect(result.fileSet.has("ignored.log")).toBe(false);
    expect(result.fileSet.has("tmp-out/a.txt")).toBe(false);
    expect(result.fileSet.has("private-notes.md")).toBe(false);
    expect(result.fileSet.has("node_modules/pkg/index.js")).toBe(false);
    expect(result.fileSet.has("dist/index.js")).toBe(false);
    expect(result.fileSet.has(".env")).toBe(false);
    expect(result.fileSet.has("keys/prod.pem")).toBe(false);
    expect(result.fileSet.has("assets/logo.png")).toBe(false);
    expect(result.fileSet.has("huge.txt")).toBe(false);

    expect(result.skipped.sensitive).toBeGreaterThanOrEqual(2);
    expect(result.skipped.binary).toBe(1);
    expect(result.skipped.tooLarge).toBe(1);
    expect(result.skipped.ignored).toBeGreaterThanOrEqual(4);
  });

  it("supports incremental cache reuse and detects manifest changes", async () => {
    const repo = await makeRepo({
      "package.json": JSON.stringify({ name: "inc", version: "1.0.0" }),
      "src/a.ts": "export const a = 1;\n",
      "src/b.ts": "export const b = 2;\n",
    });

    const first = await scanRepository(repo, { incremental: true, saveCache: true });
    expect(first.cacheMisses).toBe(3);

    const second = await scanRepository(repo, { incremental: true, saveCache: true });
    expect(second.cacheHits).toBe(3);
    expect(second.fingerprint).toBe(first.fingerprint);

    await fs.writeFile(
      path.join(repo, "package.json"),
      JSON.stringify({ name: "inc", version: "2.0.0", dependencies: { zod: "^4.0.0" } }),
      "utf8",
    );
    const third = await scanRepository(repo, { incremental: true, saveCache: true });
    expect(third.fingerprint).not.toBe(first.fingerprint);
    expect(third.cacheMisses).toBeGreaterThanOrEqual(1);
  });

  it("supports cancellation via AbortSignal", async () => {
    const repo = await makeRepo({ "a.ts": "export {};" });
    const ac = new AbortController();
    ac.abort();
    await expect(scanRepository(repo, { signal: ac.signal })).rejects.toMatchObject({
      exitCode: ExitCode.Cancelled,
    });
  });

  it("skips symlink escapes and symlink loops when symlinks are supported", async () => {
    const outside = await makeRepo({ "secret.txt": "outside-secret" });
    const repo = await makeRepo({ "src/main.ts": "export const ok = true;\n" });

    let symlinkCreated = false;
    try {
      await fs.symlink(path.join(outside, "secret.txt"), path.join(repo, "escape.txt"), "file");
      await fs.symlink(path.join(repo, "src"), path.join(repo, "src", "loop"), "dir");
      symlinkCreated = true;
    } catch {
      // Unprivileged Windows environments may deny file symlink creation.
    }

    const result = await scanRepository(repo, { incremental: false });
    expect(result.fileSet.has("src/main.ts")).toBe(true);
    expect(result.fileSet.has("escape.txt")).toBe(false);
    if (symlinkCreated) {
      expect(result.skipped.symlinkEscape).toBe(1);
      expect(result.skipped.symlinkLoop).toBe(1);
    }
  });

  it("never executes scripts in package.json during scanning", async () => {
    const marker = path.join(await makeRepo(), "EXECUTED_BAD.txt");
    const repo = await makeRepo({
      "package.json": JSON.stringify({
        name: "untrusted",
        scripts: {
          postinstall: `node -e "require('fs').writeFileSync(${JSON.stringify(marker)}, 'pwned')"`,
          test: `node -e "require('fs').writeFileSync(${JSON.stringify(marker)}, 'pwned')"`,
        },
      }),
    });

    await scanRepository(repo);
    await expect(fs.access(marker)).rejects.toThrow();
    expect(DevContextError).toBeDefined();
  });
});
