import { getPackageScope } from "./renderer.js";

import type { ProjectPlan } from "../types.js";
import type { TemplateFile } from "./types.js";

export function generateDrizzleFiles(plan: ProjectPlan): TemplateFile[] {
  const pkgScope = getPackageScope(plan);
  const dialect = plan.dialect ?? "postgresql";
  const defaultDbUrl =
    dialect === "sqlite"
      ? "file:./dev.db"
      : dialect === "mysql"
        ? "mysql://root:password@localhost:3306/mydb"
        : "postgresql://postgres:postgres@localhost:5432/mydb";

  const drizzleConfigContent = `import { defineConfig } from "drizzle-kit";

export default defineConfig({
  schema: "./src/database/schema.ts",
  out: "./drizzle",
  dialect: "${dialect}",
  dbCredentials: {
    url: process.env.DATABASE_URL ?? "${defaultDbUrl}",
  },
});
`;

  const schemaTsContent =
    dialect === "mysql"
      ? `import { mysqlTable, varchar, timestamp } from "drizzle-orm/mysql-core";

export const users = mysqlTable("users", {
  id: varchar("id", { length: 36 }).primaryKey(),
  email: varchar("email", { length: 255 }).notNull().unique(),
  name: varchar("name", { length: 255 }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull().onUpdateNow(),
});

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
`
      : dialect === "sqlite"
        ? `import { sqliteTable, text, integer } from "drizzle-orm/sqlite-core";

export const users = sqliteTable("users", {
  id: text("id").primaryKey(),
  email: text("email").notNull().unique(),
  name: text("name"),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull().$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp" }).notNull().$defaultFn(() => new Date()),
});

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
`
        : `import { pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

export const users = pgTable("users", {
  id: uuid("id").defaultRandom().primaryKey(),
  email: text("email").notNull().unique(),
  name: text("name"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
`;

  const connectionTsContent =
    dialect === "mysql"
      ? `import { createDrizzleFeature } from "${pkgScope}/db-drizzle";
import { drizzle } from "drizzle-orm/mysql2";
import mysql from "mysql2/promise";
import * as schema from "./schema.js";

const pool = mysql.createPool(process.env.DATABASE_URL ?? "${defaultDbUrl}");

export const db = drizzle(pool, { mode: "default", schema });

export const databaseFeature = createDrizzleFeature({
  db: { db, client: pool },
  name: "default",
});
`
      : dialect === "sqlite"
        ? `import { createDrizzleFeature } from "${pkgScope}/db-drizzle";
import { drizzle } from "drizzle-orm/better-sqlite3";
import Database from "better-sqlite3";
import * as schema from "./schema.js";

const client = new Database(process.env.DATABASE_URL?.replace(/^file:/, "") ?? "./dev.db");

export const db = drizzle(client, { schema });

export const databaseFeature = createDrizzleFeature({
  db: { db, client },
  name: "default",
});
`
        : `import { createDrizzleFeature } from "${pkgScope}/db-drizzle";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema.js";

const pool = new Pool({
  connectionString: process.env.DATABASE_URL ?? "${defaultDbUrl}",
});

export const db = drizzle(pool, { schema });

export const databaseFeature = createDrizzleFeature({
  db: { db, client: pool },
  name: "default",
});
`;

  const userServiceTsContent =
    dialect === "mysql"
      ? `import { getDrizzleToken } from "${pkgScope}/db-drizzle";
import { eq } from "drizzle-orm";
import type { MySql2Database } from "drizzle-orm/mysql2";
import * as schema from "../../database/schema.js";

export class UserService {
  static readonly inject = [getDrizzleToken()] as const;

  private readonly db: MySql2Database<typeof schema>;

  constructor(db: MySql2Database<typeof schema>) {
    this.db = db;
  }

  async findAll() {
    return this.db.select().from(schema.users);
  }

  async findById(id: string) {
    const [user] = await this.db
      .select()
      .from(schema.users)
      .where(eq(schema.users.id, id));
    return user ?? null;
  }

  async create(data: { email: string; name?: string }) {
    const id = crypto.randomUUID();
    await this.db.insert(schema.users).values({ id, ...data });
    return this.findById(id);
  }
}
`
      : dialect === "sqlite"
        ? `import { getDrizzleToken } from "${pkgScope}/db-drizzle";
import { eq } from "drizzle-orm";
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import * as schema from "../../database/schema.js";

export class UserService {
  static readonly inject = [getDrizzleToken()] as const;

  private readonly db: BetterSQLite3Database<typeof schema>;

  constructor(db: BetterSQLite3Database<typeof schema>) {
    this.db = db;
  }

  async findAll() {
    return this.db.select().from(schema.users);
  }

  async findById(id: string) {
    const [user] = await this.db
      .select()
      .from(schema.users)
      .where(eq(schema.users.id, id));
    return user ?? null;
  }

  async create(data: { email: string; name?: string }) {
    const [user] = await this.db
      .insert(schema.users)
      .values({ id: crypto.randomUUID(), ...data })
      .returning();
    return user;
  }
}
`
        : `import { getDrizzleToken } from "${pkgScope}/db-drizzle";
import { eq } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import * as schema from "../../database/schema.js";

export class UserService {
  static readonly inject = [getDrizzleToken()] as const;

  private readonly db: NodePgDatabase<typeof schema>;

  constructor(db: NodePgDatabase<typeof schema>) {
    this.db = db;
  }

  async findAll() {
    return this.db.select().from(schema.users);
  }

  async findById(id: string) {
    const [user] = await this.db
      .select()
      .from(schema.users)
      .where(eq(schema.users.id, id));
    return user ?? null;
  }

  async create(data: { email: string; name?: string }) {
    const [user] = await this.db.insert(schema.users).values(data).returning();
    return user;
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

  const healthFeatureTsContent = `import { getDrizzleClient } from "${pkgScope}/db-drizzle";
import { defineFeature } from "${pkgScope}/node";
import { sql } from "drizzle-orm";
import type { db as appDatabase } from "../../database/connection.js";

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
        const db = getDrizzleClient<typeof appDatabase>(container);
        await db.execute(sql\`SELECT 1\`);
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
import { databaseFeature } from "./database/connection.js";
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

A production-ready Node.js backend application built with **RovixJS** and **Drizzle ORM**.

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

### 3. Generate Schema & Apply Migrations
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
- \`${plan.packageManager} run db:generate\` — Generate Drizzle migrations from schema.
- \`${plan.packageManager} run db:migrate\` — Apply pending Drizzle migrations.
- \`${plan.packageManager} run db:studio\` — Open Drizzle Studio web inspector.
`;

  return [
    { path: "drizzle.config.ts", content: drizzleConfigContent },
    { path: "src/database/schema.ts", content: schemaTsContent },
    { path: "src/database/connection.ts", content: connectionTsContent },
    { path: "src/features/users/users.service.ts", content: userServiceTsContent },
    { path: "src/features/users/users.feature.ts", content: userFeatureTsContent },
    { path: "src/features/health/health.feature.ts", content: healthFeatureTsContent },
    { path: "src/app.ts", content: appTsContent },
    { path: "tests/app.test.ts", content: appTestTsContent },
    { path: ".env.example", content: envExampleContent },
    { path: "README.md", content: readmeContent },
  ];
}
