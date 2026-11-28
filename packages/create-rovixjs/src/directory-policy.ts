import { readdir, stat } from "node:fs/promises";

import { validateSymlinkBoundary } from "./validator.js";

export interface DirectoryEvaluation {
  readonly allowed: boolean;
  readonly exists: boolean;
  readonly isEmpty: boolean;
  readonly reason?: string | undefined;
}

export async function evaluateDestinationDirectory(
  targetPath: string,
): Promise<DirectoryEvaluation> {
  await validateSymlinkBoundary(targetPath);

  try {
    const fileStat = await stat(targetPath);

    if (!fileStat.isDirectory()) {
      return {
        allowed: false,
        exists: true,
        isEmpty: false,
        reason: `Target path "${targetPath}" exists and is not a directory.`,
      };
    }

    const entries = await readdir(targetPath);

    if (entries.length === 0) {
      return {
        allowed: true,
        exists: true,
        isEmpty: true,
      };
    }

    return {
      allowed: false,
      exists: true,
      isEmpty: false,
      reason: `Target directory "${targetPath}" exists and is not empty. RovixJS strictly prohibits merging into or overwriting existing user files.`,
    };
  } catch (error: unknown) {
    const err = error as NodeJS.ErrnoException;
    if (err.code === "ENOENT") {
      return {
        allowed: true,
        exists: false,
        isEmpty: true,
      };
    }
    throw error;
  }
}
