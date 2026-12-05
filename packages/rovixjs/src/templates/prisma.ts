import { getPackageScope } from "./renderer.js";

import type { ProjectPlan } from "../types.js";
import type { TemplateFile } from "./types.js";

export function generatePrismaFiles(plan: ProjectPlan): TemplateFile[] {
  const pkgScope = getPackageScope(plan);
  const dialect = plan.dialect ?? "postgresql";
  const datasourceProvider =
    dialect === "sqlite" ? "sqlite" : dialect === "mysql" ? "mysql" : "postgresql";
  const defaultDbUrl =
    dialect === "sqlite"
      ? "file:./dev.db"
      : dialect === "mysql"
        ? "mysql://root:password@localhost:3306/mydb"
        : "postgresql://postgres:postgres@localhost:5432/mydb?schema=public";

  const schemaPrismaContent = `datasource db {
  provider = "${datasourceProvider}"
  url      = env("DATABASE_URL")
}

generator client {
  provider = "prisma-client-js"
}

model User {
  id        String   @id @default(uuid())
  email     String   @unique
  name      String?
  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt
}
`;

  const prismaTsContent = `import { PrismaClient } from "@prisma/client";
import { createPrismaFeature } from "${pkgScope}/db-prisma";

export const prismaClient = new PrismaClient();

export const databaseFeature = createPrismaFeature({
  client: prismaClient,
  name: "default",
});
`;

  const userServiceTsContent = `import { getPrismaToken } from "${pkgScope}/db-prisma";
import type { PrismaClient } from "@prisma/client";

export class UserService {
  static readonly inject = [getPrismaToken()] as const;
  private readonly prisma: PrismaClient;

  constructor(prisma: PrismaClient) {
    this.prisma = prisma;
  }

  async findAll() {
    return this.prisma.user.findMany();
  }

  async findById(id: string) {
    return this.prisma.user.findUnique({ where: { id } });
  }

  async create(data: { email: string; name?: string }) {
    return this.prisma.user.create({ data });
  }
}
`;

  const userFeatureTsContent = `import { defineFeature } from "${pkgScope}/core";
import type { NodeHttpRequest } from "${pkgScope}/node";
import type { RouteRegistry } from "${pkgScope}/router";
import { UserService } from "./users.service.js";

export const usersFeature = defineFeature({
  name: "users",
  providers: [UserService],
});

export function registerUserRoutes(
  routes: RouteRegistry<NodeHttpRequest>,
  getUserService: () => UserService | undefined,
): void {
  routes.get("/api/users", async () => {
    const userService = getUserService();
    if (!userService) {
      return {
        body: JSON.stringify({ error: "Service unavailable" }),
        headers: { "content-type": "application/json" },
        statusCode: 503,
      };
    }
    const users = await userService.findAll();
    return {
      body: JSON.stringify(users),
      headers: { "content-type": "application/json" },
      statusCode: 200,
    };
  });

  routes.post("/api/users", async (context) => {
    const userService = getUserService();
    if (!userService) {
      return {
        body: JSON.stringify({ error: "Service unavailable" }),
        headers: { "content-type": "application/json" },
        statusCode: 503,
      };
    }
    const payload = (typeof context.body === "object" && context.body !== null
      ? context.body
      : {}) as { email?: string; name?: string };
    if (!payload.email) {
      return {
        body: JSON.stringify({ error: "Email is required" }),
        headers: { "content-type": "application/json" },
        statusCode: 400,
      };
    }
    const created = await userService.create({ email: payload.email, name: payload.name });
    return {
      body: JSON.stringify(created),
      headers: { "content-type": "application/json" },
      statusCode: 201,
    };
  });
}
`;

  const healthFeatureTsContent = `import { defineFeature } from "${pkgScope}/core";
import type { NodeHttpRequest } from "${pkgScope}/node";
import type { RouteRegistry } from "${pkgScope}/router";
import { prismaClient } from "../../database/prisma.js";

export const healthFeature = defineFeature({
  name: "health",
});

export function registerHealthRoutes(routes: RouteRegistry<NodeHttpRequest>): void {
  // Liveness probe: checks event loop responsiveness only. Must NOT check external services!
  routes.get("/health/live", () => ({
    body: JSON.stringify({ status: "ok", timestamp: Date.now() }),
    headers: { "content-type": "application/json" },
    statusCode: 200,
  }));

  // Readiness probe: verifies database reachability before accepting traffic.
  routes.get("/health/ready", async () => {
    try {
      await prismaClient.$queryRawUnsafe("SELECT 1");
      return {
        body: JSON.stringify({ database: "healthy", status: "ready", timestamp: Date.now() }),
        headers: { "content-type": "application/json" },
        statusCode: 200,
      };
    } catch {
      return {
        body: JSON.stringify({ database: "unhealthy", status: "degraded", timestamp: Date.now() }),
        headers: { "content-type": "application/json" },
        statusCode: 503,
      };
    }
  });
}
`;

  const appTsContent = `import { createNodeHttpApplication, type NodeHttpRequest } from "${pkgScope}/node";
import type { RouteRegistry } from "${pkgScope}/router";
import { securityPreset } from "${pkgScope}/security";
import { createHttpErrorHandler } from "${pkgScope}/http";
import { observability } from "${pkgScope}/observability";
import { databaseFeature } from "./database/prisma.js";
import { healthFeature, registerHealthRoutes } from "./features/health/health.feature.js";
import { usersFeature, registerUserRoutes } from "./features/users/users.feature.js";
import { UserService } from "./features/users/users.service.js";
import type { AppConfig } from "./config.js";

export function createApp(config: AppConfig) {
  const errorHandler = createHttpErrorHandler({
    environment: config.isDevelopment ? "development" : "production",
  });

  const application: ReturnType<typeof createNodeHttpApplication> = createNodeHttpApplication({
    bodyParser: true,
    configuration: { input: config, validate: (v: unknown): AppConfig => v as AppConfig },
    features: [databaseFeature, healthFeature, usersFeature],
    http: {
      handleRequestError: errorHandler,
      host: config.host,
      port: config.port,
    },
    observability: observability(),
    routes: (routes: RouteRegistry<NodeHttpRequest>) => {
      routes.use(
        securityPreset({
          cors: {
            credentials: true,
            origin: config.corsOrigin,
          },
          rateLimit: {
            maxRequests: 100,
            windowMs: 60_000,
          },
        }),
      );

      registerHealthRoutes(routes);
      registerUserRoutes(routes, () => application.container?.get(UserService));
    },
  });

  return application;
}
`;

  const appTestTsContent = `import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { request as httpRequest } from "node:http";
import { createApp } from "../src/app.js";
import { loadConfiguration } from "../src/config.js";
import type { NodeHttpApplication } from "${pkgScope}/node";

describe("Application E2E", () => {
  let app: NodeHttpApplication<unknown>;
  let port: number;

  beforeEach(async () => {
    const config = { ...loadConfiguration(), port: 0 };
    app = createApp(config);
    await app.initialize();
    port = app.address?.port ?? 0;
  });

  afterEach(async () => {
    await app.shutdown();
  });

  it("serves liveness health probe", async () => {
    const response = await new Promise<{ statusCode: number; body: string }>((resolve, reject) => {
      const req = httpRequest(
        {
          host: "127.0.0.1",
          method: "GET",
          path: "/health/live",
          port,
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (chunk: Uint8Array) => chunks.push(Buffer.from(chunk)));
          res.on("end", () => {
            resolve({
              body: Buffer.concat(chunks).toString("utf8"),
              statusCode: res.statusCode ?? 500,
            });
          });
        },
      );
      req.on("error", reject);
      req.end();
    });

    expect(response.statusCode).toBe(200);
    const data = JSON.parse(response.body);
    expect(data.status).toBe("ok");
  });
});
`;

  const envExampleContent = `# Server Configuration
PORT=3000
HOST=127.0.0.1
CORS_ORIGIN=http://localhost:3000
NODE_ENV=development

# Database Connection
DATABASE_URL="${defaultDbUrl}"
`;

  const readmeContent = `# ${plan.projectName}

A production-ready Node.js backend application built with **RovixJS** and **Prisma**.

## Getting Started

### 1. Install Dependencies
\`\`\`bash
${plan.packageManager} install
\`\`\`

### 2. Configure Environment & Database
\`\`\`bash
cp .env.example .env
\`\`\`
Edit \`.env\` to match your database connection details.

### 3. Generate Prisma Client & Run Migrations
\`\`\`bash
${plan.packageManager} run db:generate
${plan.packageManager} run db:migrate
\`\`\`

### 4. Run Development Server
\`\`\`bash
${plan.packageManager} run start:dev
\`\`\`

The server will start listening at \`http://127.0.0.1:3000\`.

## Available Scripts

- \`${plan.packageManager} run start\` — Start the application via RovixJS CLI.
- \`${plan.packageManager} run start:dev\` (or \`dev\`) — Start development server with watch mode.
- \`${plan.packageManager} run start:debug\` — Start development server with Node.js debugger and watch mode.
- \`${plan.packageManager} run build\` — Compile TypeScript source code to \`dist/\` via \`rovix build\`.
- \`${plan.packageManager} run start:prod\` — Run compiled production build (\`rovix start --prod\`).
- \`${plan.packageManager} run test\` — Run test suite with Vitest.
- \`${plan.packageManager} run typecheck\` — Verify TypeScript types without emitting code.
- \`${plan.packageManager} run db:generate\` — Generate Prisma client types.
- \`${plan.packageManager} run db:migrate\` — Apply database migrations in development.
- \`${plan.packageManager} run db:studio\` — Open Prisma Studio web inspector.
`;

  return [
    { path: "prisma/schema.prisma", content: schemaPrismaContent },
    { path: "src/database/prisma.ts", content: prismaTsContent },
    { path: "src/features/users/users.service.ts", content: userServiceTsContent },
    { path: "src/features/users/users.feature.ts", content: userFeatureTsContent },
    { path: "src/features/health/health.feature.ts", content: healthFeatureTsContent },
    { path: "src/app.ts", content: appTsContent },
    { path: "tests/app.test.ts", content: appTestTsContent },
    { path: ".env.example", content: envExampleContent },
    { path: "README.md", content: readmeContent },
  ];
}
