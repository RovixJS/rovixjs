import type { DoctorDiagnostic, ProjectContext } from "../types.js";

export function checkRuntime(context: ProjectContext): readonly DoctorDiagnostic[] {
  const diagnostics: DoctorDiagnostic[] = [];

  // 1. Node.js Version Check
  const version = process.version; // e.g. "v20.10.0"
  const match = /^v(\d+)\.(\d+)\.(\d+)/.exec(version);

  if (match) {
    const major = Number(match[1]);
    const minor = Number(match[2]);

    if (major > 20 || (major === 20 && minor >= 18)) {
      diagnostics.push({
        category: "runtime",
        message: `Node.js runtime version ${version} satisfies engine requirement (>= 20.18.0).`,
        status: "pass",
        title: "Node.js Runtime Version",
      });
    } else {
      diagnostics.push({
        category: "runtime",
        message: `Node.js runtime version ${version} is below the recommended version (>= 20.18.0).`,
        remediation: "Upgrade Node.js to an active LTS version (Node.js 20.18+ or 22+).",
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

  // 3. TypeScript Tooling (Manifest verification without traversing dependency directories)
  const deps = (context.packageJson["dependencies"] ?? {}) as Record<string, string>;
  const devDeps = (context.packageJson["devDependencies"] ?? {}) as Record<string, string>;

  if (devDeps["typescript"] !== undefined || deps["typescript"] !== undefined) {
    diagnostics.push({
      category: "runtime",
      message: "TypeScript compiler tooling is declared in project dependencies.",
      status: "pass",
      title: "TypeScript Compiler Availability",
    });
  } else {
    diagnostics.push({
      category: "runtime",
      message: "TypeScript is not declared in devDependencies or dependencies.",
      remediation: "Install TypeScript: npm install --save-dev typescript",
      status: "warn",
      title: "TypeScript Compiler Availability",
    });
  }

  return diagnostics;
}
