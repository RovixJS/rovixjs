import { resolve, sep } from "node:path";

const WINDOWS_RESERVED_NAMES = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i;
const VALID_IDENTIFIER_REGEX = /^[A-Za-z0-9_-]+$/;

export interface NameValidationResult {
  readonly error?: string;
  readonly valid: boolean;
}

export function validateIdentifierName(name: string, subject = "Name"): NameValidationResult {
  if (typeof name !== "string" || name.trim().length === 0) {
    return {
      error: `${subject} must be a non-empty string.`,
      valid: false,
    };
  }

  const trimmed = name.trim();

  if (trimmed.includes("\0")) {
    return {
      error: `${subject} must not contain null bytes.`,
      valid: false,
    };
  }

  if (trimmed.includes("/") || trimmed.includes("\\") || trimmed.includes("..")) {
    return {
      error: `${subject} must not contain path separators or path traversal ("..") sequences.`,
      valid: false,
    };
  }

  if (WINDOWS_RESERVED_NAMES.test(trimmed)) {
    return {
      error: `${subject} "${trimmed}" is a Windows reserved device name and cannot be used.`,
      valid: false,
    };
  }

  if (!VALID_IDENTIFIER_REGEX.test(trimmed)) {
    return {
      error: `${subject} "${trimmed}" must contain only alphanumeric characters, dashes, or underscores.`,
      valid: false,
    };
  }

  return { valid: true };
}

export function assertSafePathWithinRoot(targetPath: string, rootDir: string): string {
  const resolvedRoot = resolve(rootDir);
  const resolvedTarget = resolve(targetPath);

  const prefix = resolvedRoot.endsWith(sep) ? resolvedRoot : `${resolvedRoot}${sep}`;

  if (resolvedTarget !== resolvedRoot && !resolvedTarget.startsWith(prefix)) {
    throw new Error(
      `Access denied: Path "${targetPath}" resolves outside allowed project root "${rootDir}".`,
    );
  }

  return resolvedTarget;
}

export function toPosixPath(filePath: string): string {
  return filePath.replace(/\\/g, "/");
}
