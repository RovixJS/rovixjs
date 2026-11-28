import { lstat, realpath } from "node:fs/promises";
import { isAbsolute, normalize, resolve } from "node:path";

const WINDOWS_RESERVED_NAMES = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i;

const NPM_PACKAGE_NAME_REGEX = /^(?:@[a-z0-9-*~][a-z0-9-*._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/;

export interface ValidationResult {
  readonly valid: boolean;
  readonly error?: string | undefined;
}

export function validateProjectName(name: string): ValidationResult {
  if (typeof name !== "string" || name.trim().length === 0) {
    return {
      error: "Project name must be a non-empty string.",
      valid: false,
    };
  }

  const trimmed = name.trim();

  if (trimmed.length > 214) {
    return {
      error: "Project name must not exceed 214 characters.",
      valid: false,
    };
  }

  if (trimmed.includes("\0")) {
    return {
      error: "Project name must not contain null bytes.",
      valid: false,
    };
  }

  if (trimmed.includes("/") || trimmed.includes("\\") || trimmed.includes("..")) {
    return {
      error: "Project name must not contain path separators or path traversal characters.",
      valid: false,
    };
  }

  if (WINDOWS_RESERVED_NAMES.test(trimmed)) {
    return {
      error: `Project name "${trimmed}" is a Windows reserved device name and cannot be used.`,
      valid: false,
    };
  }

  if (trimmed.startsWith(".") || trimmed.startsWith("_")) {
    return {
      error: "Project name cannot start with a dot or underscore.",
      valid: false,
    };
  }

  if (trimmed !== trimmed.toLowerCase()) {
    return {
      error: "Project name must be lowercase to be a valid npm package name.",
      valid: false,
    };
  }

  if (!NPM_PACKAGE_NAME_REGEX.test(trimmed)) {
    return {
      error: `Project name "${trimmed}" is not a valid npm package name. It may only contain URL-friendly characters.`,
      valid: false,
    };
  }

  return { valid: true };
}

export function resolveProjectPath(targetPath: string, cwd = process.cwd()): string {
  if (typeof targetPath !== "string" || targetPath.trim().length === 0) {
    throw new Error("Target destination path must be a non-empty string.");
  }

  if (targetPath.includes("\0")) {
    throw new Error("Target path must not contain null bytes.");
  }

  const normalized = normalize(targetPath.trim());
  const resolved = isAbsolute(normalized) ? normalized : resolve(cwd, normalized);

  return resolved;
}

export async function validateSymlinkBoundary(targetPath: string): Promise<void> {
  try {
    const stat = await lstat(targetPath);
    if (stat.isSymbolicLink()) {
      const canonical = await realpath(targetPath);
      const expectedPrefix = resolve(targetPath);
      if (canonical !== expectedPrefix) {
        throw new Error(
          `Target path "${targetPath}" is an external symlink pointing to "${canonical}". Scaffolding into external symlinks is disallowed for security.`,
        );
      }
    }
  } catch (error: unknown) {
    const err = error as NodeJS.ErrnoException;
    if (err.code !== "ENOENT") {
      throw error;
    }
  }
}
