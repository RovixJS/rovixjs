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
import { getMongooseClient } from "${pkgScope}/db-mongoose";
import type { Container } from "${pkgScope}/core";

export const healthFeature = defineFeature({
  name: "health",
});

export function registerHealthRoutes(
  routes: RouteRegistry<NodeHttpRequest>,
  getContainer: () => Container | undefined,
): void {
  // Liveness probe: checks event loop responsiveness only. Must NOT check external services!
  routes.get("/health/live", () => ({
    body: JSON.stringify({ status: "ok", timestamp: Date.now() }),
    headers: { "content-type": "application/json" },
    statusCode: 200,
  }));

  // Readiness probe: verifies MongoDB connection status before accepting traffic.
  routes.get("/health/ready", async () => {
    try {
      const container = getContainer();
      if (!container) {
        return {
          body: JSON.stringify({ database: "unhealthy", status: "degraded", timestamp: Date.now() }),
          headers: { "content-type": "application/json" },
          statusCode: 503,
        };
      }
      const conn = getMongooseClient(container);
      if (conn.readyState === 1) {
        return {
          body: JSON.stringify({ database: "healthy", status: "ready", timestamp: Date.now() }),
          headers: { "content-type": "application/json" },
          statusCode: 200,
        };
      }
      return {
        body: JSON.stringify({ database: "disconnected", status: "degraded", timestamp: Date.now() }),
        headers: { "content-type": "application/json" },
        statusCode: 503,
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
import { databaseFeature } from "./database/connection.js";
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

      registerHealthRoutes(routes, () => application.container);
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
