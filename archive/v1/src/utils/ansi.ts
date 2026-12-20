export interface Theme {
  enabled: boolean;
  bold: (s: string) => string;
  dim: (s: string) => string;
  green: (s: string) => string;
  yellow: (s: string) => string;
  red: (s: string) => string;
  cyan: (s: string) => string;
}

export function shouldUseColor(
  noColorFlag: boolean,
  stream: NodeJS.WriteStream = process.stdout,
): boolean {
  if (noColorFlag) {
    return false;
  }
  if (process.env.NO_COLOR !== undefined && process.env.NO_COLOR !== "") {
    return false;
  }
  if (process.env.FORCE_COLOR === "0") {
    return false;
  }
  if (process.env.FORCE_COLOR !== undefined && process.env.FORCE_COLOR !== "") {
    return true;
  }
  return Boolean(stream.isTTY);
}

function wrap(enabled: boolean, code: string): (s: string) => string {
  if (!enabled) {
    return (s: string) => s;
  }
  return (s: string) => `\u001b[${code}m${s}\u001b[0m`;
}

export function createTheme(enabled: boolean): Theme {
  return {
    enabled,
    bold: wrap(enabled, "1"),
    dim: wrap(enabled, "2"),
    green: wrap(enabled, "32"),
    yellow: wrap(enabled, "33"),
    red: wrap(enabled, "31"),
    cyan: wrap(enabled, "36"),
  };
}
