import { getPackageScope } from "./renderer.js";

import type { ProjectPlan } from "../types.js";
import type { TemplateFile } from "./types.js";

export function generateMongooseFiles(plan: ProjectPlan): TemplateFile[] {
  const pkgScope = getPackageScope(plan);
  const defaultDbUrl = "mongodb://127.0.0.1:27017/my_app";

  const userModelTsContent = `import type { MongooseModelDefinition } from "${pkgScope}/db-mongoose";
import { Schema } from "mongoose";

export interface UserDocument {
  email: string;
  name?: string;
  createdAt: Date;
  updatedAt: Date;
}

export const userSchema = new Schema<UserDocument>(
  {
    email: { type: String, required: true, unique: true },
    name: { type: String },
  },
  { timestamps: true },
);

export const userModelDefinition: MongooseModelDefinition = {
  name: "User",
  schema: userSchema,
};
`;

  const connectionTsContent = `import { createMongooseFeature } from "${pkgScope}/db-mongoose";
import { userModelDefinition } from "./models/user.model.js";

export const databaseFeature = createMongooseFeature({
  models: [userModelDefinition],
  name: "default",
  uri: process.env.MONGODB_URI ?? "${defaultDbUrl}",
});
`;

  const userServiceTsContent = `import { getMongooseModelToken, getMongooseToken } from "${pkgScope}/db-mongoose";
import type { Connection, Model } from "mongoose";
import type { UserDocument } from "../../database/models/user.model.js";

export class UserService {
  static readonly inject = [
    getMongooseToken(),
    getMongooseModelToken("User"),
  ] as const;
  private readonly connection: Connection;
  private readonly userModel: Model<UserDocument>;

  constructor(connection: Connection, userModel: Model<UserDocument>) {
    this.connection = connection;
    this.userModel = userModel;
  }

  async findAll() {
    return this.userModel.find().lean().exec();
  }

  async findById(id: string) {
    return this.userModel.findById(id).lean().exec();
  }

  async create(data: { email: string; name?: string }) {
    return this.userModel.create(data);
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

  const healthFeatureTsContent = `import { getMongooseClient } from "${pkgScope}/db-mongoose";
import { defineFeature } from "${pkgScope}/node";

export const healthFeature = defineFeature({
  name: "health",
  routes(routes, container) {
    // Liveness probe: checks event loop responsiveness only. Must NOT check external services!
    routes.get("/health/live", (context) =>
      context.json({ status: "ok", timestamp: Date.now() }),
    );

    // Readiness probe: verifies MongoDB connection status before accepting traffic.
    routes.get("/health/ready", async (context) => {
      try {
        const conn = getMongooseClient(container);
        if (conn.readyState === 1) {
          return context.json({ database: "healthy", status: "ready", timestamp: Date.now() });
        }
        return context.json(
          { database: "disconnected", status: "degraded", timestamp: Date.now() },
          503,
        );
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

# MongoDB Connection URI
MONGODB_URI="${defaultDbUrl}"
`;

  const readmeContent = `# ${plan.projectName}

A production-ready Node.js backend application built with **RovixJS** and **Mongoose** (MongoDB).

## Getting Started

### 1. Install Dependencies
\`\`\`bash
${plan.packageManager} install
\`\`\`

### 2. Configure Environment & Database
\`\`\`bash
cp .env.example .env
\`\`\`
Edit \`.env\` to match your MongoDB connection URI.

### 3. Run Development Server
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

> **Note on MongoDB Transactions**: MongoDB multi-document ACID transactions (\`session.withTransaction\`) require a replica set or sharded cluster configuration.
`;

  return [
    { path: "src/database/models/user.model.ts", content: userModelTsContent },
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
