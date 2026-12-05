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

  const userFeatureTsContent = `import { defineFeature } from "${pkgScope}/node";
import { UserService } from "./users.service.js";

export const usersFeature = defineFeature({
  name: "users",
  providers: [UserService],
  routes(routes, container) {
    const userService = container.get(UserService);

    routes.get("/api/users", async (context) => {
      const users = await userService.findAll();
      return context.json(users);
    });

    routes.post("/api/users", async (context) => {
      const body = context.body;
      if (typeof body !== "object" || body === null || !("email" in body) || typeof body.email !== "string" || body.email.length === 0) {
        return context.json({ error: "Email is required" }, 400);
      }

      const name = "name" in body && typeof body.name === "string" ? body.name : undefined;
      const created = await userService.create({
        email: body.email,
        ...(name !== undefined ? { name } : {}),
      });
      return context.json(created, 201);
    });
  },
});
`;

  const healthFeatureTsContent = `import { getPrismaClient } from "${pkgScope}/db-prisma";
import { defineFeature } from "${pkgScope}/node";
import type { PrismaClient } from "@prisma/client";

export const healthFeature = defineFeature({
  name: "health",
  routes(routes, container) {
    // Liveness probe: checks event loop responsiveness only. Must NOT check external services!
    routes.get("/health/live", (context) =>
      context.json({ status: "ok", timestamp: Date.now() }),
    );

    // Readiness probe: verifies database reachability before accepting traffic.
    routes.get("/health/ready", async (context) => {
      try {
        const prisma = getPrismaClient<PrismaClient>(container);
        await prisma.$queryRawUnsafe("SELECT 1");
        return context.json({ database: "healthy", status: "ready", timestamp: Date.now() });
      } catch {
        return context.json(
          { database: "unhealthy", status: "degraded", timestamp: Date.now() },
          503,
        );
      }
    });
  },
});
`;

  const appTsContent = `import { createApp as createRovixApp, type CreateAppOptions } from "${pkgScope}/node";
import { databaseFeature } from "./database/prisma.js";
import { healthFeature } from "./features/health/health.feature.js";
import { usersFeature } from "./features/users/users.feature.js";

export function createApp(options: CreateAppOptions = {}) {
  return createRovixApp({
    features: [databaseFeature, healthFeature, usersFeature],
    rateLimit: {
      maxRequests: 100,
      windowMs: 60_000,
    },
    ...options,
  });
}

export default createApp;
`;

  const appTestTsContent = `import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { request as httpRequest } from "node:http";
import { createApp } from "../src/app.js";

describe("Application E2E", () => {
  let app: ReturnType<typeof createApp>;
  let port: number;

  beforeEach(async () => {
    app = createApp({ port: 0 });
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
