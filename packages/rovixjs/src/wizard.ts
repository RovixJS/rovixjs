import { stdin as input, stdout as output } from "node:process";
import { createInterface } from "node:readline/promises";

import { colors } from "./diagnostics.js";
import { detectPackageManager } from "./package-manager.js";
import { resolveProjectPath, validateProjectName } from "./validator.js";

import type {
  CliOptions,
  DatabaseType,
  PackageManager,
  ProjectPlan,
  SqlDialect,
  StarterType,
} from "./types.js";

export async function runInteractiveWizard(options: CliOptions): Promise<ProjectPlan> {
  const rl = createInterface({ input, output });

  try {
    // 1. Project name
    let projectName = options.projectName ?? "my-app";
    for (;;) {
      const answer = await rl.question(
        `${colors.bold("Project name:")} ${colors.dim(`(${projectName})`)} `,
      );
      const chosen = answer.trim().length > 0 ? answer.trim() : projectName;
      const validation = validateProjectName(chosen);
      if (validation.valid) {
        projectName = chosen;
        break;
      }
      console.log(`  ${colors.red("✖")} ${validation.error ?? "Invalid project name."}`);
    }

    // 2. Starter type
    let starter: StarterType = options.starter ?? "minimal";
    if (options.starter === undefined) {
      console.log(`\n${colors.bold("Select a starter template:")}`);
      console.log(
        `  ${colors.cyan("1)")} Minimal Starter ${colors.dim("(Stateless, zero DB dependencies)")}`,
      );
      console.log(
        `  ${colors.cyan("2)")} Database Starter ${colors.dim("(With real ORM/ODM integration)")}`,
      );

      for (;;) {
        const answer = await rl.question(`Choose [1-2] ${colors.dim("(1)")}: `);
        const choice = answer.trim();
        if (choice === "" || choice === "1") {
          starter = "minimal";
          break;
        }
        if (choice === "2") {
          starter = "database";
          break;
        }
        console.log(`  ${colors.red("✖")} Invalid choice. Enter 1 or 2.`);
      }
    }

    // 3. Database & Dialect
    let database: DatabaseType = "none";
    let dialect: SqlDialect | undefined;

    if (starter === "database") {
      if (options.database !== undefined) {
        database = options.database;
      } else {
        console.log(`\n${colors.bold("Select database integration:")}`);
        console.log(`  ${colors.cyan("1)")} Prisma ${colors.dim("(PostgreSQL recommended)")}`);
        console.log(`  ${colors.cyan("2)")} Drizzle ORM ${colors.dim("(PostgreSQL recommended)")}`);
        console.log(`  ${colors.cyan("3)")} Mongoose ${colors.dim("(MongoDB)")}`);

        for (;;) {
          const answer = await rl.question(`Choose [1-3] ${colors.dim("(1)")}: `);
          const choice = answer.trim();
          if (choice === "" || choice === "1") {
            database = "prisma";
            break;
          }
          if (choice === "2") {
            database = "drizzle";
            break;
          }
          if (choice === "3") {
            database = "mongoose";
            break;
          }
          console.log(`  ${colors.red("✖")} Invalid choice. Enter 1, 2, or 3.`);
        }
      }

      // SQL dialect selection
      if (database === "prisma" || database === "drizzle") {
        if (options.dialect !== undefined) {
          dialect = options.dialect;
        } else {
          console.log(`\n${colors.bold("Select SQL dialect:")}`);
          console.log(`  ${colors.cyan("1)")} PostgreSQL ${colors.dim("(Recommended)")}`);
          console.log(`  ${colors.cyan("2)")} MySQL`);
          console.log(`  ${colors.cyan("3)")} SQLite`);

          for (;;) {
            const answer = await rl.question(`Choose [1-3] ${colors.dim("(1)")}: `);
            const choice = answer.trim();
            if (choice === "" || choice === "1") {
              dialect = "postgresql";
              break;
            }
            if (choice === "2") {
              dialect = "mysql";
              break;
            }
            if (choice === "3") {
              dialect = "sqlite";
              break;
            }
            console.log(`  ${colors.red("✖")} Invalid choice. Enter 1, 2, or 3.`);
          }
        }
      }
    }

    // 4. Package manager
    const detectedPm = detectPackageManager();
    let packageManager: PackageManager = options.packageManager ?? detectedPm;
    if (options.packageManager === undefined) {
      console.log(`\n${colors.bold("Select package manager:")}`);
      console.log(
        `  ${colors.cyan("1)")} pnpm ${detectedPm === "pnpm" ? colors.dim("(Detected)") : ""}`,
      );
      console.log(
        `  ${colors.cyan("2)")} npm ${detectedPm === "npm" ? colors.dim("(Detected)") : ""}`,
      );
      console.log(
        `  ${colors.cyan("3)")} yarn ${detectedPm === "yarn" ? colors.dim("(Detected)") : ""}`,
      );

      const defaultChoice = detectedPm === "pnpm" ? "1" : detectedPm === "npm" ? "2" : "3";
      for (;;) {
        const answer = await rl.question(`Choose [1-3] ${colors.dim(`(${defaultChoice})`)}: `);
        const choice = answer.trim().length > 0 ? answer.trim() : defaultChoice;
        if (choice === "1") {
          packageManager = "pnpm";
          break;
        }
        if (choice === "2") {
          packageManager = "npm";
          break;
        }
        if (choice === "3") {
          packageManager = "yarn";
          break;
        }
        console.log(`  ${colors.red("✖")} Invalid choice. Enter 1, 2, or 3.`);
      }
    }

    // 5. Install dependencies
    let installDependencies = options.install ?? true;
    if (options.install === undefined) {
      const answer = await rl.question(
        `\n${colors.bold("Install dependencies now?")} ${colors.dim("(Y/n)")}: `,
      );
      const choice = answer.trim().toLowerCase();
      installDependencies = choice === "" || choice === "y" || choice === "yes";
    }

    // 6. Initialize git
    let initializeGit = options.git ?? true;
    if (options.git === undefined) {
      const answer = await rl.question(
        `${colors.bold("Initialize git repository?")} ${colors.dim("(Y/n)")}: `,
      );
      const choice = answer.trim().toLowerCase();
      initializeGit = choice === "" || choice === "y" || choice === "yes";
    }

    const targetDirectory = resolveProjectPath(projectName);

    return {
      database,
      dialect,
      dryRun: options.dryRun,
      initializeGit,
      installDependencies,
      packageManager,
      projectName,
      starter,
      targetDirectory,
    };
  } finally {
    rl.close();
  }
}
