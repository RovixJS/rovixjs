import type { ProjectPlan } from "../types.js";
import type { TemplateFile } from "./types.js";

export function generatePrismaFiles(plan: ProjectPlan): TemplateFile[] {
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
import { createPrismaFeature } from "@rovixjs-internal/db-prisma";

export const prismaClient = new PrismaClient();

export const databaseFeature = createPrismaFeature({
  client: prismaClient,
  name: "default",
});
`;

  const userServiceTsContent = `import { getPrismaToken } from "@rovixjs-internal/db-prisma";
import type { PrismaClient } from "@prisma/client";

export class UserService {
  static readonly inject = [getPrismaToken()] as const;

  constructor(private readonly prisma: PrismaClient) {}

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

  const userFeatureTsContent = `import { defineFeature } from "@rovixjs-internal/core";
import type { NodeHttpRequest } from "@rovixjs-internal/node";
import type { RouterBuilder } from "@rovixjs-internal/router";
import { UserService } from "./users.service.js";

export const usersFeature = defineFeature({
  name: "users",
  providers: [UserService],
});

export function registerUserRoutes(routes: RouterBuilder<NodeHttpRequest>, userService: UserService): void {
  routes.get("/api/users", async () => {
    const users = await userService.findAll();
    return {
      body: JSON.stringify(users),
      headers: { "content-type": "application/json" },
      statusCode: 200,
    };
  });
}
`;

  const healthFeatureTsContent = `import { defineFeature } from "@rovixjs-internal/core";
import type { NodeHttpRequest } from "@rovixjs-internal/node";
import type { RouterBuilder } from "@rovixjs-internal/router";
import { prismaClient } from "../../database/prisma.js";

export const healthFeature = defineFeature({
  name: "health",
});

export function registerHealthRoutes(routes: RouterBuilder<NodeHttpRequest>): void {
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

  const appTsContent = `import { createNodeHttpApplication, type NodeHttpRequest } from "@rovixjs-internal/node";
import { createRouter } from "@rovixjs-internal/router";
import { securityPreset } from "@rovixjs-internal/security";
import { createHttpErrorHandler } from "@rovixjs-internal/http";
import { databaseFeature } from "./database/prisma.js";
import { healthFeature, registerHealthRoutes } from "./features/health/health.feature.js";
import { usersFeature, registerUserRoutes } from "./features/users/users.feature.js";
import { UserService } from "./features/users/users.service.js";
import type { AppConfig } from "./config.js";

export function createApp(config: AppConfig) {
  const errorHandler = createHttpErrorHandler({
    environment: config.isDevelopment ? "development" : "production",
  });

  const application = createNodeHttpApplication({
    configuration: { input: config, validate: (v) => v },
    features: [databaseFeature, healthFeature, usersFeature],
    handler: (req) => router.handle(req),
    http: {
      handleRequestError: errorHandler,
      host: config.host,
      port: config.port,
    },
  });

  const userService = application.container.get(UserService);

  const router = createRouter<NodeHttpRequest>((routes) => {
    routes.use(
      securityPreset({
        cors: {
          credentials: true,
          origin: config.corsOrigin,
        },
        rateLimit: {
          max: 100,
          windowMs: 60_000,
        },
        timeout: 30_000,
      }),
    );

    registerHealthRoutes(routes);
    registerUserRoutes(routes, userService);
  });

  return application;
}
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
${plan.packageManager} run dev
\`\`\`

The server will start listening at \`http://127.0.0.1:3000\`.

## Available Scripts

- \`${plan.packageManager} run dev\` — Start development server with live reload.
- \`${plan.packageManager} run build\` — Compile TypeScript source code to \`dist/\`.
- \`${plan.packageManager} run start\` — Run compiled production build.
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
    { path: ".env.example", content: envExampleContent },
    { path: "README.md", content: readmeContent },
  ];
}
