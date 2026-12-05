import type { ProjectPlan, ProjectScaffoldResult } from "./types.js";

const isColorSupported =
  process.stdout.isTTY && process.env["NO_COLOR"] === undefined && process.env["TERM"] !== "dumb";

export const colors = {
  bold: (s: string) => (isColorSupported ? `\x1b[1m${s}\x1b[0m` : s),
  cyan: (s: string) => (isColorSupported ? `\x1b[36m${s}\x1b[0m` : s),
  dim: (s: string) => (isColorSupported ? `\x1b[2m${s}\x1b[0m` : s),
  green: (s: string) => (isColorSupported ? `\x1b[32m${s}\x1b[0m` : s),
  red: (s: string) => (isColorSupported ? `\x1b[31m${s}\x1b[0m` : s),
  yellow: (s: string) => (isColorSupported ? `\x1b[33m${s}\x1b[0m` : s),
};

export function printWelcomeBanner(): void {
  console.log(
    `\n  ${colors.bold(colors.cyan("RovixJS"))}\n  ${colors.dim("Official Project Initializer")}\n`,
  );
}

export function printPlanSummary(plan: ProjectPlan): void {
  console.log(colors.bold("Project Plan:"));
  console.log(`  Name:            ${colors.cyan(plan.projectName)}`);
  console.log(`  Starter:         ${colors.cyan(plan.starter)}`);
  if (plan.starter === "database") {
    console.log(
      `  Database:        ${colors.cyan(plan.database)}${plan.dialect ? ` (${plan.dialect})` : ""}`,
    );
  }
  console.log(`  Package Manager: ${colors.cyan(plan.packageManager)}`);
  console.log(
    `  Install Deps:    ${plan.installDependencies ? colors.green("yes") : colors.dim("no")}`,
  );
  console.log(
    `  Git Init:        ${plan.initializeGit ? colors.green("yes") : colors.dim("no")}\n`,
  );
}

export function printSuccessSummary(result: ProjectScaffoldResult): void {
  console.log(`\n${colors.bold(colors.green("✔ Project created successfully!"))}`);
  console.log(`  Destination: ${colors.cyan(result.targetDirectory)}`);
  console.log(`  Files created: ${colors.bold(String(result.filesCreated.length))}`);

  if (result.installExecuted && !result.installSucceeded) {
    console.log(`\n${colors.yellow("⚠ Dependency installation did not complete successfully.")}`);
    console.log(
      colors.dim(
        "  The project files are intact. Run the manual install commands below to finish setup.\n",
      ),
    );
  }

  console.log(colors.bold("\nNext steps:"));
  console.log(`  ${colors.cyan(`cd ${result.projectName}`)}`);

  if (!result.installSucceeded) {
    console.log(`  ${colors.cyan(`${result.packageManager} install`)}`);
  }

  if (result.database === "prisma") {
    console.log(`  ${colors.cyan(`${result.packageManager} run db:generate`)}`);
    console.log(`  ${colors.cyan(`${result.packageManager} run db:migrate`)}`);
  } else if (result.database === "drizzle") {
    console.log(`  ${colors.cyan(`${result.packageManager} run db:generate`)}`);
    console.log(`  ${colors.cyan(`${result.packageManager} run db:migrate`)}`);
  }

  console.log(`  ${colors.cyan(`${result.packageManager} run dev`)}\n`);
}
