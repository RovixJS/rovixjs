import { spawnSync } from "node:child_process";
import { access, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  CLI_PROTOCOL_VERSION,
  inspectSourceContent,
  redactInspectSecrets,
  runCli,
  runInspect,
} from "../packages/cli/src/index.js";

const currentDir = dirname(fileURLToPath(import.meta.url));
const monorepoRoot = join(currentDir, "..");
const binPath = join(monorepoRoot, "packages", "cli", "bin", "rovix.js");

describe("Phase 12 CLI JSON protocol and static workspace inspector", () => {
  it("outputs versioned handshake from rovix protocol --json", () => {
    const res = spawnSync(process.execPath, [binPath, "protocol", "--json"], {
      encoding: "utf8",
    });

    expect(res.status).toBe(0);
    const payload = JSON.parse(res.stdout) as {
      capabilities: Record<string, boolean>;
      cliVersion: string;
      command: string;
      commands: string[];
      generators: string[];
      protocolVersion: string;
      styles: string[];
      supportedProtocolVersions: string[];
    };

    expect(payload.command).toBe("protocol");
    expect(payload.protocolVersion).toBe(CLI_PROTOCOL_VERSION);
    expect(payload.supportedProtocolVersions).toContain(CLI_PROTOCOL_VERSION);
    expect(payload.commands).toContain("inspect");
    expect(payload.commands).toContain("protocol");
    expect(payload.generators).toContain("route");
    expect(payload.styles).toEqual(["functional", "class"]);
    expect(payload.capabilities["staticInspect"]).toBe(true);
    expect(payload.capabilities["workspaceTrustSafe"]).toBe(true);
  });

  it("includes protocolVersion and cliVersion in rovix doctor --json", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "rovix-doc-proto-"));
    try {
      await writeFile(
        join(tempDir, "package.json"),
        JSON.stringify({
          dependencies: {
            "@rovixjs-internal/core": "^0.0.0",
            "@rovixjs-internal/node": "^0.0.0",
            "@rovixjs-internal/router": "^0.0.0",
          },
          name: "proto-doctor-app",
          type: "module",
        }),
        "utf8",
      );

      const res = spawnSync(process.execPath, [binPath, "doctor", "--cwd", tempDir, "--json"], {
        encoding: "utf8",
      });
      const payload = JSON.parse(res.stdout) as {
        cliVersion: string;
        command: string;
        diagnostics: unknown[];
        protocolVersion: string;
      };

      expect(payload.command).toBe("doctor");
      expect(payload.protocolVersion).toBe(CLI_PROTOCOL_VERSION);
      expect(payload.cliVersion).toBe("0.0.0");
      expect(Array.isArray(payload.diagnostics)).toBe(true);
    } finally {
      await rm(tempDir, { force: true, recursive: true });
    }
  });

  it("outputs structured JSON for generate --json on dry-run, write, and invalid errors", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "rovix-gen-json-"));
    try {
      await writeFile(
        join(tempDir, "package.json"),
        JSON.stringify({
          dependencies: { "@rovixjs-internal/core": "^0.0.0" },
          name: "gen-json-app",
        }),
        "utf8",
      );

      const dryRun = spawnSync(
        process.execPath,
        [binPath, "generate", "service", "billing", "--cwd", tempDir, "--dry-run", "--json"],
        { encoding: "utf8" },
      );
      expect(dryRun.status).toBe(0);
      const dryPayload = JSON.parse(dryRun.stdout) as {
        command: string;
        dryRun: boolean;
        files: { path: string }[];
        protocolVersion: string;
        success: boolean;
        writtenFiles: string[];
      };
      expect(dryPayload.command).toBe("generate");
      expect(dryPayload.protocolVersion).toBe(CLI_PROTOCOL_VERSION);
      expect(dryPayload.dryRun).toBe(true);
      expect(dryPayload.success).toBe(true);
      expect(dryPayload.files).toHaveLength(1);
      expect(dryPayload.writtenFiles).toEqual(["src/features/billing/billing.service.ts"]);
      await expect(
        access(join(tempDir, "src", "features", "billing", "billing.service.ts")),
      ).rejects.toThrow();

      const realRun = spawnSync(
        process.execPath,
        [binPath, "generate", "service", "billing", "--cwd", tempDir, "--json"],
        { encoding: "utf8" },
      );
      expect(realRun.status).toBe(0);
      const realPayload = JSON.parse(realRun.stdout) as {
        success: boolean;
        writtenFiles: string[];
      };
      expect(realPayload.success).toBe(true);
      expect(realPayload.writtenFiles).toEqual(["src/features/billing/billing.service.ts"]);

      const errRun = spawnSync(
        process.execPath,
        [binPath, "generate", "unknown", "billing", "--cwd", tempDir, "--json"],
        { encoding: "utf8" },
      );
      expect(errRun.status).toBe(1);
      const errPayload = JSON.parse(errRun.stdout) as {
        error: string;
        success: boolean;
      };
      expect(errPayload.success).toBe(false);
      expect(errPayload.error).toContain("Unknown generator type");
    } finally {
      await rm(tempDir, { force: true, recursive: true });
    }
  });

  it("statically inspects routes, features, tokens, and DI components without executing code", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "rovix-inspect-"));
    try {
      await writeFile(
        join(tempDir, "package.json"),
        JSON.stringify({
          dependencies: {
            "@rovixjs-internal/core": "^0.0.0",
            "@rovixjs-internal/node": "^0.0.0",
            "@rovixjs-internal/router": "^0.0.0",
          },
          name: "inspect-app",
          type: "module",
        }),
        "utf8",
      );
      await writeFile(join(tempDir, "tsconfig.json"), "{}", "utf8");
      await mkdir(join(tempDir, "src", "features", "users"), { recursive: true });

      // Include a top-level throw to prove static inspection NEVER imports or executes project code.
      await writeFile(
        join(tempDir, "src", "features", "users", "users.feature.ts"),
        `import { createToken, defineFeature } from "@rovixjs-internal/core";

export const USERS_SERVICE_TOKEN = createToken<UsersService>("UsersService");

// routes.get("/commented-out", () => ({ statusCode: 200 }));
/* app.post("/block-commented", () => ({ statusCode: 200 })); */

export const usersFeature = defineFeature({
  name: "users",
  exports: [USERS_SERVICE_TOKEN],
  dependencies: ["auth"],
  global: false,
  routes: {
    "GET /api/users/health": () => ({ statusCode: 200 }),
  },
});

export class UsersService {
  static readonly inject = [USERS_SERVICE_TOKEN] as const;
}

export class UsersRoute {
  static readonly prefix = "/api/users";
  static readonly routes = {
    "GET /": "list",
    "POST /": "create",
  } as const;
}

export function registerUsersRoutes(routes: any): void {
  routes.get("/api/users/:id", () => ({ statusCode: 200 }));
  routes.get("/api/users/:id", () => ({ statusCode: 200 }));
  routes.post("missing-slash", () => ({ statusCode: 201 }));
}

throw new Error("MUST_NOT_EXECUTE_DURING_INSPECT");
`,
        "utf8",
      );

      const report = await runInspect({ cwd: tempDir });

      expect(report.protocolVersion).toBe(CLI_PROTOCOL_VERSION);
      expect(report.hasTypeScript).toBe(true);
      expect(report.packageScope).toBe("@rovixjs-internal");
      expect(report.scannedFiles).toBe(1);
      expect(report.truncated).toBe(false);

      expect(report.tokens).toHaveLength(1);
      expect(report.tokens[0]?.variableName).toBe("USERS_SERVICE_TOKEN");
      expect(report.tokens[0]?.tokenName).toBe("UsersService");

      expect(report.features).toHaveLength(1);
      expect(report.features[0]?.name).toBe("users");
      expect(report.features[0]?.exports).toEqual(["USERS_SERVICE_TOKEN"]);
      expect(report.features[0]?.dependencies).toEqual(["auth"]);

      const routeStrings = report.routes.map((r) => `${r.method} ${r.fullPath}`);
      expect(routeStrings).toContain("GET /api/users/health");
      expect(routeStrings).toContain("GET /api/users");
      expect(routeStrings).toContain("POST /api/users");
      expect(routeStrings).toContain("GET /api/users/:id");
      expect(routeStrings).not.toContain("GET /commented-out");
      expect(routeStrings).not.toContain("POST /block-commented");

      const serviceComponent = report.components.find((c) => c.name === "UsersService");
      expect(serviceComponent?.kind).toBe("service");
      expect(serviceComponent?.injectTokens).toEqual(["USERS_SERVICE_TOKEN"]);

      const diagCodes = report.diagnostics.map((d) => d.code);
      expect(diagCodes).toContain("ROVIX_DUPLICATE_ROUTE");
      expect(diagCodes).toContain("ROVIX_ROUTE_PATH_LEADING_SLASH");
    } finally {
      await rm(tempDir, { force: true, recursive: true });
    }
  });

  it("caps large workspaces via --max-files and reports truncation", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "rovix-inspect-cap-"));
    try {
      await writeFile(join(tempDir, "package.json"), JSON.stringify({ name: "large-app" }), "utf8");
      await mkdir(join(tempDir, "src"), { recursive: true });
      for (let i = 0; i < 6; i++) {
        await writeFile(
          join(tempDir, "src", `file-${String(i)}.ts`),
          "export const x = 1;\n",
          "utf8",
        );
      }

      const report = await runInspect({ cwd: tempDir, maxFiles: 3 });
      expect(report.scannedFiles).toBe(3);
      expect(report.truncated).toBe(true);
      expect(report.diagnostics.some((d) => d.code === "ROVIX_INSPECT_TRUNCATED")).toBe(true);
    } finally {
      await rm(tempDir, { force: true, recursive: true });
    }
  });

  it("skips symlinks, node_modules, and dist directories during inspection", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "rovix-inspect-skip-"));
    const outsideDir = await mkdtemp(join(tmpdir(), "rovix-inspect-outside-"));
    try {
      await writeFile(join(tempDir, "package.json"), JSON.stringify({ name: "skip-app" }), "utf8");
      await mkdir(join(tempDir, "src", "node_modules", "pkg"), { recursive: true });
      await mkdir(join(tempDir, "src", "dist"), { recursive: true });
      await writeFile(
        join(tempDir, "src", "node_modules", "pkg", "index.ts"),
        'routes.get("/from-nm", () => {});',
        "utf8",
      );
      await writeFile(
        join(tempDir, "src", "dist", "index.js"),
        'routes.get("/from-dist", () => {});',
        "utf8",
      );
      await writeFile(join(outsideDir, "secret.ts"), 'routes.get("/outside", () => {});', "utf8");

      try {
        await symlink(join(outsideDir, "secret.ts"), join(tempDir, "src", "linked.ts"));
      } catch {
        // Symlink creation may require elevated privileges on some Windows setups
      }

      const report = await runInspect({ cwd: tempDir });
      expect(report.routes).toHaveLength(0);
    } finally {
      await rm(tempDir, { force: true, recursive: true });
      await rm(outsideDir, { force: true, recursive: true });
    }
  });

  it("redacts database credentials and bearer tokens in inspect diagnostics", () => {
    const input =
      "Failed connecting to postgresql://admin:supersecret@db.internal:5432/app with Bearer tok_123456";
    const redacted = redactInspectSecrets(input);
    expect(redacted).not.toContain("supersecret");
    expect(redacted).not.toContain("tok_123456");
    expect(redacted).toContain("postgresql://admin:***@");
    expect(redacted).toContain("Bearer ***");
  });

  it("handles rovix inspect and rovix protocol via runCli", async () => {
    expect(await runCli(["protocol", "--help"])).toBe(0);
    expect(await runCli(["inspect", "--help"])).toBe(0);
    expect(await runCli(["inspect", "--max-files", "invalid"])).toBe(1);
  });

  it("parses route calls safely with inspectSourceContent", () => {
    const parsed = inspectSourceContent(
      `app.get("/health", () => ({ statusCode: 200 }));\n`,
      "src/app.ts",
    );
    expect(parsed.routes).toHaveLength(1);
    expect(parsed.routes[0]?.sourceKind).toBe("app");
    expect(parsed.routes[0]?.line).toBe(1);
  });

  it("discovers routes inside nested routes.group() and defineController() without duplicates", () => {
    const source = `
import { defineController } from "@rovixjs-internal/router";

export function registerApiRoutes(routes: any): void {
  routes.get("/health", () => ({ statusCode: 200 }));
  routes.group("/api/v1", (v1: any) => {
    v1.get("/status", () => ({ statusCode: 200 }));
    v1.group("/orders", (routes: any) => {
      routes.post("/", () => ({ statusCode: 201 }));
    });
  });
}

export const usersController = defineController({
  prefix: "/api/users",
  routes: {
    "GET /": "list",
    "POST /": { action: "create" },
  },
});
`;
    const parsed = inspectSourceContent(source, "src/features/api/api.route.ts");
    const routes = parsed.routes.map((r) => `${r.method} ${r.fullPath} (${r.sourceKind})`);

    expect(routes).toContain("GET /health (router)");
    expect(routes).toContain("GET /api/v1/status (router)");
    expect(routes).toContain("POST /api/v1/orders (router)");
    expect(routes).toContain("GET /api/users (controller)");
    expect(routes).toContain("POST /api/users (controller)");
    // Ensure shadowed (routes) inside group was not double-counted without its group prefix
    expect(routes).not.toContain("POST / (router)");
    expect(routes).not.toContain("GET /status (router)");
    expect(parsed.routes).toHaveLength(5);
  });

  it("supports .mjs/.mts component inference and emits JSON errors on invalid inspect flags", () => {
    const jsParsed = inspectSourceContent(
      `export class OrdersService { static inject = []; }\nexport function validateOrder() {}\n`,
      "src/features/orders/orders.service.mjs",
    );
    expect(
      jsParsed.components.some((c) => c.name === "OrdersService" && c.kind === "service"),
    ).toBe(true);
    expect(
      jsParsed.components.some((c) => c.name === "validateOrder" && c.kind === "validator"),
    ).toBe(true);

    const errRun = spawnSync(process.execPath, [binPath, "inspect", "--max-files=0", "--json"], {
      encoding: "utf8",
    });
    expect(errRun.status).toBe(1);
    const errPayload = JSON.parse(errRun.stdout) as {
      command: string;
      error: string;
      success: boolean;
    };
    expect(errPayload.command).toBe("inspect");
    expect(errPayload.success).toBe(false);
    expect(errPayload.error).toContain("Invalid --max-files");
  });
});
