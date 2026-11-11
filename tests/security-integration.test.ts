import { request as httpRequest } from "node:http";

import { createHttpErrorHandler, type HttpResponse } from "@rovixjs-internal/http";
import {
  createNodeHttpApplication,
  type NodeHttpApplication,
  type NodeHttpRequest,
} from "@rovixjs-internal/node";
import { createRouter } from "@rovixjs-internal/router";
import {
  cors,
  MemoryRateLimitStore,
  rateLimit,
  readJsonBody,
  securityHeaders,
} from "@rovixjs-internal/security";
import { createValidationMiddleware, getValidatedData } from "@rovixjs-internal/validation";
import { afterEach, describe, expect, it } from "vitest";

interface TestResponse {
  readonly body: string;
  readonly headers: Record<string, string | string[] | undefined>;
  readonly statusCode: number;
}

function sendRequest(
  port: number,
  options: {
    body?: string;
    headers?: Record<string, string>;
    method?: string;
    path?: string;
  } = {},
): Promise<TestResponse> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        headers: options.headers ?? {},
        host: "127.0.0.1",
        method: options.method ?? "GET",
        path: options.path ?? "/",
        port,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Uint8Array) => chunks.push(Buffer.from(chunk)));
        res.on("end", () => {
          resolve({
            body: Buffer.concat(chunks).toString("utf8"),
            headers: res.headers,
            statusCode: res.statusCode ?? 500,
          });
        });
      },
    );
    req.on("error", reject);
    if (options.body !== undefined) {
      req.write(options.body);
    }
    req.end();
  });
}

describe("Security, Validation & Error Handling End-to-End Integration", () => {
  let application: NodeHttpApplication<{ env: string }> | undefined;
  let rateStore: MemoryRateLimitStore | undefined;

  afterEach(async () => {
    if (rateStore !== undefined) {
      rateStore.dispose();
      rateStore = undefined;
    }
    if (application !== undefined) {
      await application.shutdown();
      application = undefined;
    }
  });

  it("serves requests with security headers, CORS, validation, and centralized problem details", async () => {
    rateStore = new MemoryRateLimitStore();

    const errorHandler = createHttpErrorHandler({
      environment: "production",
    });

    const router = createRouter<NodeHttpRequest>((routes) => {
      // Global middleware for the router
      routes.use(securityHeaders());
      routes.use(
        cors({
          credentials: true,
          origin: "https://trusted-client.com",
        }),
      );
      routes.use(
        rateLimit({
          maxRequests: 3,
          store: rateStore,
        }),
      );

      // Route with validation
      routes.post(
        "/api/users",
        {
          middleware: [
            createValidationMiddleware({
              body: (data) => {
                const record = data as { age?: unknown; email?: unknown };
                if (typeof record.email !== "string" || !record.email.includes("@")) {
                  throw new Error("A valid email is required");
                }
                const age = Number(record.age);
                if (!Number.isInteger(age) || age < 18) {
                  throw new Error("Must be at least 18 years old");
                }
                return { age, email: record.email };
              },
              getBody: (context) => readJsonBody((context as { request: NodeHttpRequest }).request),
            }),
          ],
        },
        (context): HttpResponse => {
          const validated = getValidatedData<{ body: { age: number; email: string } }>(context);
          return {
            body: JSON.stringify({ registered: true, user: validated.body }),
            headers: { "content-type": "application/json" },
            statusCode: 201,
          };
        },
      );

      // Route throwing an internal error to verify production redaction
      routes.get("/api/crash", () => {
        throw new Error("Internal secret database connection string exposed");
      });
    });

    application = createNodeHttpApplication({
      configuration: {
        input: { env: "production" },
        validate: (v) => v,
      },
      handler: router.handle,
      http: {
        handleRequestError: errorHandler,
        host: "127.0.0.1",
        port: 0,
      },
    });

    await application.initialize();
    expect(application.address).toBeDefined();
    const port = application.address !== undefined ? application.address.port : 0;

    // 1. Verify successful POST with valid input receives 201, security headers, and CORS
    const validRes = await sendRequest(port, {
      body: JSON.stringify({ age: 25, email: "developer@rovixjs.dev" }),
      headers: {
        "content-type": "application/json",
        origin: "https://trusted-client.com",
      },
      method: "POST",
      path: "/api/users",
    });

    expect(validRes.statusCode).toBe(201);
    expect(validRes.headers["x-content-type-options"]).toBe("nosniff");
    expect(validRes.headers["x-frame-options"]).toBe("DENY");
    expect(validRes.headers["access-control-allow-origin"]).toBe("https://trusted-client.com");
    expect(validRes.headers["access-control-allow-credentials"]).toBe("true");

    const validJson = JSON.parse(validRes.body) as Record<string, unknown>;
    expect(validJson["registered"]).toBe(true);
    expect(validJson["user"]).toEqual({ age: 25, email: "developer@rovixjs.dev" });

    // 2. Verify validation failure returns 400 Problem Details with structured issues
    const invalidRes = await sendRequest(port, {
      body: JSON.stringify({ age: 16, email: "invalid-email" }),
      headers: { "content-type": "application/json" },
      method: "POST",
      path: "/api/users",
    });

    expect(invalidRes.statusCode).toBe(400);
    expect(invalidRes.headers["content-type"]).toBe("application/problem+json; charset=utf-8");

    const invalidProblem = JSON.parse(invalidRes.body) as Record<string, unknown>;
    expect(invalidProblem["code"]).toBe("ROVIX_VALIDATION_ERROR");
    expect(invalidProblem["title"]).toBe("Bad Request");
    const issues = invalidProblem["invalidParams"] as readonly Record<string, unknown>[];
    expect(issues).toHaveLength(1);
    const firstIssue = issues[0];
    expect(firstIssue).toBeDefined();
    if (firstIssue !== undefined) {
      expect(firstIssue["path"]).toEqual(["body"]);
      expect(firstIssue["message"]).toBe("A valid email is required");
    }

    // 3. Verify internal crash in production sanitizes error details and does not leak database string
    const crashRes = await sendRequest(port, {
      method: "GET",
      path: "/api/crash",
    });

    expect(crashRes.statusCode).toBe(500);
    expect(crashRes.headers["content-type"]).toBe("application/problem+json; charset=utf-8");

    const crashProblem = JSON.parse(crashRes.body) as Record<string, unknown>;
    expect(crashProblem["title"]).toBe("Internal Server Error");
    expect(crashProblem["detail"]).toBe("An unexpected error occurred.");
    expect(crashProblem["stack"]).toBeUndefined();
    expect(String(crashProblem["detail"])).not.toContain("secret database connection");

    // 4. Verify rate limit breach returns 429
    // We already made 3 requests above with maxRequests: 3
    const limitedRes = await sendRequest(port, {
      method: "POST",
      path: "/api/users",
    });

    expect(limitedRes.statusCode).toBe(429);
    expect(limitedRes.headers["content-type"]).toBe("application/problem+json; charset=utf-8");
    expect(limitedRes.headers["retry-after"]).toBeDefined();

    const limitedProblem = JSON.parse(limitedRes.body) as Record<string, unknown>;
    expect(limitedProblem["code"]).toBe("ROVIX_RATE_LIMITED");
  });
});
