import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export interface GitResult {
  readonly error?: string | undefined;
  readonly success: boolean;
}

export async function initializeGitRepository(targetDirectory: string): Promise<GitResult> {
  try {
    await execFileAsync("git", ["init"], {
      cwd: targetDirectory,
      windowsHide: true,
    });
    await execFileAsync("git", ["add", "-A"], {
      cwd: targetDirectory,
      windowsHide: true,
    });
    await execFileAsync("git", ["commit", "-m", "chore: initial commit from RovixJS starter"], {
      cwd: targetDirectory,
      windowsHide: true,
    });
    return { success: true };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      error: message,
      success: false,
    };
  }
}
