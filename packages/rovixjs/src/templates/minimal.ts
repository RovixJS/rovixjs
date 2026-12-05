import { getPackageScope } from "./renderer.js";

import type { ProjectPlan } from "../types.js";
import type { TemplateFile } from "./types.js";

export function generateMinimalFiles(plan: ProjectPlan): TemplateFile[] {
  const pkgScope = getPackageScope(plan);

  const appTsContent = `import { createApp as createRovixApp, type CreateAppOptions } from "${pkgScope}/node";
import { greetingFeature } from "./features/greeting/greeting.feature.js";
import { healthFeature } from "./features/health/health.feature.js";

export function createApp(options: CreateAppOptions = {}) {
  return createRovixApp({
    features: [healthFeature, greetingFeature],
    rateLimit: {
      maxRequests: 100,
      windowMs: 60_000,
    },
    ...options,
  });
}

export default createApp;
`;

  const healthFeatureTsContent = `import { defineFeature } from "${pkgScope}/node";

export const healthFeature = defineFeature({
  name: "health",
  routes(routes) {
    // Liveness probe: checks event-loop responsiveness only. Must NOT check external services!
    routes.get("/health/live", (context) =>
      context.json({ status: "ok", timestamp: Date.now() }),
    );

    // Readiness probe: indicates whether application is ready to accept traffic.
    routes.get("/health/ready", (context) =>
      context.json({ status: "ready", timestamp: Date.now() }),
    );
  },
});
`;

  const healthTestTsContent = `import { describe, expect, it } from "vitest";
import { mountApplicationFeatures, type NodeHttpRequest } from "${pkgScope}/node";
import { createRouter } from "${pkgScope}/router";
import { healthFeature } from "./health.feature.js";

describe("Health Feature", () => {
  it("provides liveness and readiness probe routes", async () => {
    const router = createRouter<NodeHttpRequest>((routes) => {
      mountApplicationFeatures(routes, [healthFeature]);
    });

    const liveRes = await router.handle({
      body: "",
      headers: {},
      method: "GET",
      url: "/health/live",
    } as unknown as NodeHttpRequest);

    expect(liveRes.statusCode).toBe(200);
    const liveBody = JSON.parse(liveRes.body as string);
    expect(liveBody.status).toBe("ok");

    const readyRes = await router.handle({
      body: "",
      headers: {},
      method: "GET",
      url: "/health/ready",
    } as unknown as NodeHttpRequest);

    expect(readyRes.statusCode).toBe(200);
    const readyBody = JSON.parse(readyRes.body as string);
    expect(readyBody.status).toBe("ready");
  });
});
`;

  const greetingFeatureTsContent = `import { defineFeature } from "${pkgScope}/node";

export const greetingFeature = defineFeature({
  name: "greeting",
  routes(routes) {
    routes.get("/api/greeting", (context) =>
      context.json({
        message: "Hello from RovixJS!",
        timestamp: Date.now(),
      }),
    );

    routes.post("/api/greeting", (context) => {
      const rawBody =
        typeof context.body === "object" && context.body !== null
          ? context.body
          : { received: context.body ?? null };

      return context.json(
        {
          data: rawBody,
          message: "Greeting received!",
          timestamp: Date.now(),
        },
        201,
      );
    });
  },
});
`;

  const greetingTestTsContent = `import { describe, expect, it } from "vitest";
import { mountApplicationFeatures, type NodeHttpRequest } from "${pkgScope}/node";
import { createRouter } from "${pkgScope}/router";
import { greetingFeature } from "./greeting.feature.js";

describe("Greeting Feature", () => {
  it("responds with greeting message", async () => {
    const router = createRouter<NodeHttpRequest>((routes) => {
      mountApplicationFeatures(routes, [greetingFeature]);
    });

    const res = await router.handle({
      body: "",
      headers: {},
      method: "GET",
      url: "/api/greeting",
    } as unknown as NodeHttpRequest);

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body as string);
    expect(body.message).toBe("Hello from RovixJS!");
  });
});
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

  it("serves health probe and api greeting", async () => {
    const response = await new Promise<{ statusCode: number; body: string }>((resolve, reject) => {
      const req = httpRequest(
        {
          host: "127.0.0.1",
          method: "GET",
          path: "/api/greeting",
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
    expect(data.message).toBe("Hello from RovixJS!");
  });
});
`;

  const envExampleContent = `# Server Configuration
PORT=3000
HOST=127.0.0.1
CORS_ORIGIN=http://localhost:3000
NODE_ENV=development
`;

  const readmeContent = `# ${plan.projectName}

A lightweight, performance-first Node.js backend application built with **RovixJS**.

## Getting Started

### 1. Install Dependencies
\`\`\`bash
${plan.packageManager} install
\`\`\`

### 2. Configure Environment
\`\`\`bash
cp .env.example .env
\`\`\`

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

## Architecture & Project Structure

- \`src/server.ts\` — Entry point: starts the application and binds graceful shutdown signals.
- \`src/app.ts\` — Application factory: composes domain features with automatic security, error handling, and observability defaults.
- \`src/features/health/\` — Health check probes (\`/health/live\` for liveness, \`/health/ready\` for readiness).
- \`src/features/greeting/\` — Domain feature slice demonstrating routing and responses.
`;

  return [
    { path: "src/app.ts", content: appTsContent },
    { path: "src/features/health/health.feature.ts", content: healthFeatureTsContent },
    { path: "src/features/health/health.test.ts", content: healthTestTsContent },
    { path: "src/features/greeting/greeting.feature.ts", content: greetingFeatureTsContent },
    { path: "src/features/greeting/greeting.test.ts", content: greetingTestTsContent },
    { path: "tests/app.test.ts", content: appTestTsContent },
    { path: ".env.example", content: envExampleContent },
    { path: "README.md", content: readmeContent },
  ];
}
