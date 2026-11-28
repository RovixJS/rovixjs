import { spawnSync } from "node:child_process";
import { access, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  generateController,
  generateFeature,
  generateGuard,
  generateMiddleware,
  generateRepository,
  generateRoute,
  generateService,
  generateValidator,
  runGenerator,
} from "../packages/cli/src/generators/index.js";

const currentDir = dirname(fileURLToPath(import.meta.url));
const monorepoRoot = join(currentDir, "..");
const tscPath = join(monorepoRoot, "node_modules", "typescript", "bin", "tsc");

async function fileExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

describe("@rovixjs/cli feature generators", () => {
  it("generates class and functional controllers cleanly", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "rovix-gen-controller-"));
    try {
      // Class controller
      const classRes = await generateController({
        name: "users",
        projectRoot: tempDir,
        style: "class",
        type: "controller",
      });
      expect(classRes.success).toBe(true);
      expect(classRes.writtenFiles).toContain("src/features/users/users.controller.ts");

      const classContent = await readFile(
        join(tempDir, "src/features/users/users.controller.ts"),
        "utf8",
      );
      expect(classContent).toContain("class UsersController");
      expect(classContent).toContain("async list(");
      expect(classContent).toContain("async getById(");

      // Functional controller in custom dir
      const funcRes = await generateController({
        directory: "src/api/users",
        name: "users",
        projectRoot: tempDir,
        style: "functional",
        type: "controller",
      });
      expect(funcRes.success).toBe(true);
      expect(funcRes.writtenFiles).toContain("src/api/users/users.controller.ts");

      const funcContent = await readFile(
        join(tempDir, "src/api/users/users.controller.ts"),
        "utf8",
      );
      expect(funcContent).toContain("registerUsersController");
      expect(funcContent).toContain("RouteRegistry");
    } finally {
      await rm(tempDir, { force: true, recursive: true });
    }
  });

  it("generates class and functional routes cleanly", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "rovix-gen-route-"));
    try {
      // Functional route
      const funcRes = await generateRoute({
        name: "orders",
        projectRoot: tempDir,
        style: "functional",
        type: "route",
      });
      expect(funcRes.success).toBe(true);
      expect(funcRes.writtenFiles).toContain("src/features/orders/orders.route.ts");

      const funcContent = await readFile(
        join(tempDir, "src/features/orders/orders.route.ts"),
        "utf8",
      );
      expect(funcContent).toContain("registerOrdersRoutes");
      expect(funcContent).toContain("RouteRegistry");
      expect(funcContent).toContain('routes.get("/api/orders"');
      expect(funcContent).toContain('routes.post("/api/orders"');

      // Class route in custom directory
      const classRes = await generateRoute({
        directory: "src/api/orders",
        name: "orders",
        projectRoot: tempDir,
        style: "class",
        type: "route",
      });
      expect(classRes.success).toBe(true);
      expect(classRes.writtenFiles).toContain("src/api/orders/orders.route.ts");

      const classContent = await readFile(join(tempDir, "src/api/orders/orders.route.ts"), "utf8");
      expect(classContent).toContain("class OrdersRoute");
      expect(classContent).toContain('static readonly prefix = "/api/orders"');
      expect(classContent).toContain("async list(");
      expect(classContent).toContain("async getById(");
      expect(classContent).toContain("async create(");
    } finally {
      await rm(tempDir, { force: true, recursive: true });
    }
  });

  it("generates class and functional services cleanly", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "rovix-gen-service-"));
    try {
      const classRes = await generateService({
        name: "orders",
        projectRoot: tempDir,
        style: "class",
        type: "service",
      });
      expect(classRes.success).toBe(true);
      expect(classRes.writtenFiles).toContain("src/features/orders/orders.service.ts");

      const classContent = await readFile(
        join(tempDir, "src/features/orders/orders.service.ts"),
        "utf8",
      );
      expect(classContent).toContain("class OrdersService");

      const funcRes = await generateService({
        directory: "src/services",
        name: "orders",
        projectRoot: tempDir,
        style: "functional",
        type: "service",
      });
      expect(funcRes.success).toBe(true);
      const funcContent = await readFile(join(tempDir, "src/services/orders.service.ts"), "utf8");
      expect(funcContent).toContain("createOrdersService");
    } finally {
      await rm(tempDir, { force: true, recursive: true });
    }
  });

  it("generates repositories for data abstraction", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "rovix-gen-repo-"));
    try {
      const classRes = await generateRepository({
        name: "products",
        projectRoot: tempDir,
        style: "class",
        type: "repository",
      });
      expect(classRes.success).toBe(true);
      expect(classRes.writtenFiles).toContain("src/features/products/products.repository.ts");

      const funcRes = await generateRepository({
        directory: "src/repositories",
        name: "products",
        projectRoot: tempDir,
        style: "functional",
        type: "repository",
      });
      expect(funcRes.success).toBe(true);
    } finally {
      await rm(tempDir, { force: true, recursive: true });
    }
  });

  it("generates middleware conforming to HTTP contracts", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "rovix-gen-mw-"));
    try {
      const res = await generateMiddleware({
        name: "request-logger",
        projectRoot: tempDir,
        style: "functional",
        type: "middleware",
      });
      expect(res.success).toBe(true);
      expect(res.writtenFiles).toContain("src/middleware/request-logger.middleware.ts");

      const content = await readFile(
        join(tempDir, "src/middleware/request-logger.middleware.ts"),
        "utf8",
      );
      expect(content).toContain("createRequestLoggerMiddleware");
      expect(content).toContain("HttpMiddleware");
    } finally {
      await rm(tempDir, { force: true, recursive: true });
    }
  });

  it("generates guards for authorization checks", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "rovix-gen-guard-"));
    try {
      const res = await generateGuard({
        name: "admin",
        projectRoot: tempDir,
        style: "functional",
        type: "guard",
      });
      expect(res.success).toBe(true);
      expect(res.writtenFiles).toContain("src/guards/admin.guard.ts");

      const content = await readFile(join(tempDir, "src/guards/admin.guard.ts"), "utf8");
      expect(content).toContain("createAdminGuard");
      expect(content).toContain("UnauthorizedError");
    } finally {
      await rm(tempDir, { force: true, recursive: true });
    }
  });

  it("generates validators conforming to validation contracts", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "rovix-gen-val-"));
    try {
      const res = await generateValidator({
        name: "create-user",
        projectRoot: tempDir,
        style: "functional",
        type: "validator",
      });
      expect(res.success).toBe(true);
      expect(res.writtenFiles).toContain("src/validators/create-user.validator.ts");

      const content = await readFile(
        join(tempDir, "src/validators/create-user.validator.ts"),
        "utf8",
      );
      expect(content).toContain("validateCreateUser");
      expect(content).toContain("ValidationError");
    } finally {
      await rm(tempDir, { force: true, recursive: true });
    }
  });

  it("generates features with route registration", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "rovix-gen-feature-"));
    try {
      const res = await generateFeature({
        name: "billing",
        projectRoot: tempDir,
        type: "feature",
      });
      expect(res.success).toBe(true);
      expect(res.writtenFiles).toContain("src/features/billing/billing.feature.ts");

      const content = await readFile(
        join(tempDir, "src/features/billing/billing.feature.ts"),
        "utf8",
      );
      expect(content).toContain("billingFeature");
      expect(content).toContain("defineFeature");
      expect(content).toContain("registerBillingRoutes");
    } finally {
      await rm(tempDir, { force: true, recursive: true });
    }
  });

  it("respects dry-run mode and writes zero files to disk", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "rovix-gen-dryrun-"));
    try {
      const res = await generateController({
        dryRun: true,
        name: "dry-controller",
        projectRoot: tempDir,
        type: "controller",
      });
      expect(res.success).toBe(true);
      expect(res.files.length).toBe(1);

      const filePath = join(tempDir, "src/features/dry-controller/dry-controller.controller.ts");
      expect(await fileExists(filePath)).toBe(false);
    } finally {
      await rm(tempDir, { force: true, recursive: true });
    }
  });

  it("prevents accidental file overwrite unless --overwrite is passed", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "rovix-gen-overwrite-"));
    try {
      // First generation
      const first = await generateService({
        name: "account",
        projectRoot: tempDir,
        type: "service",
      });
      expect(first.success).toBe(true);

      // Second generation without overwrite: fails with conflict
      const second = await generateService({
        name: "account",
        overwrite: false,
        projectRoot: tempDir,
        type: "service",
      });
      expect(second.success).toBe(false);
      expect(second.error).toContain("Conflict: File(s) already exist");

      // Third generation with overwrite: succeeds
      const third = await generateService({
        name: "account",
        overwrite: true,
        projectRoot: tempDir,
        type: "service",
      });
      expect(third.success).toBe(true);

      // Verify runGenerator dispatcher works
      const runRes = await runGenerator({
        name: "invoice",
        projectRoot: tempDir,
        type: "service",
      });
      expect(runRes.success).toBe(true);
      expect(runRes.writtenFiles).toContain("src/features/invoice/invoice.service.ts");
    } finally {
      await rm(tempDir, { force: true, recursive: true });
    }
  });

  it("rejects invalid names and path traversal attempts", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "rovix-gen-security-"));
    try {
      await expect(
        generateService({
          name: "../escape",
          projectRoot: tempDir,
          type: "service",
        }),
      ).rejects.toThrow("must not contain path separators");

      await expect(
        generateService({
          name: "CON",
          projectRoot: tempDir,
          type: "service",
        }),
      ).rejects.toThrow("Windows reserved device name");

      await expect(
        generateService({
          name: "bad\0name",
          projectRoot: tempDir,
          type: "service",
        }),
      ).rejects.toThrow("must not contain null bytes");
    } finally {
      await rm(tempDir, { force: true, recursive: true });
    }
  });

  it("compiles all generated files cleanly under tsc --noEmit", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "rovix-gen-compile-"));
    try {
      // 1. Generate all generator types in the test project
      await generateFeature({
        name: "catalog",
        packageScope: "@rovixjs-internal",
        projectRoot: tempDir,
        type: "feature",
      });
      await generateController({
        name: "catalog",
        packageScope: "@rovixjs-internal",
        projectRoot: tempDir,
        style: "class",
        type: "controller",
      });
      await generateController({
        name: "catalog-func",
        directory: "src/controllers",
        packageScope: "@rovixjs-internal",
        style: "functional",
        projectRoot: tempDir,
        type: "controller",
      });
      await generateService({
        name: "catalog",
        packageScope: "@rovixjs-internal",
        projectRoot: tempDir,
        style: "class",
        type: "service",
      });
      await generateService({
        name: "catalog-func",
        directory: "src/services",
        packageScope: "@rovixjs-internal",
        style: "functional",
        projectRoot: tempDir,
        type: "service",
      });
      await generateRepository({
        name: "catalog",
        packageScope: "@rovixjs-internal",
        projectRoot: tempDir,
        style: "class",
        type: "repository",
      });
      await generateRepository({
        name: "catalog-func",
        directory: "src/repositories",
        packageScope: "@rovixjs-internal",
        style: "functional",
        projectRoot: tempDir,
        type: "repository",
      });
      await generateMiddleware({
        name: "trace",
        packageScope: "@rovixjs-internal",
        projectRoot: tempDir,
        style: "functional",
        type: "middleware",
      });
      await generateMiddleware({
        directory: "src/middleware",
        name: "trace-class",
        packageScope: "@rovixjs-internal",
        projectRoot: tempDir,
        style: "class",
        type: "middleware",
      });
      await generateGuard({
        name: "api-key",
        packageScope: "@rovixjs-internal",
        projectRoot: tempDir,
        style: "functional",
        type: "guard",
      });
      await generateGuard({
        directory: "src/guards",
        name: "api-key-class",
        packageScope: "@rovixjs-internal",
        projectRoot: tempDir,
        style: "class",
        type: "guard",
      });
      await generateValidator({
        name: "product",
        packageScope: "@rovixjs-internal",
        projectRoot: tempDir,
        style: "functional",
        type: "validator",
      });
      await generateValidator({
        directory: "src/validators",
        name: "product-class",
        packageScope: "@rovixjs-internal",
        projectRoot: tempDir,
        style: "class",
        type: "validator",
      });
      await generateRoute({
        name: "product-route",
        packageScope: "@rovixjs-internal",
        projectRoot: tempDir,
        style: "functional",
        type: "route",
      });
      await generateRoute({
        directory: "src/routes",
        name: "product-route-class",
        packageScope: "@rovixjs-internal",
        projectRoot: tempDir,
        style: "class",
        type: "route",
      });

      // 2. Write valid tsconfig.json linking to monorepo dist
      const tsconfig = {
        compilerOptions: {
          erasableSyntaxOnly: true,
          exactOptionalPropertyTypes: true,
          module: "NodeNext",
          moduleResolution: "NodeNext",
          noImplicitAny: true,
          noImplicitOverride: true,
          noImplicitReturns: true,
          noUncheckedIndexedAccess: true,
          paths: {
            "@rovixjs-internal/core": [join(monorepoRoot, "packages/core/dist/index.d.ts")],
            "@rovixjs-internal/http": [join(monorepoRoot, "packages/http/dist/index.d.ts")],
            "@rovixjs-internal/node": [join(monorepoRoot, "packages/node/dist/index.d.ts")],
            "@rovixjs-internal/router": [join(monorepoRoot, "packages/router/dist/index.d.ts")],
            "@rovixjs-internal/security": [join(monorepoRoot, "packages/security/dist/index.d.ts")],
            "@rovixjs-internal/validation": [
              join(monorepoRoot, "packages/validation/dist/index.d.ts"),
            ],
            "@rovixjs-internal/observability": [
              join(monorepoRoot, "packages/observability/dist/index.d.ts"),
            ],
            "@rovixjs-internal/logger-pino": [
              join(monorepoRoot, "packages/logger-pino/dist/index.d.ts"),
            ],
          },
          rootDir: "./",
          strict: true,
          target: "ES2022",
          typeRoots: [join(monorepoRoot, "node_modules/@types")],
          types: ["node"],
        },
        include: ["src/**/*"],
      };

      const tsconfigPath = join(tempDir, "tsconfig.json");
      await writeFile(tsconfigPath, JSON.stringify(tsconfig, null, 2), "utf8");

      // 3. Run tsc --noEmit
      const result = spawnSync(process.execPath, [tscPath, "--noEmit", "--project", tsconfigPath], {
        encoding: "utf8",
      });

      expect(
        result.status,
        `tsc compilation of generated files failed:\n${result.stdout}\n${result.stderr}`,
      ).toBe(0);
    } finally {
      await rm(tempDir, { force: true, recursive: true });
    }
  }, 25_000);
});
