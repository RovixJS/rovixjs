import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { composePackageJson, composeTemplateFiles, generateProject } from "rovixjs";
import { describe, expect, it } from "vitest";

describe("rovixjs template rendering", () => {
  it("renders minimal starter template correctly", () => {
    const plan = {
      database: "none" as const,
      initializeGit: false,
      installDependencies: false,
      packageManager: "pnpm" as const,
      projectName: "minimal-app",
      starter: "minimal" as const,
      targetDirectory: join(tmpdir(), "minimal-app"),
    };

    const files = composeTemplateFiles(plan);
    const filePaths = files.map((f) => f.path);

    expect(filePaths).toContain("package.json");
    expect(filePaths).toContain("tsconfig.json");
    expect(filePaths).toContain("vitest.config.ts");
    expect(filePaths).toContain(".gitignore");
    expect(filePaths).toContain("README.md");
    expect(filePaths).toContain("src/server.ts");
    expect(filePaths).not.toContain("src/config.ts");
    expect(filePaths).toContain("src/app.ts");
    expect(filePaths).toContain("src/features/health/health.feature.ts");
    expect(filePaths).toContain("src/features/greeting/greeting.feature.ts");
    expect(filePaths).toContain("tests/app.test.ts");

    // Verify tsconfig.json has rootDir ./
    const tsconfigFile = files.find((f) => f.path === "tsconfig.json");
    expect(tsconfigFile).toBeDefined();
    if (!tsconfigFile) {
      throw new Error("tsconfig.json file not found");
    }
    const parsedTsConfig = JSON.parse(tsconfigFile.content) as {
      compilerOptions: { rootDir: string };
    };
    expect(parsedTsConfig.compilerOptions.rootDir).toBe("./");

    const packageJson = composePackageJson(plan);
    const deps = packageJson["dependencies"] as Record<string, string>;
    const devDeps = packageJson["devDependencies"] as Record<string, string>;
    const scripts = packageJson["scripts"] as Record<string, string>;

    expect(deps["@rovixjs/core"]).toBeDefined();
    expect(deps["@rovixjs/http"]).toBeDefined();
    expect(deps["@rovixjs/node"]).toBeDefined();
    expect(deps["@rovixjs/router"]).toBeDefined();
    expect(deps["@rovixjs/security"]).toBeDefined();
    expect(deps["@rovixjs/validation"]).toBeDefined();
    expect(deps["@rovixjs/database"]).toBeUndefined();

    // Verify scripts use official rovix start / build / generate CLI commands
    expect(scripts["generate"]).toBe("rovix");
    expect(devDeps["@rovixjs/cli"]).toBe("^0.1.1");
    expect(scripts["start"]).toBe("rovix start");
    expect(scripts["start:dev"]).toBe("rovix start --watch");
    expect(scripts["start:debug"]).toBe("rovix start --debug --watch");
    expect(scripts["start:prod"]).toBe("rovix start --prod");
    expect(scripts["build"]).toBe("rovix build");
    expect(scripts["dev"]).toBe("rovix start --watch");

    // Verify app.ts uses clean createApp with rateLimit and features (no manual wiring/casts)
    const appFile = files.find((f) => f.path === "src/app.ts");
    expect(appFile).toBeDefined();
    expect(appFile?.content).toContain("createRovixApp");
    expect(appFile?.content).toContain("features: [healthFeature, greetingFeature]");
    expect(appFile?.content).toContain("maxRequests: 100");
    expect(appFile?.content).not.toContain("createHttpErrorHandler");
    expect(appFile?.content).not.toContain("as AppConfig");

    // Verify health checks use embedded feature routes and context.json
    const healthFile = files.find((f) => f.path === "src/features/health/health.feature.ts");
    expect(healthFile).toBeDefined();
    expect(healthFile?.content).toContain('routes.get("/health/live"');
    expect(healthFile?.content).toContain('routes.get("/health/ready"');
    expect(healthFile?.content).toContain("defineFeature");
    expect(healthFile?.content).toContain("context.json");
    expect(healthFile?.content).not.toContain("RouterBuilder");
  });

  it("renders prisma database starter correctly", () => {
    const plan = {
      database: "prisma" as const,
      dialect: "postgresql" as const,
      initializeGit: false,
      installDependencies: false,
      packageManager: "pnpm" as const,
      projectName: "prisma-app",
      starter: "database" as const,
      targetDirectory: join(tmpdir(), "prisma-app"),
    };

    const files = composeTemplateFiles(plan);
    const filePaths = files.map((f) => f.path);

    expect(filePaths).toContain("prisma/schema.prisma");
    expect(filePaths).toContain("src/database/prisma.ts");
    expect(filePaths).toContain("src/features/users/users.service.ts");
    expect(filePaths).toContain("src/features/users/users.feature.ts");
    expect(filePaths).toContain("src/features/health/health.feature.ts");
    expect(filePaths).toContain("tests/app.test.ts");

    const packageJson = composePackageJson(plan);
    const deps = packageJson["dependencies"] as Record<string, string>;
    const devDeps = packageJson["devDependencies"] as Record<string, string>;
    const scripts = packageJson["scripts"] as Record<string, string>;

    expect(deps["@rovixjs/database"]).toBeDefined();
    expect(deps["@rovixjs/db-prisma"]).toBeDefined();
    expect(deps["@prisma/client"]).toBeDefined();
    expect(devDeps["prisma"]).toBeDefined();
    expect(scripts["db:generate"]).toBe("prisma generate");
    expect(scripts["db:migrate"]).toBe("prisma migrate dev");
    expect(scripts["generate"]).toBe("rovix");
    expect(devDeps["@rovixjs/cli"]).toBe("^0.1.1");

    const schemaFile = files.find((f) => f.path === "prisma/schema.prisma");
    expect(schemaFile?.content).toContain('provider = "postgresql"');

    const userServiceFile = files.find((f) => f.path === "src/features/users/users.service.ts");
    expect(userServiceFile?.content).toContain("getPrismaToken()");

    const userFeatureFile = files.find((f) => f.path === "src/features/users/users.feature.ts");
    expect(userFeatureFile?.content).toContain("defineFeature");
    expect(userFeatureFile?.content).toContain("container.get(UserService)");
    expect(userFeatureFile?.content).not.toContain("RouterBuilder");

    const appFile = files.find((f) => f.path === "src/app.ts");
    expect(appFile?.content).toContain("features: [databaseFeature, healthFeature, usersFeature]");
    expect(appFile?.content).not.toContain("as AppConfig");
    expect(appFile?.content).not.toContain("application.container?.get");
    expect(appFile?.content).not.toContain("handler: (req) => router.handle(req)");
  });

  it("renders drizzle database starter correctly", () => {
    const plan = {
      database: "drizzle" as const,
      dialect: "postgresql" as const,
      initializeGit: false,
      installDependencies: false,
      packageManager: "pnpm" as const,
      projectName: "drizzle-app",
      starter: "database" as const,
      targetDirectory: join(tmpdir(), "drizzle-app"),
    };

    const files = composeTemplateFiles(plan);
    const filePaths = files.map((f) => f.path);

    expect(filePaths).toContain("drizzle.config.ts");
    expect(filePaths).toContain("src/database/schema.ts");
    expect(filePaths).toContain("src/database/connection.ts");
    expect(filePaths).toContain("src/features/users/users.service.ts");
    expect(filePaths).toContain("src/features/users/users.feature.ts");
    expect(filePaths).toContain("src/features/health/health.feature.ts");
    expect(filePaths).toContain("tests/app.test.ts");

    const packageJson = composePackageJson(plan);
    const deps = packageJson["dependencies"] as Record<string, string>;
    const devDeps = packageJson["devDependencies"] as Record<string, string>;
    const scripts = packageJson["scripts"] as Record<string, string>;

    expect(deps["@rovixjs/database"]).toBeDefined();
    expect(deps["@rovixjs/db-drizzle"]).toBeDefined();
    expect(deps["drizzle-orm"]).toBeDefined();
    expect(deps["pg"]).toBeDefined();
    expect(devDeps["drizzle-kit"]).toBeDefined();
    expect(devDeps["@rovixjs/cli"]).toBe("^0.1.1");
    expect(scripts["db:generate"]).toBe("drizzle-kit generate");
    expect(scripts["generate"]).toBe("rovix");

    const userServiceFile = files.find((f) => f.path === "src/features/users/users.service.ts");
    expect(userServiceFile?.content).toContain("getDrizzleToken()");

    // Verify Drizzle health check uses sql tagged template
    const healthFile = files.find((f) => f.path === "src/features/health/health.feature.ts");
    expect(healthFile?.content).toContain("sql`SELECT 1`");
    expect(healthFile?.content).toContain("getDrizzleClient");
    expect(healthFile?.content).not.toContain("RouterBuilder");

    const appFile = files.find((f) => f.path === "src/app.ts");
    expect(appFile?.content).toContain("features: [databaseFeature, healthFeature, usersFeature]");
    expect(appFile?.content).not.toContain("as AppConfig");
    expect(appFile?.content).not.toContain("application.container?.get");
    expect(appFile?.content).not.toContain("handler: (req) => router.handle(req)");
  });

  it("renders drizzle with mysql dialect correctly", () => {
    const plan = {
      database: "drizzle" as const,
      dialect: "mysql" as const,
      initializeGit: false,
      installDependencies: false,
      packageManager: "pnpm" as const,
      projectName: "drizzle-mysql-app",
      starter: "database" as const,
      targetDirectory: join(tmpdir(), "drizzle-mysql-app"),
    };

    const files = composeTemplateFiles(plan);
    const schemaFile = files.find((f) => f.path === "src/database/schema.ts");
    expect(schemaFile?.content).toContain("mysqlTable");
    expect(schemaFile?.content).toContain("drizzle-orm/mysql-core");

    const connFile = files.find((f) => f.path === "src/database/connection.ts");
    expect(connFile?.content).toContain("drizzle-orm/mysql2");
    expect(connFile?.content).toContain("mysql2/promise");

    const packageJson = composePackageJson(plan);
    const deps = packageJson["dependencies"] as Record<string, string>;
    expect(deps["mysql2"]).toBeDefined();
    expect(deps["pg"]).toBeUndefined();
  });

  it("renders drizzle with sqlite dialect correctly", () => {
    const plan = {
      database: "drizzle" as const,
      dialect: "sqlite" as const,
      initializeGit: false,
      installDependencies: false,
      packageManager: "pnpm" as const,
      projectName: "drizzle-sqlite-app",
      starter: "database" as const,
      targetDirectory: join(tmpdir(), "drizzle-sqlite-app"),
    };

    const files = composeTemplateFiles(plan);
    const schemaFile = files.find((f) => f.path === "src/database/schema.ts");
    expect(schemaFile?.content).toContain("sqliteTable");
    expect(schemaFile?.content).toContain("drizzle-orm/sqlite-core");

    const connFile = files.find((f) => f.path === "src/database/connection.ts");
    expect(connFile?.content).toContain("drizzle-orm/better-sqlite3");
    expect(connFile?.content).toContain("better-sqlite3");

    const packageJson = composePackageJson(plan);
    const deps = packageJson["dependencies"] as Record<string, string>;
    const devDeps = packageJson["devDependencies"] as Record<string, string>;
    expect(deps["better-sqlite3"]).toBeDefined();
    expect(devDeps["@types/better-sqlite3"]).toBeDefined();
    expect(deps["pg"]).toBeUndefined();
  });

  it("renders mongoose database starter correctly", () => {
    const plan = {
      database: "mongoose" as const,
      initializeGit: false,
      installDependencies: false,
      packageManager: "pnpm" as const,
      projectName: "mongo-app",
      starter: "database" as const,
      targetDirectory: join(tmpdir(), "mongo-app"),
    };

    const files = composeTemplateFiles(plan);
    const filePaths = files.map((f) => f.path);

    expect(filePaths).toContain("src/database/models/user.model.ts");
    expect(filePaths).toContain("src/database/connection.ts");
    expect(filePaths).toContain("src/features/users/users.service.ts");
    expect(filePaths).toContain("src/features/users/users.feature.ts");
    expect(filePaths).toContain("src/features/health/health.feature.ts");
    expect(filePaths).toContain("tests/app.test.ts");

    const packageJson = composePackageJson(plan);
    const deps = packageJson["dependencies"] as Record<string, string>;
    const devDeps = packageJson["devDependencies"] as Record<string, string>;
    const scripts = packageJson["scripts"] as Record<string, string>;

    expect(deps["@rovixjs/database"]).toBeDefined();
    expect(deps["@rovixjs/db-mongoose"]).toBeDefined();
    expect(deps["mongoose"]).toBeDefined();
    expect(scripts["generate"]).toBe("rovix");
    expect(devDeps["@rovixjs/cli"]).toBe("^0.1.1");

    const userServiceFile = files.find((f) => f.path === "src/features/users/users.service.ts");
    expect(userServiceFile?.content).toContain("getMongooseModelToken(");

    const healthFile = files.find((f) => f.path === "src/features/health/health.feature.ts");
    expect(healthFile?.content).toContain("getMongooseClient(container)");
    expect(healthFile?.content).not.toContain("RouterBuilder");

    const appFile = files.find((f) => f.path === "src/app.ts");
    expect(appFile?.content).toContain("features: [databaseFeature, healthFeature, usersFeature]");
    expect(appFile?.content).not.toContain("as AppConfig");
    expect(appFile?.content).not.toContain("application.container?.get");
    expect(appFile?.content).not.toContain("handler: (req) => router.handle(req)");
  });

  it("renders internal package namespace when packageScope is @rovixjs-internal", () => {
    const plan = {
      database: "none" as const,
      initializeGit: false,
      installDependencies: false,
      packageManager: "pnpm" as const,
      packageScope: "@rovixjs-internal" as const,
      projectName: "internal-scope-app",
      starter: "minimal" as const,
      targetDirectory: join(tmpdir(), "internal-scope-app"),
    };

    const files = composeTemplateFiles(plan);
    const appFile = files.find((f) => f.path === "src/app.ts");
    const healthFile = files.find((f) => f.path === "src/features/health/health.feature.ts");
    expect(appFile?.content).toContain('from "@rovixjs-internal/node"');
    expect(healthFile?.content).toContain('from "@rovixjs-internal/node"');

    const packageJson = composePackageJson(plan);
    const deps = packageJson["dependencies"] as Record<string, string>;
    const devDeps = packageJson["devDependencies"] as Record<string, string>;
    expect(deps["@rovixjs-internal/core"]).toBeDefined();
    expect(deps["@rovixjs-internal/node"]).toBeDefined();
    expect(deps["@rovixjs-internal/router"]).toBeDefined();
    expect(deps["@rovixjs/core"]).toBeUndefined();
    expect(devDeps["@rovixjs-internal/cli"]).toBe("^0.1.1");
    expect(devDeps["@rovixjs/cli"]).toBeUndefined();
  });

  const testStarters = [
    { name: "minimal", starter: "minimal" as const, database: "none" as const },
    {
      name: "prisma",
      starter: "database" as const,
      database: "prisma" as const,
      dialect: "postgresql" as const,
    },
    {
      name: "drizzle",
      starter: "database" as const,
      database: "drizzle" as const,
      dialect: "postgresql" as const,
    },
    {
      name: "mongoose",
      starter: "database" as const,
      database: "mongoose" as const,
    },
  ];

  it.each(testStarters)(
    "compiles generated $name starter template cleanly with tsc --noEmit",
    async (s) => {
      const monorepoRoot = resolve(process.cwd());
      const tscPath = resolve(monorepoRoot, "node_modules/typescript/bin/tsc");

      const tempParent = await mkdtemp(join(tmpdir(), `rovix-tsc-${s.name}-`));
      try {
        const targetDir = join(tempParent, "app");
        await generateProject({
          database: s.database,
          dialect: s.dialect,
          initializeGit: false,
          installDependencies: false,
          packageManager: "pnpm",
          packageScope: "@rovixjs",
          projectName: `${s.name}-app`,
          starter: s.starter,
          targetDirectory: targetDir,
        });

        if (s.name === "prisma") {
          await writeFile(
            join(targetDir, "src", "prisma-mock.d.ts"),
            `declare module "@prisma/client" {
  export class PrismaClient {
    $connect(): Promise<void>;
    $disconnect(): Promise<void>;
    $queryRawUnsafe(query: string): Promise<unknown>;
    user: {
      findMany(): Promise<any[]>;
      findUnique(args: any): Promise<any>;
      create(args: any): Promise<any>;
    };
  }
}
`,
            "utf8",
          );
        } else if (s.name === "drizzle") {
          await writeFile(
            join(targetDir, "src", "drizzle-mock.d.ts"),
            `declare module "drizzle-orm/pg-core" {
  export function pgTable(name: string, cols: any): any;
  export function uuid(name: string): any;
  export function text(name: string): any;
  export function timestamp(name: string): any;
}
declare module "drizzle-orm/node-postgres" {
  export function drizzle(client: any, config?: any): any;
  export type NodePgDatabase<T = any> = any;
}
declare module "drizzle-orm" {
  export function eq(a: any, b: any): any;
  export const sql: any;
}
declare module "pg" {
  export class Pool {
    constructor(config?: any);
  }
}
`,
            "utf8",
          );
        } else if (s.name === "mongoose") {
          await writeFile(
            join(targetDir, "src", "mongoose-mock.d.ts"),
            `declare module "mongoose" {
  export class Schema<T = any> {
    constructor(def: any, opts?: any);
  }
  export interface Connection {
    readyState: number;
  }
  export interface Model<T = any> {
    find(): any;
    findById(id: string): any;
    create(data: any): Promise<any>;
  }
}
`,
            "utf8",
          );
        }

        const tsconfigPath = join(targetDir, "tsconfig.json");
        const tsconfig = JSON.parse(await readFile(tsconfigPath, "utf8")) as {
          compilerOptions: Record<string, unknown>;
        };

        tsconfig.compilerOptions["erasableSyntaxOnly"] = true;
        tsconfig.compilerOptions["paths"] = {
          "@rovixjs/core": [join(monorepoRoot, "packages/core/dist/index.d.ts")],
          "@rovixjs/http": [join(monorepoRoot, "packages/http/dist/index.d.ts")],
          "@rovixjs/node": [join(monorepoRoot, "packages/node/dist/index.d.ts")],
          "@rovixjs/router": [join(monorepoRoot, "packages/router/dist/index.d.ts")],
          "@rovixjs/security": [join(monorepoRoot, "packages/security/dist/index.d.ts")],
          "@rovixjs/validation": [join(monorepoRoot, "packages/validation/dist/index.d.ts")],
          "@rovixjs/database": [join(monorepoRoot, "packages/database/dist/index.d.ts")],
          "@rovixjs/db-prisma": [join(monorepoRoot, "packages/db-prisma/dist/index.d.ts")],
          "@rovixjs/db-drizzle": [join(monorepoRoot, "packages/db-drizzle/dist/index.d.ts")],
          "@rovixjs/db-mongoose": [join(monorepoRoot, "packages/db-mongoose/dist/index.d.ts")],
          "@rovixjs/observability": [join(monorepoRoot, "packages/observability/dist/index.d.ts")],
          "@rovixjs/logger-pino": [join(monorepoRoot, "packages/logger-pino/dist/index.d.ts")],
          vitest: [join(monorepoRoot, "node_modules/vitest/dist/index.d.ts")],
        };
        tsconfig.compilerOptions["typeRoots"] = [join(monorepoRoot, "node_modules/@types")];
        await writeFile(tsconfigPath, JSON.stringify(tsconfig, null, 2), "utf8");

        const result = spawnSync(
          process.execPath,
          [tscPath, "--noEmit", "--project", tsconfigPath],
          {
            encoding: "utf8",
          },
        );

        expect(
          result.status,
          `tsc compilation failed for ${s.name}:\n${result.stdout}\n${result.stderr}`,
        ).toBe(0);
      } finally {
        await rm(tempParent, { force: true, recursive: true });
      }
    },
    20_000,
  );

  it("performs dry-run scaffolding without modifying filesystem", async () => {
    const tempParent = await mkdtemp(join(tmpdir(), "rovix-dryrun-"));
    try {
      const targetDir = join(tempParent, "dryrun-app");
      const plan = {
        database: "none" as const,
        dryRun: true,
        initializeGit: false,
        installDependencies: false,
        packageManager: "pnpm" as const,
        projectName: "dryrun-app",
        starter: "minimal" as const,
        targetDirectory: targetDir,
      };

      const result = await generateProject(plan);
      expect(result.projectName).toBe("dryrun-app");
      expect(result.filesCreated.length).toBeGreaterThan(5);

      // Verify directory was NOT created on disk
      await expect(readFile(join(targetDir, "package.json"))).rejects.toThrow();
    } finally {
      await rm(tempParent, { force: true, recursive: true });
    }
  });

  it("performs complete generation with transactional staging", async () => {
    const tempParent = await mkdtemp(join(tmpdir(), "rovix-gen-"));
    try {
      const targetDir = join(tempParent, "generated-app");
      const plan = {
        database: "none" as const,
        dryRun: false,
        initializeGit: false,
        installDependencies: false,
        packageManager: "pnpm" as const,
        projectName: "generated-app",
        starter: "minimal" as const,
        targetDirectory: targetDir,
      };

      const result = await generateProject(plan);
      expect(result.projectName).toBe("generated-app");
      expect(result.filesCreated.length).toBeGreaterThan(5);

      // Verify target directory has all files
      const packageJsonContent = await readFile(join(targetDir, "package.json"), "utf8");
      const parsed = JSON.parse(packageJsonContent) as { name: string; type: string };
      expect(parsed.name).toBe("generated-app");
      expect(parsed.type).toBe("module");

      const serverContent = await readFile(join(targetDir, "src", "server.ts"), "utf8");
      expect(serverContent).toContain("createApp");
    } finally {
      await rm(tempParent, { force: true, recursive: true });
    }
  });

  it("includes pnpm-workspace.yaml with allowBuilds only for pnpm projects", () => {
    const pnpmFiles = composeTemplateFiles({
      database: "prisma",
      dialect: "postgresql",
      dryRun: false,
      initializeGit: false,
      installDependencies: false,
      packageManager: "pnpm",
      projectName: "pnpm-app",
      starter: "database",
      targetDirectory: join(tmpdir(), "pnpm-app"),
    });

    const pnpmWorkspace = pnpmFiles.find((f) => f.path === "pnpm-workspace.yaml");
    expect(pnpmWorkspace).toBeDefined();
    expect(pnpmWorkspace?.content).toContain("allowBuilds:");
    expect(pnpmWorkspace?.content).toContain("esbuild: true");
    expect(pnpmWorkspace?.content).toContain('"@prisma/client": true');

    const npmFiles = composeTemplateFiles({
      database: "none",
      dryRun: false,
      initializeGit: false,
      installDependencies: false,
      packageManager: "npm",
      projectName: "npm-app",
      starter: "minimal",
      targetDirectory: join(tmpdir(), "npm-app"),
    });

    expect(npmFiles.find((f) => f.path === "pnpm-workspace.yaml")).toBeUndefined();
  });
});
