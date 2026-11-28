export type StarterType = "minimal" | "database";

export type DatabaseType = "prisma" | "drizzle" | "mongoose" | "none";

export type SqlDialect = "postgresql" | "mysql" | "sqlite";

export type PackageManager = "npm" | "pnpm" | "yarn";

export interface ProjectPlan {
  readonly projectName: string;
  readonly targetDirectory: string;
  readonly starter: StarterType;
  readonly database: DatabaseType;
  readonly dialect?: SqlDialect | undefined;
  readonly packageManager: PackageManager;
  readonly installDependencies: boolean;
  readonly initializeGit: boolean;
  readonly dryRun?: boolean | undefined;
  readonly packageScope?: "@rovixjs" | "@rovixjs-internal" | undefined;
}

export interface ProjectScaffoldResult {
  readonly projectName: string;
  readonly targetDirectory: string;
  readonly filesCreated: readonly string[];
  readonly starter: StarterType;
  readonly database: DatabaseType;
  readonly dialect?: SqlDialect | undefined;
  readonly packageManager: PackageManager;
  readonly installExecuted: boolean;
  readonly installSucceeded: boolean;
  readonly gitInitialized: boolean;
}

export interface CliOptions {
  readonly projectName?: string | undefined;
  readonly targetDirectory?: string | undefined;
  readonly starter?: StarterType | undefined;
  readonly database?: DatabaseType | undefined;
  readonly dialect?: SqlDialect | undefined;
  readonly packageManager?: PackageManager | undefined;
  readonly install?: boolean | undefined;
  readonly git?: boolean | undefined;
  readonly planPath?: string | undefined;
  readonly yes?: boolean | undefined;
  readonly dryRun?: boolean | undefined;
  readonly packageScope?: "@rovixjs" | "@rovixjs-internal" | undefined;
  readonly help?: boolean | undefined;
  readonly version?: boolean | undefined;
}
