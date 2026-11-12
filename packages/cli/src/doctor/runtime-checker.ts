import { access } from "node:fs/promises";
import { join } from "node:path";

import type { DoctorDiagnostic, ProjectContext } from "../types.js";

async function fileExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

export async function checkRuntime(context: ProjectContext): Promise<readonly DoctorDiagnostic[]> {
  const diagnostics: DoctorDiagnostic[] = [];

  // 1. Node.js Version Check
  const version = process.version; // e.g. "v20.10.0"
  const match = /^v(\d+)\.(\d+)\.(\d+)/.exec(version);

  if (match) {
    const major = Number(match[1]);
    const minor = Number(match[2]);

    if (major > 18 || (major === 18 && minor >= 3)) {
      diagnostics.push({
        category: "runtime",
        message: `Node.js runtime version ${version} satisfies engine requirement (>= 18.3.0).`,
        status: "pass",
        title: "Node.js Runtime Version",
      });
    } else {
      diagnostics.push({
        category: "runtime",
        message: `Node.js runtime version ${version} is below the recommended version (>= 18.3.0).`,
        remediation: "Upgrade Node.js to an active LTS version (Node.js 20+ or 22+).",
        status: "error",
        title: "Node.js Runtime Version",
      });
    }
  }

  // 2. Package Manager Detection
  const userAgent = process.env["npm_config_user_agent"] ?? "";
  let detectedPm = "npm";
  if (userAgent.startsWith("pnpm/")) {
    detectedPm = "pnpm";
  } else if (userAgent.startsWith("yarn/")) {
    detectedPm = "yarn";
  }

  diagnostics.push({
    category: "runtime",
    message: `Active package manager detected: ${detectedPm}.`,
    status: "info",
    title: "Package Manager",
  });

  // 3. TypeScript Tooling
  const localTsc = join(
    context.projectRoot,
    "node_modules",
    ".bin",
    process.platform === "win32" ? "tsc.cmd" : "tsc",
  );
  const devDeps = (context.packageJson["devDependencies"] ?? {}) as Record<string, string>;

  if (devDeps["typescript"] !== undefined || (await fileExists(localTsc))) {
    diagnostics.push({
      category: "runtime",
      message: "TypeScript compiler tooling is configured in the project.",
      status: "pass",
      title: "TypeScript Compiler Availability",
    });
  } else {
    diagnostics.push({
      category: "runtime",
      message: "TypeScript is not declared in devDependencies.",
      remediation: "Install TypeScript: npm install --save-dev typescript",
      status: "warn",
      title: "TypeScript Compiler Availability",
    });
  }

  return diagnostics;
}
