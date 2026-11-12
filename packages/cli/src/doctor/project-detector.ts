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

export async function detectProject(
  context: ProjectContext | undefined,
  targetDir: string,
): Promise<readonly DoctorDiagnostic[]> {
  const diagnostics: DoctorDiagnostic[] = [];

  if (!context) {
    diagnostics.push({
      category: "project",
      file: targetDir,
      message: `No package.json found in "${targetDir}" or any parent directory.`,
      remediation:
        "Ensure you are running 'rovix' inside a valid project directory or initialize a new project with 'npx create-rovixjs'.",
      status: "error",
      title: "Project Root Detection",
    });
    return diagnostics;
  }

  diagnostics.push({
    category: "project",
    file: context.packageJsonPath,
    message: `Identified project root at "${context.projectRoot}".`,
    status: "pass",
    title: "Project Root Detection",
  });

  const deps = (context.packageJson["dependencies"] ?? {}) as Record<string, string>;
  const devDeps = (context.packageJson["devDependencies"] ?? {}) as Record<string, string>;
  const allDeps = { ...deps, ...devDeps };

  const hasRovixDeps = Object.keys(allDeps).some(
    (name) => name.startsWith("@rovixjs/") || name.startsWith("@rovixjs-internal/"),
  );

  if (!hasRovixDeps) {
    diagnostics.push({
      category: "project",
      file: context.packageJsonPath,
      message: "The project does not declare any @rovixjs dependencies in package.json.",
      remediation:
        "Install RovixJS core dependencies (e.g. '@rovixjs/core', '@rovixjs/node', '@rovixjs/router').",
      status: "error",
      title: "RovixJS Project Verification",
    });
  } else {
    diagnostics.push({
      category: "project",
      file: context.packageJsonPath,
      message: `RovixJS framework dependencies detected (scope: "${context.packageScope}").`,
      status: "pass",
      title: "RovixJS Project Verification",
    });
  }

  const tsconfigPath = join(context.projectRoot, "tsconfig.json");
  if (await fileExists(tsconfigPath)) {
    diagnostics.push({
      category: "project",
      file: tsconfigPath,
      message: "Found tsconfig.json in project root.",
      status: "pass",
      title: "TypeScript Configuration File",
    });
  } else {
    diagnostics.push({
      category: "project",
      file: tsconfigPath,
      message: "Missing tsconfig.json in project root.",
      remediation:
        "Create a valid tsconfig.json configured with strict mode and NodeNext module resolution.",
      status: "warn",
      title: "TypeScript Configuration File",
    });
  }

  return diagnostics;
}
