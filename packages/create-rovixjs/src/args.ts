import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";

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

export async function parseCliArguments(argv: readonly string[]): Promise<CliOptions> {
  const { values, positionals } = parseArgs({
    args: [...argv],
    allowPositionals: true,
    options: {
      database: { type: "string", short: "d" },
      dialect: { type: "string" },
      "dry-run": { type: "boolean" },
      git: { type: "boolean" },
      help: { type: "boolean", short: "h" },
      install: { type: "boolean" },
      "no-git": { type: "boolean" },
      "no-install": { type: "boolean" },
      "package-manager": { type: "string", short: "p" },
      "package-scope": { type: "string" },
      plan: { type: "string" },
      "skip-git": { type: "boolean" },
      "skip-install": { type: "boolean" },
      starter: { type: "string", short: "s" },
      version: { type: "boolean", short: "v" },
      yes: { type: "boolean", short: "y" },
    },
  });

  if (values.help === true) {
    return { help: true };
  }

  if (values.version === true) {
    return { version: true };
  }

  // Load from plan file if specified
  if (typeof values.plan === "string" && values.plan.trim().length > 0) {
    const planText = await readFile(values.plan, "utf8");
    type RawProjectPlan = Omit<ProjectPlan, "initializeGit"> & {
      readonly initializeGit?: boolean | undefined;
      readonly initGit?: boolean | undefined;
    };
    const parsedPlan = JSON.parse(planText) as RawProjectPlan;
    return {
      database: parsedPlan.database,
      dialect: parsedPlan.dialect,
      dryRun: values["dry-run"] ?? parsedPlan.dryRun,
      git: parsedPlan.initializeGit ?? parsedPlan.initGit,
      install: parsedPlan.installDependencies,
      packageManager: parsedPlan.packageManager,
      packageScope: parsedPlan.packageScope,
      planPath: values.plan,
      projectName: parsedPlan.projectName,
      starter: parsedPlan.starter,
      targetDirectory: parsedPlan.targetDirectory,
      yes: true,
    };
  }

  const projectName = positionals[0];
  const starter = values.starter as StarterType | undefined;
  const database = values.database as DatabaseType | undefined;
  const dialect = values.dialect as SqlDialect | undefined;
  const packageManager = values["package-manager"] as PackageManager | undefined;
  const rawScope = values["package-scope"];
  const packageScope =
    rawScope === "@rovixjs" || rawScope === "@rovixjs-internal" ? rawScope : undefined;

  let install: boolean | undefined;
  if (values["no-install"] === true || values["skip-install"] === true) {
    install = false;
  } else if (values.install === true) {
    install = true;
  }

  let git: boolean | undefined;
  if (values["no-git"] === true || values["skip-git"] === true) {
    git = false;
  } else if (values.git === true) {
    git = true;
  }

  return {
    database,
    dialect,
    dryRun: values["dry-run"],
    git,
    help: values.help,
    install,
    packageManager,
    packageScope,
    projectName,
    starter,
    version: values.version,
    yes: values.yes,
  };
}

export function compileProjectPlan(options: CliOptions): ProjectPlan {
  const projectName = options.projectName ?? "my-app";
  const validation = validateProjectName(projectName);
  if (!validation.valid) {
    throw new Error(`Invalid project name: ${validation.error ?? "Invalid name"}`);
  }

  const targetDirectory = options.targetDirectory ?? resolveProjectPath(projectName);
  const starter = options.starter ?? "minimal";

  let database: DatabaseType = "none";
  let dialect: SqlDialect | undefined;

  if (starter === "database") {
    database = options.database ?? "prisma";
    if (database === "prisma" || database === "drizzle") {
      dialect = options.dialect ?? "postgresql";
    }
  }

  const packageManager = options.packageManager ?? detectPackageManager();
  const installDependencies = options.install ?? true;
  const initializeGit = options.git ?? true;
  const packageScope =
    options.packageScope ??
    (process.env["ROVIXJS_INTERNAL_PACKAGES"] === "true" ? "@rovixjs-internal" : "@rovixjs");

  return {
    database,
    dialect,
    dryRun: options.dryRun,
    initializeGit,
    installDependencies,
    packageManager,
    packageScope,
    projectName,
    starter,
    targetDirectory,
  };
}

export function printHelp(): void {
  console.log(`
Usage:
  npx create-rovixjs [project-directory] [options]

Options:
  -s, --starter <type>          Starter template: 'minimal' | 'database'
  -d, --database <orm>          Database ORM: 'prisma' | 'drizzle' | 'mongoose'
      --dialect <dialect>       SQL dialect: 'postgresql' | 'mysql' | 'sqlite'
  -p, --package-manager <pm>    Package manager: 'pnpm' | 'npm' | 'yarn'
      --package-scope <scope>   Package import scope: '@rovixjs' | '@rovixjs-internal' (default: '@rovixjs')
      --install                 Install dependencies automatically (default)
      --skip-install            Skip dependency installation
      --git                     Initialize git repository (default)
      --skip-git                Skip git initialization
      --plan <file.json>        Load configuration from a JSON plan file
  -y, --yes                     Accept default answers without interactive prompts
      --dry-run                 Simulate scaffolding without writing to destination
  -h, --help                    Display this help message
  -v, --version                 Display version information

Examples:
  npx create-rovixjs my-api
  npx create-rovixjs my-app --starter database --database drizzle --dialect postgresql --yes
  npx create-rovixjs my-service --starter minimal --package-manager pnpm --yes
`);
}
