import { evaluateDestinationDirectory } from "./directory-policy.js";
import { initializeGitRepository } from "./git.js";
import { runPackageManagerInstall } from "./package-manager.js";
import { createStagingSession, verifyStagingIntegrity } from "./staging.js";
import { composeTemplateFiles, renderTemplatesToDirectory } from "./templates/renderer.js";

import type { ProjectPlan, ProjectScaffoldResult } from "./types.js";

export async function generateProject(plan: ProjectPlan): Promise<ProjectScaffoldResult> {
  const dirCheck = await evaluateDestinationDirectory(plan.targetDirectory);
  if (!dirCheck.allowed) {
    throw new Error(
      `Cannot create project in "${plan.targetDirectory}": ${dirCheck.reason ?? "Directory is not available."}`,
    );
  }

  if (plan.dryRun) {
    const files = composeTemplateFiles(plan);
    return {
      database: plan.database,
      dialect: plan.dialect,
      filesCreated: Object.freeze(files.map((file) => file.path)),
      gitInitialized: false,
      installExecuted: false,
      installSucceeded: false,
      packageManager: plan.packageManager,
      projectName: plan.projectName,
      starter: plan.starter,
      targetDirectory: plan.targetDirectory,
    };
  }

  const staging = await createStagingSession(plan.targetDirectory);
  let filesCreated: readonly string[];

  try {
    filesCreated = await renderTemplatesToDirectory(plan, staging.stagingDirectory);
    await verifyStagingIntegrity(staging.stagingDirectory, [
      "package.json",
      "tsconfig.json",
      "src/server.ts",
      "src/app.ts",
    ]);
    await staging.publish();
  } catch (error: unknown) {
    await staging.cleanup();
    throw error;
  }

  let installExecuted = false;
  let installSucceeded = false;
  if (plan.installDependencies) {
    installExecuted = true;
    const installResult = await runPackageManagerInstall(plan.packageManager, plan.targetDirectory);
    installSucceeded = installResult.success;
    if (!installResult.success) {
      console.warn(
        `\n[create-rovixjs] Warning: Dependency installation failed: ${installResult.error ?? "Unknown error"}`,
      );
      console.warn(
        `You can install dependencies manually by running:\n  cd "${plan.projectName}" && ${plan.packageManager} install\n`,
      );
    }
  }

  let gitInitialized = false;
  if (plan.initializeGit) {
    const gitResult = await initializeGitRepository(plan.targetDirectory);
    gitInitialized = gitResult.success;
    if (!gitResult.success) {
      console.warn(
        `\n[create-rovixjs] Warning: Git initialization failed: ${gitResult.error ?? "Unknown error"}`,
      );
    }
  }

  return {
    database: plan.database,
    dialect: plan.dialect,
    filesCreated,
    gitInitialized,
    installExecuted,
    installSucceeded,
    packageManager: plan.packageManager,
    projectName: plan.projectName,
    starter: plan.starter,
    targetDirectory: plan.targetDirectory,
  };
}
