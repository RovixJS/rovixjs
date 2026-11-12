import { access, readFile } from "node:fs/promises";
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

export async function checkConfiguration(
  context: ProjectContext,
): Promise<readonly DoctorDiagnostic[]> {
  const diagnostics: DoctorDiagnostic[] = [];

  // 1. TypeScript configuration
  const tsconfigPath = join(context.projectRoot, "tsconfig.json");
  if (await fileExists(tsconfigPath)) {
    try {
      const content = await readFile(tsconfigPath, "utf8");
      const tsconfig = JSON.parse(content) as { compilerOptions?: Record<string, unknown> };
      const options = tsconfig.compilerOptions ?? {};

      const isStrict = options["strict"] === true;
      if (isStrict) {
        diagnostics.push({
          category: "configuration",
          file: tsconfigPath,
          message: "TypeScript compiler options enforce strict type safety ('strict': true).",
          status: "pass",
          title: "TypeScript Strictness",
        });
      } else {
        diagnostics.push({
          category: "configuration",
          file: tsconfigPath,
          message: "TypeScript strict mode is not enabled in tsconfig.json.",
          remediation: "Set '\"strict\": true' in compilerOptions for robust type safety.",
          status: "warn",
          title: "TypeScript Strictness",
        });
      }

      const rawModule = options["module"];
      const moduleVal = typeof rawModule === "string" ? rawModule.toLowerCase() : "";
      const moduleString = typeof rawModule === "string" ? rawModule : "undefined";
      if (
        moduleVal.includes("nodenext") ||
        moduleVal.includes("node16") ||
        moduleVal.includes("esnext")
      ) {
        diagnostics.push({
          category: "configuration",
          file: tsconfigPath,
          message: `TypeScript module target is compatible with modern Node.js ESM ("module": "${moduleString}").`,
          status: "pass",
          title: "TypeScript Module Target",
        });
      } else {
        diagnostics.push({
          category: "configuration",
          file: tsconfigPath,
          message: `TypeScript module target ("${moduleString}") may not properly support Node.js ESM.`,
          remediation:
            'Set \'"module": "NodeNext"\' and \'"moduleResolution": "NodeNext"\' in tsconfig.json.',
          status: "warn",
          title: "TypeScript Module Target",
        });
      }
    } catch {
      diagnostics.push({
        category: "configuration",
        file: tsconfigPath,
        message: "Failed to parse tsconfig.json: invalid JSON syntax.",
        remediation: "Fix JSON syntax errors in tsconfig.json.",
        status: "error",
        title: "TypeScript Configuration Syntax",
      });
    }
  }

  // 2. Environment files inspection (strictly secret-safe)
  const envExamplePath = join(context.projectRoot, ".env.example");
  const envPath = join(context.projectRoot, ".env");

  const hasEnvExample = await fileExists(envExamplePath);
  const hasEnv = await fileExists(envPath);

  if (hasEnvExample) {
    diagnostics.push({
      category: "configuration",
      file: envExamplePath,
      message: "Environment template '.env.example' is present.",
      status: "pass",
      title: "Environment Template",
    });
  } else {
    diagnostics.push({
      category: "configuration",
      file: envExamplePath,
      message: "Missing '.env.example' template for environment variable documentation.",
      remediation: "Create a '.env.example' documenting non-secret default configuration keys.",
      status: "warn",
      title: "Environment Template",
    });
  }

  if (hasEnv) {
    diagnostics.push({
      category: "configuration",
      file: envPath,
      message: "Local environment file '.env' is present.",
      status: "pass",
      title: "Local Environment File",
    });
  } else if (!hasEnvExample) {
    diagnostics.push({
      category: "configuration",
      file: envPath,
      message: "No environment files ('.env' or '.env.example') were found.",
      remediation: "Create '.env.example' and '.env' with necessary configuration variables.",
      status: "info",
      title: "Local Environment File",
    });
  }

  return diagnostics;
}
