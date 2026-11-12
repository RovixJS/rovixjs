import { resolveProjectContext } from "../utils/project-context.js";

import { checkConfiguration } from "./config-checker.js";
import { checkDependencies } from "./dependency-checker.js";
import { detectProject } from "./project-detector.js";
import { checkRuntime } from "./runtime-checker.js";
import { checkProjectStructure } from "./structure-checker.js";

import type { DoctorDiagnostic, DoctorReport } from "../types.js";

export async function runDoctor(targetDir = process.cwd()): Promise<DoctorReport> {
  const context = await resolveProjectContext(targetDir);
  const diagnostics: DoctorDiagnostic[] = [];

  // 1. Detect project
  const projectDiagnostics = await detectProject(context, targetDir);
  diagnostics.push(...projectDiagnostics);

  // If project context exists, run remaining checks
  if (context) {
    // 2. Dependencies
    const depDiagnostics = checkDependencies(context);
    diagnostics.push(...depDiagnostics);

    // 3. Configuration
    const configDiagnostics = await checkConfiguration(context);
    diagnostics.push(...configDiagnostics);

    // 4. Project structure
    const structureDiagnostics = await checkProjectStructure(context);
    diagnostics.push(...structureDiagnostics);

    // 5. Runtime
    const runtimeDiagnostics = await checkRuntime(context);
    diagnostics.push(...runtimeDiagnostics);
  }

  const passCount = diagnostics.filter((d) => d.status === "pass").length;
  const warnCount = diagnostics.filter((d) => d.status === "warn").length;
  const errorCount = diagnostics.filter((d) => d.status === "error").length;
  const infoCount = diagnostics.filter((d) => d.status === "info").length;

  return {
    diagnostics,
    errorCount,
    infoCount,
    isHealthy: errorCount === 0,
    passCount,
    projectRoot: context ? context.projectRoot : targetDir,
    warnCount,
  };
}
