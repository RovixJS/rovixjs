import type { ProjectPlan } from "../types.js";
import type { TemplateFile } from "./types.js";

export function generateMongooseFiles(plan: ProjectPlan): TemplateFile[] {
  const defaultDbUrl = "mongodb://127.0.0.1:27017/my_app";

  const userModelTsContent = `import type { MongooseModelDefinition } from "@rovixjs-internal/db-mongoose";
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

  const connectionTsContent = `import { createMongooseFeature } from "@rovixjs-internal/db-mongoose";
import { userModelDefinition } from "./models/user.model.js";

export const databaseFeature = createMongooseFeature({
  models: [userModelDefinition],
  name: "default",
  uri: process.env.MONGODB_URI ?? "${defaultDbUrl}",
});
`;

  const userServiceTsContent = `import { getMongooseModelToken, getMongooseToken } from "@rovixjs-internal/db-mongoose";
import type { Connection, Model } from "mongoose";
import type { UserDocument } from "../../database/models/user.model.js";

export class UserService {
  static readonly inject = [
    getMongooseToken(),
    getMongooseModelToken("User"),
  ] as const;

  constructor(
    private readonly connection: Connection,
    private readonly userModel: Model<UserDocument>,
  ) {}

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
import { getMongooseClient } from "@rovixjs-internal/db-mongoose";
import type { Container } from "@rovixjs-internal/core";

export const healthFeature = defineFeature({
  name: "health",
});

export function registerHealthRoutes(routes: RouterBuilder<NodeHttpRequest>, container: Container): void {
  // Liveness probe: checks event loop responsiveness only. Must NOT check external services!
  routes.get("/health/live", () => ({
    body: JSON.stringify({ status: "ok", timestamp: Date.now() }),
    headers: { "content-type": "application/json" },
    statusCode: 200,
  }));

  // Readiness probe: verifies MongoDB connection status before accepting traffic.
  routes.get("/health/ready", async () => {
    try {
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

  const appTsContent = `import { createNodeHttpApplication, type NodeHttpRequest } from "@rovixjs-internal/node";
import { createRouter } from "@rovixjs-internal/router";
import { securityPreset } from "@rovixjs-internal/security";
import { createHttpErrorHandler } from "@rovixjs-internal/http";
import { databaseFeature } from "./database/connection.js";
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

    registerHealthRoutes(routes, application.container);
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
${plan.packageManager} run dev
\`\`\`

The server will start listening at \`http://127.0.0.1:3000\`.

## Available Scripts

- \`${plan.packageManager} run dev\` — Start development server with live reload.
- \`${plan.packageManager} run build\` — Compile TypeScript source code to \`dist/\`.
- \`${plan.packageManager} run start\` — Run compiled production build.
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
    { path: ".env.example", content: envExampleContent },
    { path: "README.md", content: readmeContent },
  ];
}
