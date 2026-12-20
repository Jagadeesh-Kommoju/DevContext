import { spawn } from "node:child_process";
import * as path from "node:path";
import { DevContextError, isAbortError } from "./errors.js";
import { isPathInside } from "./fs-safety.js";
import { redactSecrets } from "./secrets.js";

export interface RunCommandOptions {
  command: string;
  args: string[];
  cwd: string;
  repoRoot: string;
  timeoutMs?: number;
  maxOutputBytes?: number;
  useShell?: boolean;
  signal?: AbortSignal;
  env?: Record<string, string | undefined>;
}

export interface RunCommandResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  durationMs: number;
  timedOut: boolean;
  truncated: boolean;
  cancelled: boolean;
  error?: string;
}

const DEFAULT_TIMEOUT_MS = 60_000;
const DEFAULT_MAX_OUTPUT_BYTES = 131_072; // 128 KiB

/**
 * Allowed executables for safe non-shell or package-script execution.
 * Prevents arbitrary shell metacharacter injection when running verification scripts.
 */
const SAFE_COMMAND_NAME = /^[A-Za-z0-9._-]+$/;

const SAFE_SHELL_ARG = /^[A-Za-z0-9._:@/-]+$/;

export function isSafeCommandName(command: string): boolean {
  return SAFE_COMMAND_NAME.test(command);
}

export async function runSafeCommand(options: RunCommandOptions): Promise<RunCommandResult> {
  const resolvedRoot = path.resolve(options.repoRoot);
  const resolvedCwd = path.resolve(options.cwd);
  if (!isPathInside(resolvedRoot, resolvedCwd)) {
    throw new DevContextError(
      "UNSAFE_CWD",
      `Refusing to run command outside repository root: ${options.cwd}`,
    );
  }

  const baseName = path.basename(options.command);
  if (!isSafeCommandName(baseName)) {
    throw new DevContextError(
      "UNSAFE_COMMAND",
      `Refusing to execute command with unexpected characters: ${options.command}`,
    );
  }

  if (options.useShell) {
    for (const arg of options.args) {
      if (!SAFE_SHELL_ARG.test(arg)) {
        throw new DevContextError(
          "UNSAFE_ARGUMENT",
          `Refusing to pass unsafe argument through shell: ${arg}`,
        );
      }
    }
  }

  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxOutputBytes = options.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES;
  const start = Date.now();

  if (options.signal?.aborted) {
    return {
      exitCode: null,
      stdout: "",
      stderr: "",
      durationMs: 0,
      timedOut: false,
      truncated: false,
      cancelled: true,
    };
  }

  return new Promise<RunCommandResult>((resolve) => {
    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let truncated = false;
    let timedOut = false;
    let cancelled = false;
    let settled = false;

    const spawnCommand =
      options.useShell && process.platform === "win32"
        ? (process.env.COMSPEC ?? "cmd.exe")
        : options.command;
    const spawnArgs =
      options.useShell && process.platform === "win32"
        ? ["/d", "/s", "/c", `${options.command} ${options.args.join(" ")}`]
        : options.args;

    const child = spawn(spawnCommand, spawnArgs, {
      cwd: resolvedCwd,
      shell: Boolean(options.useShell && process.platform !== "win32"),
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        NO_COLOR: "1",
        CI: process.env.CI ?? "1",
        ...options.env,
      },
    });

    const terminate = (): void => {
      try {
        if (process.platform === "win32" && child.pid !== undefined) {
          spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
            windowsHide: true,
            stdio: "ignore",
          });
        } else {
          child.kill("SIGTERM");
        }
      } catch {
        // Ignore kill failures on already-exited processes.
      }
    };

    const timer = setTimeout(() => {
      timedOut = true;
      terminate();
    }, timeoutMs);

    const onAbort = (): void => {
      cancelled = true;
      terminate();
    };
    options.signal?.addEventListener("abort", onAbort, { once: true });

    const finish = (exitCode: number | null, errorMessage?: string): void => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", onAbort);
      const stdout = redactSecrets(Buffer.concat(stdoutChunks).toString("utf8"));
      const stderr = redactSecrets(Buffer.concat(stderrChunks).toString("utf8"));
      resolve({
        exitCode,
        stdout,
        stderr,
        durationMs: Date.now() - start,
        timedOut,
        truncated,
        cancelled,
        error: errorMessage,
      });
    };

    child.stdout?.on("data", (chunk: Buffer) => {
      if (stdoutBytes >= maxOutputBytes) {
        truncated = true;
        return;
      }
      const remaining = maxOutputBytes - stdoutBytes;
      if (chunk.length > remaining) {
        stdoutChunks.push(chunk.subarray(0, remaining));
        stdoutBytes = maxOutputBytes;
        truncated = true;
      } else {
        stdoutChunks.push(chunk);
        stdoutBytes += chunk.length;
      }
    });

    child.stderr?.on("data", (chunk: Buffer) => {
      if (stderrBytes >= maxOutputBytes) {
        truncated = true;
        return;
      }
      const remaining = maxOutputBytes - stderrBytes;
      if (chunk.length > remaining) {
        stderrChunks.push(chunk.subarray(0, remaining));
        stderrBytes = maxOutputBytes;
        truncated = true;
      } else {
        stderrChunks.push(chunk);
        stderrBytes += chunk.length;
      }
    });

    child.on("error", (error) => {
      if (isAbortError(error)) {
        cancelled = true;
      }
      finish(null, error.message);
    });

    child.on("close", (code) => {
      finish(code);
    });
  });
}
