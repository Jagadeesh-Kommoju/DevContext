export const ExitCode = {
  Success: 0,
  Error: 1,
  CheckFailed: 2,
  Cancelled: 3,
} as const;

export type ExitCodeValue = (typeof ExitCode)[keyof typeof ExitCode];

export class DevContextError extends Error {
  public readonly code: string;
  public readonly exitCode: ExitCodeValue;
  public readonly suggestion?: string;

  constructor(
    code: string,
    message: string,
    options?: {
      exitCode?: ExitCodeValue;
      suggestion?: string;
      cause?: unknown;
    },
  ) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = "DevContextError";
    this.code = code;
    this.exitCode = options?.exitCode ?? ExitCode.Error;
    this.suggestion = options?.suggestion;
  }
}

export function isAbortError(error: unknown): boolean {
  return (
    (error instanceof Error && (error.name === "AbortError" || error.name === "CancelledError")) ||
    (error instanceof DevContextError && error.exitCode === ExitCode.Cancelled)
  );
}

export function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new DevContextError("CANCELLED", "Operation was cancelled.", {
      exitCode: ExitCode.Cancelled,
    });
  }
}
