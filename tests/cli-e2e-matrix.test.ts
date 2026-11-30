import { access, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { get, request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { composePackageJson, detectPackageManager, generateProject } from "create-rovixjs";
import { describe, expect, it } from "vitest";

import { runCli } from "../packages/cli/src/cli.js";
import { handleDoctorCommand } from "../packages/cli/src/commands/doctor.js";
import { handleGenerateCommand } from "../packages/cli/src/commands/generate.js";
import { runDoctor } from "../packages/cli/src/doctor/index.js";
import { validateGeneratorName } from "../packages/cli/src/generators/common.js";
import {
  generateController,
  generateFeature,
  generateGuard,
  generateMiddleware,
  generateRepository,
  generateRoute,
  generateService,
  generateValidator,
} from "../packages/cli/src/generators/index.js";
import { assertSafePathWithinRoot } from "../packages/cli/src/utils/path-safety.js";

function httpGetJson(url: string): Promise<{ body: Record<string, unknown>; statusCode: number }> {
  return new Promise((resolve, reject) => {
    const req = get(url, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.once("end", () => {
        try {
          const raw = Buffer.concat(chunks).toString("utf8");
          const parsed = JSON.parse(raw) as Record<string, unknown>;
          resolve({ body: parsed, statusCode: res.statusCode ?? 500 });
        } catch (err: unknown) {
          reject(err instanceof Error ? err : new Error(String(err)));
        }
      });
    });
    req.once("error", reject);
  });
}

function httpPostJson(
  url: string,
  payload: Record<string, unknown>,
): Promise<{
  body: Record<string, unknown>;
  headers: Record<string, string | string[] | undefined>;
  statusCode: number;
}> {
  return new Promise((resolve, reject) => {
    const parsedUrl = new URL(url);
    const data = JSON.stringify(payload);
    const req = httpRequest(
      {
        headers: {
          "content-length": Buffer.byteLength(data),
          "content-type": "application/json",
        },
        host: parsedUrl.hostname,
        method: "POST",
        path: parsedUrl.pathname,
        port: parsedUrl.port,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.once("end", () => {
          try {
            const raw = Buffer.concat(chunks).toString("utf8");
            const parsed = JSON.parse(raw) as Record<string, unknown>;
            resolve({ body: parsed, headers: res.headers, statusCode: res.statusCode ?? 500 });
          } catch (err: unknown) {
            reject(err instanceof Error ? err : new Error(String(err)));
          }
        });
      },
    );
    req.once("error", reject);
    req.write(data);
    req.end();
  });
}

describe("Phase 09.4 End-to-End Verification Matrix", () => {
  describe("Project Generator Matrix (create-rovixjs)", () => {
    it("scaffolds all four starter configurations with complete manifests and files", async () => {
      const starters = [
        { database: "none" as const, name: "app-minimal", starter: "minimal" as const },
        {
          database: "prisma" as const,
          dialect: "postgresql" as const,
          name: "app-prisma",
          starter: "database" as const,
        },
        {
          database: "drizzle" as const,
          dialect: "mysql" as const,
          name: "app-drizzle-mysql",
          starter: "database" as const,
        },
        {
          database: "drizzle" as const,
          dialect: "sqlite" as const,
          name: "app-drizzle-sqlite",
          starter: "database" as const,
        },
        { database: "mongoose" as const, name: "app-mongoose", starter: "database" as const },
      ];

      for (const config of starters) {
        const tempParent = await mkdtemp(join(tmpdir(), `rovix-matrix-${config.name}-`));
        try {
          const targetDir = join(tempParent, config.name);
          const result = await generateProject({
            database: config.database,
            dialect: "dialect" in config ? config.dialect : undefined,
            initializeGit: false,
            installDependencies: false,
            packageManager: "pnpm",
            projectName: config.name,
            starter: config.starter,
            targetDirectory: targetDir,
          });

          expect(result.projectName).toBe(config.name);
          expect(result.targetDirectory).toBe(targetDir);
          expect(result.filesCreated.length).toBeGreaterThan(6);

          // Verify package manifest
          const manifestContent = await readFile(join(targetDir, "package.json"), "utf8");
          const manifest = JSON.parse(manifestContent) as {
            dependencies: Record<string, string>;
            devDependencies: Record<string, string>;
            name: string;
            scripts: Record<string, string>;
            type: string;
          };

          expect(manifest.name).toBe(config.name);
          expect(manifest.type).toBe("module");
          expect(manifest.scripts["build"]).toBe("rovix build");
          expect(manifest.scripts["start"]).toBe("rovix start");
          expect(manifest.scripts["start:dev"]).toBe("rovix start --watch");
          expect(manifest.scripts["start:debug"]).toBe("rovix start --debug --watch");
          expect(manifest.scripts["start:prod"]).toBe("rovix start --prod");
          expect(manifest.scripts["generate"]).toBe("rovix");
          expect(manifest.scripts["test"]).toBe("vitest run");
          expect(manifest.devDependencies["@rovixjs-internal/cli"]).toBe("^0.0.0");

          // Verify core framework dependencies
          expect(manifest.dependencies["@rovixjs-internal/core"]).toBe("^0.0.0");
          expect(manifest.dependencies["@rovixjs-internal/node"]).toBe("^0.0.0");
          expect(manifest.dependencies["@rovixjs-internal/router"]).toBe("^0.0.0");
          expect(manifest.dependencies["@rovixjs-internal/observability"]).toBe("^0.0.0");
          expect(manifest.dependencies["@rovixjs-internal/logger-pino"]).toBe("^0.0.0");

          // Verify database specific files and dependencies
          if (config.database === "prisma") {
            expect(manifest.dependencies["@rovixjs-internal/db-prisma"]).toBe("^0.0.0");
            expect(manifest.dependencies["@prisma/client"]).toBeDefined();
            await access(join(targetDir, "prisma", "schema.prisma"));
            await access(join(targetDir, "src", "database", "prisma.ts"));
          } else if (config.database === "drizzle") {
            expect(manifest.dependencies["@rovixjs-internal/db-drizzle"]).toBe("^0.0.0");
            expect(manifest.dependencies["drizzle-orm"]).toBeDefined();
            await access(join(targetDir, "drizzle.config.ts"));
            await access(join(targetDir, "src", "database", "schema.ts"));
            await access(join(targetDir, "src", "database", "connection.ts"));
          } else if (config.database === "mongoose") {
            expect(manifest.dependencies["@rovixjs-internal/db-mongoose"]).toBe("^0.0.0");
            expect(manifest.dependencies["mongoose"]).toBeDefined();
            await access(join(targetDir, "src", "database", "connection.ts"));
            await access(join(targetDir, "src", "database", "models", "user.model.ts"));
          }

          // Verify tsconfig.json has rootDir ./
          const tsconfigContent = await readFile(join(targetDir, "tsconfig.json"), "utf8");
          const tsconfig = JSON.parse(tsconfigContent) as {
            compilerOptions: { moduleResolution: string; rootDir: string; strict: boolean };
          };
          expect(tsconfig.compilerOptions.rootDir).toBe("./");
          expect(tsconfig.compilerOptions.strict).toBe(true);
          expect(tsconfig.compilerOptions.moduleResolution).toBe("NodeNext");
        } finally {
          await rm(tempParent, { force: true, recursive: true });
        }
      }
    });

    it("boots runnable Minimal Starter, serves requests, and executes graceful shutdown", async () => {
      const tempParent = await mkdtemp(join(tmpdir(), "rovix-matrix-live-"));
      const targetDir = join(tempParent, "live-app");

      try {
        await generateProject({
          database: "none",
          initializeGit: false,
          installDependencies: false,
          packageManager: "pnpm",
          projectName: "live-app",
          starter: "minimal",
          targetDirectory: targetDir,
        });

        // Import generated createApp dynamically
        const appModuleUrl = pathToFileURL(join(targetDir, "src", "app.ts")).href;
        const { createApp } = (await import(appModuleUrl)) as {
          createApp: (config: {
            corsOrigin: string;
            host: string;
            isDevelopment: boolean;
            port: number;
          }) => {
            address?: { port: number; host: string } | undefined;
            initialize: () => Promise<void>;
            shutdown: () => Promise<void>;
            state: string;
          };
        };

        const app = createApp({
          corsOrigin: "http://localhost:3000",
          host: "127.0.0.1",
          isDevelopment: true,
          port: 0,
        });

        await app.initialize();
        expect(app.state).toBe("ready");
        const port = app.address?.port;
        expect(port).toBeDefined();

        if (port === undefined) {
          throw new Error("Port was not assigned.");
        }

        // Test liveness probe
        const liveRes = await httpGetJson(`http://127.0.0.1:${port.toString()}/health/live`);
        expect(liveRes.statusCode).toBe(200);
        expect(liveRes.body["status"]).toBe("ok");

        // Test readiness probe
        const readyRes = await httpGetJson(`http://127.0.0.1:${port.toString()}/health/ready`);
        expect(readyRes.statusCode).toBe(200);
        expect(readyRes.body["status"]).toBe("ready");

        // Test API endpoint
        const greetingRes = await httpGetJson(`http://127.0.0.1:${port.toString()}/api/greeting`);
        expect(greetingRes.statusCode).toBe(200);
        expect(greetingRes.body["message"]).toBe("Hello from RovixJS!");

        // Test POST echo with body parsing and tracing
        const postRes = await httpPostJson(`http://127.0.0.1:${port.toString()}/api/greeting`, {
          name: "Rovix",
        });
        expect(postRes.statusCode).toBe(201);
        expect(postRes.body["message"]).toBe("Greeting received!");
        expect((postRes.body["data"] as Record<string, unknown>)["name"]).toBe("Rovix");
        expect(postRes.headers["traceparent"]).toBeDefined();

        await app.shutdown();
        expect(app.state).toBe("stopped");
      } finally {
        await rm(tempParent, { force: true, recursive: true });
      }
    });

    it("verifies package scope parameterization (@rovixjs vs @rovixjs-internal)", () => {
      const internalPlan = {
        database: "none" as const,
        packageManager: "pnpm" as const,
        packageScope: "@rovixjs-internal" as const,
        projectName: "scope-test",
        starter: "minimal" as const,
        targetDirectory: "/tmp/scope-test",
      };
      const internalPkg = composePackageJson(internalPlan);
      expect(
        (internalPkg["dependencies"] as Record<string, string>)["@rovixjs-internal/core"],
      ).toBeDefined();

      const publicPlan = {
        database: "none" as const,
        packageManager: "pnpm" as const,
        packageScope: "@rovixjs" as const,
        projectName: "scope-test",
        starter: "minimal" as const,
        targetDirectory: "/tmp/scope-test",
      };
      const publicPkg = composePackageJson(publicPlan);
      expect((publicPkg["dependencies"] as Record<string, string>)["@rovixjs/core"]).toBeDefined();
      expect(
        (publicPkg["dependencies"] as Record<string, string>)["@rovixjs-internal/core"],
      ).toBeUndefined();
    });

    it("verifies package manager detection via user agent and environment", () => {
      const origAgent = process.env["npm_config_user_agent"];
      try {
        process.env["npm_config_user_agent"] = "pnpm/9.0.0 npm/? node/v20.10.0 win32 x64";
        expect(detectPackageManager()).toBe("pnpm");

        process.env["npm_config_user_agent"] = "yarn/1.22.19 npm/? node/v20.10.0 win32 x64";
        expect(detectPackageManager()).toBe("yarn");

        process.env["npm_config_user_agent"] = "npm/10.2.3 node/v20.10.0 win32 x64";
        expect(detectPackageManager()).toBe("npm");
      } finally {
        if (origAgent !== undefined) {
          process.env["npm_config_user_agent"] = origAgent;
        } else {
          delete process.env["npm_config_user_agent"];
        }
      }
    });
  });

  describe("Developer Tooling CLI Matrix (rovix)", () => {
    it("handles all CLI root commands and standard flags", async () => {
      expect(await runCli([])).toBe(0);
      expect(await runCli(["--help"])).toBe(0);
      expect(await runCli(["-h"])).toBe(0);
      expect(await runCli(["help"])).toBe(0);
      expect(await runCli(["--version"])).toBe(0);
      expect(await runCli(["-v"])).toBe(0);
      expect(await runCli(["version"])).toBe(0);
      expect(await runCli(["non-existent-command"])).toBe(1);
    });

    it("supports all generator types, aliases, and dual styles", async () => {
      const tempDir = await mkdtemp(join(tmpdir(), "rovix-matrix-generators-"));
      try {
        // 1. Controller - class and functional
        const c1 = await generateController({
          name: "items",
          projectRoot: tempDir,
          style: "class",
          type: "controller",
        });
        expect(c1.success).toBe(true);
        expect(
          await readFile(join(tempDir, "src/features/items/items.controller.ts"), "utf8"),
        ).toContain("class ItemsController");

        const c2 = await generateController({
          name: "items-fn",
          projectRoot: tempDir,
          style: "functional",
          type: "controller",
        });
        expect(c2.success).toBe(true);
        expect(
          await readFile(join(tempDir, "src/features/items-fn/items-fn.controller.ts"), "utf8"),
        ).toContain("registerItemsFnController");

        // 2. Service - class and functional
        const s1 = await generateService({
          name: "payment",
          projectRoot: tempDir,
          style: "class",
          type: "service",
        });
        expect(s1.success).toBe(true);
        expect(
          await readFile(join(tempDir, "src/features/payment/payment.service.ts"), "utf8"),
        ).toContain("class PaymentService");

        const s2 = await generateService({
          name: "payment-fn",
          projectRoot: tempDir,
          style: "functional",
          type: "service",
        });
        expect(s2.success).toBe(true);
        expect(
          await readFile(join(tempDir, "src/features/payment-fn/payment-fn.service.ts"), "utf8"),
        ).toContain("createPaymentFnService");

        // 3. Repository - class and functional
        const r1 = await generateRepository({
          name: "account",
          projectRoot: tempDir,
          style: "class",
          type: "repository",
        });
        expect(r1.success).toBe(true);
        expect(
          await readFile(join(tempDir, "src/features/account/account.repository.ts"), "utf8"),
        ).toContain("class AccountRepository");

        const r2 = await generateRepository({
          name: "account-fn",
          projectRoot: tempDir,
          style: "functional",
          type: "repository",
        });
        expect(r2.success).toBe(true);
        expect(
          await readFile(join(tempDir, "src/features/account-fn/account-fn.repository.ts"), "utf8"),
        ).toContain("createAccountFnRepository");

        // 4. Middleware - class and functional
        const m1 = await generateMiddleware({
          name: "auth-check",
          projectRoot: tempDir,
          style: "class",
          type: "middleware",
        });
        expect(m1.success).toBe(true);
        expect(
          await readFile(join(tempDir, "src/middleware/auth-check.middleware.ts"), "utf8"),
        ).toContain("class AuthCheckMiddleware");

        const m2 = await generateMiddleware({
          name: "logger-fn",
          projectRoot: tempDir,
          style: "functional",
          type: "middleware",
        });
        expect(m2.success).toBe(true);
        expect(
          await readFile(join(tempDir, "src/middleware/logger-fn.middleware.ts"), "utf8"),
        ).toContain("createLoggerFnMiddleware");

        // 5. Guard - class and functional
        const g1 = await generateGuard({
          name: "roles",
          projectRoot: tempDir,
          style: "class",
          type: "guard",
        });
        expect(g1.success).toBe(true);
        expect(await readFile(join(tempDir, "src/guards/roles.guard.ts"), "utf8")).toContain(
          "class RolesGuard",
        );

        const g2 = await generateGuard({
          name: "roles-fn",
          projectRoot: tempDir,
          style: "functional",
          type: "guard",
        });
        expect(g2.success).toBe(true);
        expect(await readFile(join(tempDir, "src/guards/roles-fn.guard.ts"), "utf8")).toContain(
          "createRolesFnGuard",
        );

        // 6. Validator - class and functional
        const v1 = await generateValidator({
          name: "login",
          projectRoot: tempDir,
          style: "class",
          type: "validator",
        });
        expect(v1.success).toBe(true);
        expect(
          await readFile(join(tempDir, "src/validators/login.validator.ts"), "utf8"),
        ).toContain("class LoginValidator");

        const v2 = await generateValidator({
          name: "login-fn",
          projectRoot: tempDir,
          style: "functional",
          type: "validator",
        });
        expect(v2.success).toBe(true);
        expect(
          await readFile(join(tempDir, "src/validators/login-fn.validator.ts"), "utf8"),
        ).toContain("validateLoginFn");

        // 7. Feature
        const f1 = await generateFeature({
          name: "checkout",
          projectRoot: tempDir,
          type: "feature",
        });
        expect(f1.success).toBe(true);
        expect(
          await readFile(join(tempDir, "src/features/checkout/checkout.feature.ts"), "utf8"),
        ).toContain("checkoutFeature");

        // 8. Route - class and functional
        const rt1 = await generateRoute({
          name: "invoice",
          projectRoot: tempDir,
          style: "class",
          type: "route",
        });
        expect(rt1.success).toBe(true);
        expect(
          await readFile(join(tempDir, "src/features/invoice/invoice.route.ts"), "utf8"),
        ).toContain("class InvoiceRoute");

        const rt2 = await generateRoute({
          name: "invoice-fn",
          projectRoot: tempDir,
          style: "functional",
          type: "route",
        });
        expect(rt2.success).toBe(true);
        expect(
          await readFile(join(tempDir, "src/features/invoice-fn/invoice-fn.route.ts"), "utf8"),
        ).toContain("registerInvoiceFnRoutes");
      } finally {
        await rm(tempDir, { force: true, recursive: true });
      }
    });

    it("verifies CLI flags: --dry-run, --overwrite, --directory, and aliases", async () => {
      const tempDir = await mkdtemp(join(tmpdir(), "rovix-matrix-flags-"));
      try {
        // Mock package.json so CLI detects root
        await writeFile(
          join(tempDir, "package.json"),
          JSON.stringify({ name: "flag-test", dependencies: { "@rovixjs/core": "^0.0.0" } }),
          "utf8",
        );

        // Dry-run check: must not write file
        const dryCode = await handleGenerateCommand([
          "--cwd",
          tempDir,
          "controller",
          "preview",
          "--dry-run",
          "--directory",
          "src/custom",
        ]);
        expect(dryCode).toBe(0);
        await expect(
          access(join(tempDir, "src", "custom", "preview.controller.ts")),
        ).rejects.toThrow();

        // Normal generation into custom directory
        const genCode = await handleGenerateCommand([
          "--cwd",
          tempDir,
          "controller",
          "preview",
          "--directory",
          "src/custom",
        ]);
        expect(genCode).toBe(0);
        await access(join(tempDir, "src", "custom", "preview.controller.ts"));

        // Attempting to overwrite without --overwrite fails with code 1
        const conflictCode = await handleGenerateCommand([
          "--cwd",
          tempDir,
          "controller",
          "preview",
          "--directory",
          "src/custom",
        ]);
        expect(conflictCode).toBe(1);

        // Overwrite with --overwrite succeeds
        const overwriteCode = await handleGenerateCommand([
          "--cwd",
          tempDir,
          "controller",
          "preview",
          "--overwrite",
          "--directory",
          "src/custom",
        ]);
        expect(overwriteCode).toBe(0);

        // Generator aliases: c, s, r, m, v, f
        expect(
          await handleGenerateCommand([
            "--cwd",
            tempDir,
            "c",
            "alias-c",
            "--directory",
            "src/aliases",
          ]),
        ).toBe(0);
        expect(
          await handleGenerateCommand([
            "--cwd",
            tempDir,
            "s",
            "alias-s",
            "--directory",
            "src/aliases",
          ]),
        ).toBe(0);
        expect(
          await handleGenerateCommand([
            "--cwd",
            tempDir,
            "r",
            "alias-r",
            "--directory",
            "src/aliases",
          ]),
        ).toBe(0);
        expect(
          await handleGenerateCommand([
            "--cwd",
            tempDir,
            "m",
            "alias-m",
            "--directory",
            "src/aliases",
          ]),
        ).toBe(0);
        expect(
          await handleGenerateCommand([
            "--cwd",
            tempDir,
            "v",
            "alias-v",
            "--directory",
            "src/aliases",
          ]),
        ).toBe(0);
        expect(
          await handleGenerateCommand([
            "--cwd",
            tempDir,
            "f",
            "alias-f",
            "--directory",
            "src/aliases",
          ]),
        ).toBe(0);
      } finally {
        await rm(tempDir, { force: true, recursive: true });
      }
    });

    it("enforces adversarial path safety and reserved device protection", () => {
      // Valid names pass
      expect(() => {
        validateGeneratorName("user-profile", "Service");
      }).not.toThrow();
      expect(() => {
        validateGeneratorName("UserProfile", "Service");
      }).not.toThrow();
      expect(() => {
        validateGeneratorName("user_service", "Service");
      }).not.toThrow();

      // Invalid names throw
      expect(() => {
        validateGeneratorName("../malicious", "Service");
      }).toThrow(/path separators or path traversal/);
      expect(() => {
        validateGeneratorName("foo/bar", "Service");
      }).toThrow(/path separators or path traversal/);
      expect(() => {
        validateGeneratorName("foo\\bar", "Service");
      }).toThrow(/path separators or path traversal/);
      expect(() => {
        validateGeneratorName("foo\0bar", "Service");
      }).toThrow(/null bytes/);
      expect(() => {
        validateGeneratorName("foo!bar", "Service");
      }).toThrow(/alphanumeric characters/);

      // Windows reserved names throw
      const reserved = ["CON", "PRN", "AUX", "NUL", "COM1", "COM9", "LPT1", "LPT9"];
      for (const name of reserved) {
        expect(() => {
          validateGeneratorName(name, "Service");
        }).toThrow(/reserved device name/);
        expect(() => {
          validateGeneratorName(name.toLowerCase(), "Service");
        }).toThrow(/reserved device name/);
      }

      // Root containment
      const root = join(tmpdir(), "project-root");
      expect(assertSafePathWithinRoot(join(root, "src", "file.ts"), root)).toBe(
        join(root, "src", "file.ts"),
      );
      expect(() => {
        assertSafePathWithinRoot(join(root, "..", "escaped.ts"), root);
      }).toThrow(/resolves outside allowed project root/);
    });

    it("verifies doctor diagnostic report and absolute secret redaction", async () => {
      const tempDir = await mkdtemp(join(tmpdir(), "rovix-matrix-doc-"));
      try {
        const secret = "TOP_SECRET_CREDENTIAL_XYZ_98765";
        await writeFile(
          join(tempDir, "package.json"),
          JSON.stringify({
            name: "doc-test-app",
            type: "module",
            dependencies: {
              "@rovixjs-internal/core": "^0.0.0",
              "@rovixjs-internal/node": "^0.0.0",
              "@rovixjs-internal/router": "^0.0.0",
            },
            devDependencies: {
              typescript: "^5.6.0",
            },
          }),
          "utf8",
        );

        await writeFile(
          join(tempDir, ".env"),
          `DATABASE_URL="mongodb://admin:${secret}@cluster0.internal:27017/prod"\n`,
          "utf8",
        );

        const report = await runDoctor(tempDir);
        expect(report.isHealthy).toBe(true);
        expect(report.errorCount).toBe(0);

        const serialized = JSON.stringify(report);
        // Secret credential and host must never appear in diagnostic report
        expect(serialized).not.toContain(secret);
        expect(serialized).not.toContain("cluster0.internal");

        // Doctor CLI command exit code
        const code = await handleDoctorCommand(["--cwd", tempDir, "--json"]);
        expect(code).toBe(0);
      } finally {
        await rm(tempDir, { force: true, recursive: true });
      }
    });
  });
});
