const isColorSupported =
  process.stdout.isTTY && process.env["NO_COLOR"] === undefined && process.env["TERM"] !== "dumb";

export const colors = {
  blue: (s: string): string => (isColorSupported ? `\x1b[34m${s}\x1b[0m` : s),
  bold: (s: string): string => (isColorSupported ? `\x1b[1m${s}\x1b[0m` : s),
  cyan: (s: string): string => (isColorSupported ? `\x1b[36m${s}\x1b[0m` : s),
  dim: (s: string): string => (isColorSupported ? `\x1b[2m${s}\x1b[0m` : s),
  gray: (s: string): string => (isColorSupported ? `\x1b[90m${s}\x1b[0m` : s),
  green: (s: string): string => (isColorSupported ? `\x1b[32m${s}\x1b[0m` : s),
  magenta: (s: string): string => (isColorSupported ? `\x1b[35m${s}\x1b[0m` : s),
  red: (s: string): string => (isColorSupported ? `\x1b[31m${s}\x1b[0m` : s),
  yellow: (s: string): string => (isColorSupported ? `\x1b[33m${s}\x1b[0m` : s),
};
