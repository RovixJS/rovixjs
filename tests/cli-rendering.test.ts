import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { composePackageJson, composeTemplateFiles, generateProject } from "create-rovixjs";
import { describe, expect, it } from "vitest";

describe("create-rovixjs template rendering", () => {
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
    expect(filePaths).toContain("src/config.ts");
    expect(filePaths).toContain("src/app.ts");
    expect(filePaths).toContain("src/features/health/health.feature.ts");
    expect(filePaths).toContain("src/features/greeting/greeting.feature.ts");
    expect(filePaths).toContain("tests/app.test.ts");

    const packageJson = composePackageJson(plan);
    const deps = packageJson["dependencies"] as Record<string, string>;
    expect(deps["@rovixjs-internal/core"]).toBeDefined();
    expect(deps["@rovixjs-internal/http"]).toBeDefined();
    expect(deps["@rovixjs-internal/node"]).toBeDefined();
    expect(deps["@rovixjs-internal/router"]).toBeDefined();
    expect(deps["@rovixjs-internal/security"]).toBeDefined();
    expect(deps["@rovixjs-internal/validation"]).toBeDefined();
    expect(deps["@rovixjs-internal/database"]).toBeUndefined();

    // Verify app.ts contains securityPreset
    const appFile = files.find((f) => f.path === "src/app.ts");
    expect(appFile).toBeDefined();
    expect(appFile?.content).toContain("securityPreset");
    expect(appFile?.content).toContain("createHttpErrorHandler");

    // Verify health checks
    const healthFile = files.find((f) => f.path === "src/features/health/health.feature.ts");
    expect(healthFile).toBeDefined();
    expect(healthFile?.content).toContain('routes.get("/health/live"');
    expect(healthFile?.content).toContain('routes.get("/health/ready"');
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

    const packageJson = composePackageJson(plan);
    const deps = packageJson["dependencies"] as Record<string, string>;
    const devDeps = packageJson["devDependencies"] as Record<string, string>;
    const scripts = packageJson["scripts"] as Record<string, string>;

    expect(deps["@rovixjs-internal/database"]).toBeDefined();
    expect(deps["@rovixjs-internal/db-prisma"]).toBeDefined();
    expect(deps["@prisma/client"]).toBeDefined();
    expect(devDeps["prisma"]).toBeDefined();
    expect(scripts["db:generate"]).toBe("prisma generate");
    expect(scripts["db:migrate"]).toBe("prisma migrate dev");

    const schemaFile = files.find((f) => f.path === "prisma/schema.prisma");
    expect(schemaFile?.content).toContain('provider = "postgresql"');

    const userServiceFile = files.find((f) => f.path === "src/features/users/users.service.ts");
    expect(userServiceFile?.content).toContain("getPrismaToken()");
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

    const packageJson = composePackageJson(plan);
    const deps = packageJson["dependencies"] as Record<string, string>;
    const devDeps = packageJson["devDependencies"] as Record<string, string>;
    const scripts = packageJson["scripts"] as Record<string, string>;

    expect(deps["@rovixjs-internal/database"]).toBeDefined();
    expect(deps["@rovixjs-internal/db-drizzle"]).toBeDefined();
    expect(deps["drizzle-orm"]).toBeDefined();
    expect(deps["pg"]).toBeDefined();
    expect(devDeps["drizzle-kit"]).toBeDefined();
    expect(scripts["db:generate"]).toBe("drizzle-kit generate");

    const userServiceFile = files.find((f) => f.path === "src/features/users/users.service.ts");
    expect(userServiceFile?.content).toContain("getDrizzleToken()");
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

    const packageJson = composePackageJson(plan);
    const deps = packageJson["dependencies"] as Record<string, string>;

    expect(deps["@rovixjs-internal/database"]).toBeDefined();
    expect(deps["@rovixjs-internal/db-mongoose"]).toBeDefined();
    expect(deps["mongoose"]).toBeDefined();

    const userServiceFile = files.find((f) => f.path === "src/features/users/users.service.ts");
    expect(userServiceFile?.content).toContain("getMongooseModelToken(");
  });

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
});
