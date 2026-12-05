import { execFile, spawnSync } from "node:child_process";
import { promisify } from "node:util";

import type { PackageManager } from "./types.js";

const execFileAsync = promisify(execFile);

function hasBinary(binaryName: string): boolean {
  try {
    const result =
      process.platform === "win32"
        ? spawnSync(
            process.env["ComSpec"] ?? "cmd.exe",
            ["/d", "/s", "/c", `${binaryName} --version`],
            {
              encoding: "utf8",
              windowsHide: true,
            },
          )
        : spawnSync(binaryName, ["--version"], {
            encoding: "utf8",
            windowsHide: true,
          });
    return result.status === 0;
  } catch {
    return false;
  }
}

export function detectPackageManager(): PackageManager {
  const userAgent = process.env["npm_config_user_agent"];
  if (userAgent !== undefined) {
    if (userAgent.startsWith("pnpm/")) {
      return "pnpm";
    }
    if (userAgent.startsWith("yarn/")) {
      return "yarn";
    }
    if (userAgent.startsWith("npm/")) {
      return "npm";
    }
  }

  if (hasBinary("pnpm")) {
    return "pnpm";
  }
  if (hasBinary("yarn")) {
    return "yarn";
  }
  return "npm";
}

export interface InstallResult {
  readonly error?: string | undefined;
  readonly success: boolean;
}

export async function runPackageManagerInstall(
  packageManager: PackageManager,
  targetDirectory: string,
): Promise<InstallResult> {
  const binary = packageManager;

  try {
    if (process.platform === "win32") {
      await execFileAsync(
        process.env["ComSpec"] ?? "cmd.exe",
        ["/d", "/s", "/c", `${binary} install`],
        {
          cwd: targetDirectory,
          maxBuffer: 10 * 1024 * 1024,
          windowsHide: true,
        },
      );
    } else {
      await execFileAsync(binary, ["install"], {
        cwd: targetDirectory,
        maxBuffer: 10 * 1024 * 1024,
        windowsHide: true,
      });
    }
    return { success: true };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      error: message,
      success: false,
    };
  }
}
