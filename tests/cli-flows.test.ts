import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runCli } from "../src/cli.js";
import type { CliIo } from "../src/cli.js";
import {
  EXIT,
  hasSecretLikeContent,
  redactSensitiveText,
  resolveStateDir,
  withStateLock,
} from "../src/index.js";

const tempDirs: string[] = [];
async function makeTmp(prefix = "devctx-flows-"): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }
});

function capture(
  isTTY = false,
  answers: string[] = [],
): {
  io: CliIo;
  stdout: () => string;
  stderr: () => string;
} {
  let out = "";
  let err = "";
  const q = [...answers];
  return {
    io: {
      stdout: (t) => {
        out += t;
      },
      stderr: (t) => {
        err += t;
      },
      isTTY,
      prompt: () => Promise.resolve(q.shift() ?? ""),
    },
    stdout: () => out,
    stderr: () => err,
  };
}

describe("in-process CLI flows, rendering, redaction, and lock contention", () => {
  it("exercises demo, help, version, doctor, capture, replay, review dismiss/cancel, check plain text, incomplete syntax (exit 3), and dry-run", async () => {
    const stateDir = await makeTmp("flow-state-");
    const proj = await makeTmp("flow-proj-");
    await fs.mkdir(path.join(proj, "src"), { recursive: true });
    await fs.writeFile(
      path.join(proj, "src/before.ts"),
      "export const f = (s: { reminderMinutes?: number | null }) => s.reminderMinutes || 15;\n",
      "utf8",
    );
    await fs.writeFile(
      path.join(proj, "src/after.ts"),
      "export const f = (s: { reminderMinutes?: number | null }) => s.reminderMinutes ?? 15;\n",
      "utf8",
    );
    await fs.writeFile(
      path.join(proj, "src/broken.ts"),
      "export const bad = s.reminderMinutes || ;\n",
      "utf8",
    );
    await fs.writeFile(
      path.join(proj, "src/target.ts"),
      "export const g = (s: { reminderMinutes?: number | null }) => s.reminderMinutes || 30;\n",
      "utf8",
    );

    const prev = process.env.DEVCONTEXT_STATE_DIR;
    process.env.DEVCONTEXT_STATE_DIR = stateDir;
    try {
      expect(resolveStateDir()).toBe(path.resolve(stateDir));
      expect(await runCli(["--help"], capture().io)).toBe(EXIT.OK);
      expect(await runCli(["--version"], capture().io)).toBe(EXIT.OK);
      const demo = capture();
      expect(await runCli(["demo"], demo.io)).toBe(EXIT.OK);
      expect(demo.stdout()).toContain("NO REAL APPROVAL GRANTED");

      expect(await runCli(["doctor", "--project", proj], capture().io)).toBe(EXIT.OK);
      expect(await runCli(["list", "--project", proj], capture().io)).toBe(EXIT.OK);
      expect(await runCli(["unknown-cmd"], capture().io)).toBe(EXIT.INVALID_USAGE);

      // Dry-run capture
      expect(
        await runCli(
          [
            "capture",
            "--project",
            proj,
            "--before",
            "src/before.ts",
            "--after",
            "src/after.ts",
            "--scope",
            "src/target.ts",
            "--dry-run",
          ],
          capture().io,
        ),
      ).toBe(EXIT.OK);

      // Real capture (plain text)
      const cap = capture();
      expect(
        await runCli(
          [
            "capture",
            "--project",
            proj,
            "--before",
            "src/before.ts",
            "--after",
            "src/after.ts",
            "--scope",
            "src/target.ts",
          ],
          cap.io,
        ),
      ).toBe(EXIT.OK);
      const idMatch = /lsn_[0-9a-f]{16}/.exec(cap.stdout());
      expect(idMatch).not.toBeNull();
      const id = idMatch?.[0] ?? "";

      // Capture unsupported -> advisory only
      const adv = capture();
      expect(
        await runCli(
          [
            "capture",
            "--project",
            proj,
            "--before",
            "src/after.ts",
            "--after",
            "src/after.ts",
            "--scope",
            "src/target.ts",
          ],
          adv.io,
        ),
      ).toBe(EXIT.OK);
      expect(adv.stdout()).toContain("advisory");

      // Replay plain text
      const rep = capture();
      expect(
        await runCli(
          ["replay", id, "--project", proj, "--before", "src/before.ts", "--after", "src/after.ts"],
          rep.io,
        ),
      ).toBe(EXIT.OK);
      expect(rep.stdout()).toContain("Overall static replay: PASS");

      // Interactive review cancel -> stays proposed
      expect(await runCli(["review", id, "--project", proj], capture(true, ["NOPE"]).io)).toBe(
        EXIT.INCOMPLETE_OR_SAFETY,
      );

      // Interactive review dry-run
      expect(await runCli(["review", id, "--project", proj, "--dry-run"], capture(true).io)).toBe(
        EXIT.OK,
      );

      // Interactive review approve
      expect(
        await runCli(["review", id, "--project", proj], capture(true, [`APPROVE ${id}@r1`]).io),
      ).toBe(EXIT.OK);

      // Check plain text finding (exit 0 advisory warning)
      const chk = capture();
      expect(await runCli(["check", "--project", proj, "--file", "src/target.ts"], chk.io)).toBe(
        EXIT.OK,
      );
      expect(chk.stdout()).toContain("[current-match]");

      // Check malformed syntax -> incomplete exit 3!
      const badChk = capture();
      expect(await runCli(["check", "--project", proj, "--file", "src/broken.ts"], badChk.io)).toBe(
        EXIT.INCOMPLETE_OR_SAFETY,
      );
      expect(badChk.stdout()).toContain("Incomplete: YES");

      // Context plain text & empty file
      expect(
        await runCli(["context", "--project", proj, "--file", "src/target.ts"], capture().io),
      ).toBe(EXIT.OK);
      expect(
        await runCli(["context", "--project", proj, "--file", "src/other.ts"], capture().io),
      ).toBe(EXIT.OK);

      // Suspend dry-run, dismiss, delete dry-run, delete --all dry-run
      expect(await runCli(["suspend", id, "--project", proj, "--dry-run"], capture().io)).toBe(
        EXIT.OK,
      );
      expect(await runCli(["review", id, "--project", proj, "--dismiss"], capture().io)).toBe(
        EXIT.OK,
      );
      expect(await runCli(["delete", id, "--project", proj, "--dry-run"], capture().io)).toBe(
        EXIT.OK,
      );
      expect(await runCli(["delete", "--all", "--dry-run"], capture().io)).toBe(EXIT.OK);
      expect(await runCli(["delete", id, "--project", proj], capture().io)).toBe(EXIT.OK);
    } finally {
      if (prev === undefined) {
        delete process.env.DEVCONTEXT_STATE_DIR;
      } else {
        process.env.DEVCONTEXT_STATE_DIR = prev;
      }
    }
  });

  it("redacts sensitive patterns and enforces active state-lock contention", async () => {
    const fakeAws = `AKIA${"1234567890ABCDEF"}`;
    const fakeUrl = "postgres://u:secretpass@db.local:5432/x";
    expect(hasSecretLikeContent(fakeAws)).toBe(true);
    expect(hasSecretLikeContent("const x = 1;")).toBe(false);
    expect(redactSensitiveText(`${fakeAws} ${fakeUrl} password="myLongSecretValue"`)).not.toContain(
      "secretpass",
    );
    expect(redactSensitiveText(fakeAws)).not.toContain(fakeAws);

    const stateDir = await makeTmp("lock-active-");
    await fs.writeFile(
      path.join(stateDir, "state.lock"),
      JSON.stringify({ pid: process.pid, at: Date.now() }),
      "utf8",
    );
    await expect(withStateLock(stateDir, () => Promise.resolve(1))).rejects.toThrow(/locked/i);
  });
});
