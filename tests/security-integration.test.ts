import { request as httpRequest } from "node:http";

import {
  createApplication,
  createToken,
  defineFeature,
  defineProvider,
  type FeatureHandlerContext,
} from "@rovixjs-internal/core";
import {
  createHttpErrorHandler,
  UnauthorizedError,
  type HttpResponse,
} from "@rovixjs-internal/http";
import {
  createNodeHttpApplication,
  type NodeHttpApplication,
  type NodeHttpRequest,
} from "@rovixjs-internal/node";
import { createRouter, type RouteContext, type RouteMiddleware } from "@rovixjs-internal/router";
import {
  cors,
  csrf,
  MemoryRateLimitStore,
  rateLimit,
  readJsonBody,
  requestTimeout,
  securityHeaders,
  securityPreset,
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

describe("Phase 07.1 Security Integration & Production Readiness Audit", () => {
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

  // 1. Security headers + CORS + routing
  it("Scenario 1: applies security headers and CORS on preflight, route match, and 404 not found", async () => {
    const router = createRouter<NodeHttpRequest>((routes) => {
      routes.use(securityHeaders());
      routes.use(
        cors({
          credentials: true,
          origin: "https://trusted-client.com",
        }),
      );
      routes.get("/api/resource", () => ({
        body: JSON.stringify({ ok: true }),
        headers: { "content-type": "application/json" },
        statusCode: 200,
      }));
    });

    application = createNodeHttpApplication({
      configuration: { input: { env: "test" }, validate: (v) => v },
      handler: router.handle,
      http: { host: "127.0.0.1", port: 0 },
    });
    await application.initialize();
    const port = application.address?.port ?? 0;

    // Preflight OPTIONS
    const preflight = await sendRequest(port, {
      headers: {
        "access-control-request-method": "POST",
        origin: "https://trusted-client.com",
      },
      method: "OPTIONS",
      path: "/api/resource",
    });
    expect(preflight.statusCode).toBe(204);
    expect(preflight.headers["access-control-allow-origin"]).toBe("https://trusted-client.com");
    expect(preflight.headers["access-control-allow-credentials"]).toBe("true");
    expect(preflight.headers["x-content-type-options"]).toBe("nosniff");

    // Regular GET
    const regular = await sendRequest(port, {
      headers: { origin: "https://trusted-client.com" },
      method: "GET",
      path: "/api/resource",
    });
    expect(regular.statusCode).toBe(200);
    expect(regular.headers["access-control-allow-origin"]).toBe("https://trusted-client.com");
    expect(regular.headers["x-frame-options"]).toBe("DENY");

    // 404 Not Found retains security headers
    const notFound = await sendRequest(port, {
      headers: { origin: "https://trusted-client.com" },
      method: "GET",
      path: "/api/nonexistent",
    });
    expect(notFound.statusCode).toBe(404);
    expect(notFound.headers["x-content-type-options"]).toBe("nosniff");
  });

  // 2. Rate limiter + trusted proxy + client identity
  it("Scenario 2: rate limiter correctly identifies client IP through trusted CIDR proxy", async () => {
    rateStore = new MemoryRateLimitStore();
    const router = createRouter<NodeHttpRequest>((routes) => {
      routes.use(
        rateLimit({
          maxRequests: 2,
          store: rateStore,
          trustProxy: ["10.0.0.0/8", "127.0.0.1"],
        }),
      );
      routes.get("/api/limited", () => ({
        body: JSON.stringify({ message: "hello" }),
        headers: { "content-type": "application/json" },
        statusCode: 200,
      }));
    });

    const errorHandler = createHttpErrorHandler({ environment: "test" });
    application = createNodeHttpApplication({
      configuration: { input: { env: "test" }, validate: (v) => v },
      handler: router.handle,
      http: { handleRequestError: errorHandler, host: "127.0.0.1", port: 0 },
    });
    await application.initialize();
    const port = application.address?.port ?? 0;

    // Requests from client 198.51.100.5 via trusted proxy 10.0.0.1
    const res1 = await sendRequest(port, {
      headers: { "x-forwarded-for": "198.51.100.5, 10.0.0.1" },
      method: "GET",
      path: "/api/limited",
    });
    expect(res1.statusCode).toBe(200);
    expect(res1.headers["ratelimit-remaining"]).toBe("1");

    const res2 = await sendRequest(port, {
      headers: { "x-forwarded-for": "198.51.100.5, 10.0.0.1" },
      method: "GET",
      path: "/api/limited",
    });
    expect(res2.statusCode).toBe(200);
    expect(res2.headers["ratelimit-remaining"]).toBe("0");

    // 3rd request from 198.51.100.5 exceeds limit -> 429
    const res3 = await sendRequest(port, {
      headers: { "x-forwarded-for": "198.51.100.5, 10.0.0.1" },
      method: "GET",
      path: "/api/limited",
    });
    expect(res3.statusCode).toBe(429);
    expect(res3.headers["retry-after"]).toBeDefined();
    expect(Number(res3.headers["retry-after"])).toBeGreaterThanOrEqual(1);

    // Different client 198.51.100.6 via same proxy still has quota
    const resOther = await sendRequest(port, {
      headers: { "x-forwarded-for": "198.51.100.6, 10.0.0.1" },
      method: "GET",
      path: "/api/limited",
    });
    expect(resOther.statusCode).toBe(200);
  });

  // 3. CSRF + cookie configuration + unsafe HTTP methods
  it("Scenario 3: CSRF Double Submit Cookie protects unsafe methods and excludes safe methods", async () => {
    const router = createRouter<NodeHttpRequest>((routes) => {
      routes.use(csrf({ cookie: { sameSite: "lax", secure: true } }));
      routes.get("/csrf/token", () => ({
        body: JSON.stringify({ ok: true }),
        headers: { "content-type": "application/json" },
        statusCode: 200,
      }));
      routes.post("/csrf/action", () => ({
        body: JSON.stringify({ executed: true }),
        headers: { "content-type": "application/json" },
        statusCode: 200,
      }));
    });

    const errorHandler = createHttpErrorHandler({ environment: "test" });
    application = createNodeHttpApplication({
      configuration: { input: { env: "test" }, validate: (v) => v },
      handler: router.handle,
      http: { handleRequestError: errorHandler, host: "127.0.0.1", port: 0 },
    });
    await application.initialize();
    const port = application.address?.port ?? 0;

    // 1. Safe GET generates and returns csrf cookie
    const tokenRes = await sendRequest(port, { method: "GET", path: "/csrf/token" });
    expect(tokenRes.statusCode).toBe(200);
    const setCookieHeader = tokenRes.headers["set-cookie"];
    expect(setCookieHeader).toBeDefined();
    const cookieStr = Array.isArray(setCookieHeader)
      ? (setCookieHeader[0] ?? "")
      : (setCookieHeader ?? "");
    expect(cookieStr).toContain("rvx-csrf=");
    expect(cookieStr).toContain("SameSite=lax");
    expect(cookieStr).toContain("Secure");

    // Extract token
    const tokenMatch = /rvx-csrf=([^;]+)/.exec(cookieStr);
    expect(tokenMatch).not.toBeNull();
    const token = tokenMatch?.[1] ?? "";

    // 2. Unsafe POST without token is rejected with 403 (ROVIX_CSRF_MISSING)
    const missingRes = await sendRequest(port, {
      headers: { cookie: `rvx-csrf=${token}` },
      method: "POST",
      path: "/csrf/action",
    });
    expect(missingRes.statusCode).toBe(403);
    const missingBody = JSON.parse(missingRes.body) as Record<string, unknown>;
    expect(missingBody["code"]).toBe("ROVIX_CSRF_MISSING");

    // 3. Unsafe POST with mismatched token is rejected with 403 (ROVIX_CSRF_INVALID)
    const invalidRes = await sendRequest(port, {
      headers: {
        cookie: `rvx-csrf=${token}`,
        "x-csrf-token": "wrong-token-value-12345",
      },
      method: "POST",
      path: "/csrf/action",
    });
    expect(invalidRes.statusCode).toBe(403);
    const invalidBody = JSON.parse(invalidRes.body) as Record<string, unknown>;
    expect(invalidBody["code"]).toBe("ROVIX_CSRF_INVALID");

    // 4. Unsafe POST with matching token succeeds
    const successRes = await sendRequest(port, {
      headers: {
        cookie: `rvx-csrf=${token}`,
        "x-csrf-token": token,
      },
      method: "POST",
      path: "/csrf/action",
    });
    expect(successRes.statusCode).toBe(200);
  });

  // 4. Body limit + streamed request + JSON parser
  it("Scenario 4: enforces body limit, rejects payload exceeding limit with 413, and protects against prototype pollution", async () => {
    const router = createRouter<NodeHttpRequest>((routes) => {
      routes.post("/api/data", async (context) => {
        const parsed = await readJsonBody<{ readonly name?: string }>(context.request, {
          maxBytes: 80,
        });
        return {
          body: JSON.stringify({ received: parsed }),
          headers: { "content-type": "application/json" },
          statusCode: 200,
        };
      });
    });

    const errorHandler = createHttpErrorHandler({ environment: "test" });
    application = createNodeHttpApplication({
      configuration: { input: { env: "test" }, validate: (v) => v },
      handler: router.handle,
      http: { handleRequestError: errorHandler, host: "127.0.0.1", port: 0 },
    });
    await application.initialize();
    const port = application.address?.port ?? 0;

    // Valid small body (< 80 bytes)
    const validRes = await sendRequest(port, {
      body: JSON.stringify({ name: "Alice" }),
      headers: { "content-type": "application/json" },
      method: "POST",
      path: "/api/data",
    });
    expect(validRes.statusCode).toBe(200);

    // Payload exceeding limit (> 80 bytes) triggers 413
    const largeRes = await sendRequest(port, {
      body: JSON.stringify({ text: "a".repeat(120) }),
      headers: { "content-type": "application/json" },
      method: "POST",
      path: "/api/data",
    });
    expect(largeRes.statusCode).toBe(413);
    const largeBody = JSON.parse(largeRes.body) as Record<string, unknown>;
    expect(largeBody["code"]).toBe("ROVIX_BODY_TOO_LARGE");

    // Malformed JSON returns 400
    const malformedRes = await sendRequest(port, {
      body: "{ not json }",
      headers: { "content-type": "application/json" },
      method: "POST",
      path: "/api/data",
    });
    expect(malformedRes.statusCode).toBe(400);
    const malformedBody = JSON.parse(malformedRes.body) as Record<string, unknown>;
    expect(malformedBody["code"]).toBe("ROVIX_INVALID_JSON");

    // Prototype pollution payload is stripped
    const pollutionRes = await sendRequest(port, {
      body: JSON.stringify({ __proto__: { polluted: true }, name: "Bob" }),
      headers: { "content-type": "application/json" },
      method: "POST",
      path: "/api/data",
    });
    expect(pollutionRes.statusCode).toBe(200);
    const polData = JSON.parse(pollutionRes.body) as { received: Record<string, unknown> };
    expect(polData.received["name"]).toBe("Bob");
    expect((Object.prototype as Record<string, unknown>)["polluted"]).toBeUndefined();
  });

  // 5. Validation + functional handler + error response
  it("Scenario 5: validation middleware validates functional handler and returns structured 400 problem details", async () => {
    const router = createRouter<NodeHttpRequest>((routes) => {
      routes.post(
        "/api/items",
        {
          middleware: [
            createValidationMiddleware({
              body: (data) => {
                const rec = data as { count?: unknown; title?: unknown };
                if (typeof rec.title !== "string" || rec.title.length === 0) {
                  throw new Error("Title is required");
                }
                const count = Number(rec.count);
                if (!Number.isInteger(count) || count <= 0) {
                  throw new Error("Count must be positive integer");
                }
                return { count, title: rec.title };
              },
              getBody: (ctx) => readJsonBody((ctx as { request: NodeHttpRequest }).request),
            }),
          ],
        },
        (context) => {
          const validated = getValidatedData<{ body: { count: number; title: string } }>(context);
          return {
            body: JSON.stringify({ created: true, item: validated.body }),
            headers: { "content-type": "application/json" },
            statusCode: 201,
          };
        },
      );
    });

    const errorHandler = createHttpErrorHandler({ environment: "test" });
    application = createNodeHttpApplication({
      configuration: { input: { env: "test" }, validate: (v) => v },
      handler: router.handle,
      http: { handleRequestError: errorHandler, host: "127.0.0.1", port: 0 },
    });
    await application.initialize();
    const port = application.address?.port ?? 0;

    // Successful validation
    const successRes = await sendRequest(port, {
      body: JSON.stringify({ count: 5, title: "Widget" }),
      headers: { "content-type": "application/json" },
      method: "POST",
      path: "/api/items",
    });
    expect(successRes.statusCode).toBe(201);

    // Validation failure returns 400 with structured issue path
    const failRes = await sendRequest(port, {
      body: JSON.stringify({ count: -1, title: "" }),
      headers: { "content-type": "application/json" },
      method: "POST",
      path: "/api/items",
    });
    expect(failRes.statusCode).toBe(400);
    const failBody = JSON.parse(failRes.body) as Record<string, unknown>;
    expect(failBody["code"]).toBe("ROVIX_VALIDATION_ERROR");
    expect(failBody["invalidParams"]).toBeDefined();
  });

  // 6. Validation + class-based handler + error response
  it("Scenario 6: validation middleware works identically on class-based controller routes with DI", async () => {
    interface ItemService {
      save(title: string): { id: number; title: string };
    }
    const ItemServiceToken = createToken<ItemService>("item.service");

    class ItemsController {
      static readonly inject = [ItemServiceToken] as const;
      constructor(private readonly itemsService: ItemService) {}

      createItem(ctx: RouteContext<NodeHttpRequest>): HttpResponse {
        const validated = getValidatedData<{ body: { title: string } }>(ctx);
        const saved = this.itemsService.save(validated.body.title);
        return {
          body: JSON.stringify(saved),
          headers: { "content-type": "application/json" },
          statusCode: 201,
        };
      }
    }

    const feature = defineFeature({
      controllers: [ItemsController],
      name: "items-feature",
      providers: [
        ItemsController,
        defineProvider({
          provide: ItemServiceToken,
          useValue: { save: (title: string) => ({ id: 42, title }) },
        }),
      ],
      routes: {
        controller: ItemsController,
        routes: {
          "POST /api/class-items": {
            action: "createItem",
            middleware: [
              createValidationMiddleware({
                body: (data) => {
                  const rec = data as { title?: unknown };
                  if (typeof rec.title !== "string" || rec.title.length === 0) {
                    throw new Error("Title is required");
                  }
                  return { title: rec.title };
                },
                getBody: (ctx) => readJsonBody((ctx as { request: NodeHttpRequest }).request),
              }),
            ],
          },
        },
      },
    });

    const coreApp = createApplication({
      configuration: { input: {}, validate: (v) => v },
      features: [feature],
    });
    await coreApp.initialize();

    const router = createRouter<NodeHttpRequest>((routes) => {
      for (const route of coreApp.routes) {
        routes.post(route.path, { middleware: route.middleware as RouteMiddleware[] }, (ctx) =>
          route.handler(ctx),
        );
      }
    });

    const errorHandler = createHttpErrorHandler({ environment: "test" });
    application = createNodeHttpApplication({
      configuration: { input: { env: "test" }, validate: (v) => v },
      handler: router.handle,
      http: { handleRequestError: errorHandler, host: "127.0.0.1", port: 0 },
    });
    await application.initialize();
    const port = application.address?.port ?? 0;

    // Valid class-based call
    const okRes = await sendRequest(port, {
      body: JSON.stringify({ title: "Gadget" }),
      headers: { "content-type": "application/json" },
      method: "POST",
      path: "/api/class-items",
    });
    expect(okRes.statusCode).toBe(201);
    expect(JSON.parse(okRes.body)).toEqual({ id: 42, title: "Gadget" });

    // Invalid class-based call fails before controller action
    const failRes = await sendRequest(port, {
      body: JSON.stringify({ title: "" }),
      headers: { "content-type": "application/json" },
      method: "POST",
      path: "/api/class-items",
    });
    expect(failRes.statusCode).toBe(400);
  });

  // 7. Request timeout + aborted connection
  it("Scenario 7: request timeout returns 408 and handles aborted client connections cleanly", async () => {
    let serverAborted = false;

    const router = createRouter<NodeHttpRequest>((routes) => {
      routes.get(
        "/api/slow",
        { middleware: [requestTimeout(40)] },
        () =>
          new Promise((resolve) => {
            setTimeout(() => {
              resolve({ statusCode: 200 });
            }, 150);
          }),
      );
      routes.get("/api/listen-abort", async (ctx) => {
        return new Promise((resolve) => {
          ctx.request.signal.addEventListener("abort", () => {
            serverAborted = true;
            resolve({ statusCode: 200 });
          });
        });
      });
    });

    const errorHandler = createHttpErrorHandler({ environment: "test" });
    application = createNodeHttpApplication({
      configuration: { input: { env: "test" }, validate: (v) => v },
      handler: router.handle,
      http: { handleRequestError: errorHandler, host: "127.0.0.1", port: 0 },
    });
    await application.initialize();
    const port = application.address?.port ?? 0;

    // 1. Timeout triggers 408
    const timeoutRes = await sendRequest(port, { method: "GET", path: "/api/slow" });
    expect(timeoutRes.statusCode).toBe(408);
    const timeoutBody = JSON.parse(timeoutRes.body) as Record<string, unknown>;
    expect(timeoutBody["code"]).toBe("ROVIX_REQUEST_TIMEOUT");

    // 2. Client prematurely aborts
    await new Promise<void>((resolve) => {
      const clientReq = httpRequest({
        host: "127.0.0.1",
        method: "GET",
        path: "/api/listen-abort",
        port,
      });
      clientReq.on("error", () => {
        // Expected error on destroy
      });
      clientReq.end();
      setTimeout(() => {
        clientReq.destroy();
        setTimeout(() => {
          expect(serverAborted).toBe(true);
          resolve();
        }, 50);
      }, 30);
    });
  });

  // 8. Middleware failure + centralized error handler
  it("Scenario 8: middleware throwing propagates to centralized error handler and logs event", async () => {
    let loggedCorrelationId: string | undefined;

    const errorHandler = createHttpErrorHandler({
      environment: "test",
      logger: (event) => {
        loggedCorrelationId = event.correlationId;
      },
    });

    const router = createRouter<NodeHttpRequest>((routes) => {
      routes.use(() => {
        throw new Error("Database connection pool exhausted");
      });
      routes.get("/api/test", () => ({ statusCode: 200 }));
    });

    application = createNodeHttpApplication({
      configuration: { input: { env: "test" }, validate: (v) => v },
      handler: router.handle,
      http: { handleRequestError: errorHandler, host: "127.0.0.1", port: 0 },
    });
    await application.initialize();
    const port = application.address?.port ?? 0;

    const res = await sendRequest(port, { method: "GET", path: "/api/test" });
    expect(res.statusCode).toBe(500);
    const body = JSON.parse(res.body) as Record<string, unknown>;
    expect(body["code"]).toBe("ROVIX_HTTP_INTERNAL_SERVER_ERROR");
    expect(loggedCorrelationId).toBeDefined();
    expect(body["correlationId"]).toBe(loggedCorrelationId);
  });

  // 9. Production error redaction + request ID
  it("Scenario 9: redacts internal secrets in production and propagates client request ID", async () => {
    const errorHandler = createHttpErrorHandler({
      correlationIdHeader: "x-request-id",
      environment: "production",
    });

    const router = createRouter<NodeHttpRequest>((routes) => {
      routes.get("/api/secret", () => {
        throw new Error("CRITICAL_SECRET_KEY=super-secret-12345");
      });
    });

    application = createNodeHttpApplication({
      configuration: { input: { env: "production" }, validate: (v) => v },
      handler: router.handle,
      http: { handleRequestError: errorHandler, host: "127.0.0.1", port: 0 },
    });
    await application.initialize();
    const port = application.address?.port ?? 0;

    const res = await sendRequest(port, {
      headers: { "x-request-id": "client-trace-777" },
      method: "GET",
      path: "/api/secret",
    });

    expect(res.statusCode).toBe(500);
    expect(res.headers["x-request-id"]).toBe("client-trace-777");

    const body = JSON.parse(res.body) as Record<string, unknown>;
    expect(body["detail"]).toBe("An unexpected error occurred.");
    expect(body["stack"]).toBeUndefined();
    expect(res.body).not.toContain("CRITICAL_SECRET_KEY");
    expect(res.body).not.toContain("super-secret-12345");
  });

  // 10. Multiple concurrent requests with independent contexts
  it("Scenario 10: serves concurrent requests without context leakage or parameter crosstalk", async () => {
    const router = createRouter<NodeHttpRequest>((routes) => {
      routes.get(
        "/api/echo/:id",
        {
          middleware: [
            createValidationMiddleware({
              params: (params) => {
                const rec = params as { id?: unknown };
                return { id: String(rec.id) };
              },
            }),
          ],
        },
        (context) => {
          const validated = getValidatedData<{ params: { id: string } }>(context);
          return {
            body: JSON.stringify({ id: validated.params.id, pathname: context.pathname }),
            headers: { "content-type": "application/json" },
            statusCode: 200,
          };
        },
      );
    });

    application = createNodeHttpApplication({
      configuration: { input: { env: "test" }, validate: (v) => v },
      handler: router.handle,
      http: { host: "127.0.0.1", port: 0 },
    });
    await application.initialize();
    const port = application.address?.port ?? 0;

    const ids = Array.from({ length: 20 }, (_, i) => `item-${String(i + 1)}`);
    const results = await Promise.all(
      ids.map((id) => sendRequest(port, { method: "GET", path: `/api/echo/${id}` })),
    );

    for (let i = 0; i < ids.length; i += 1) {
      const res = results[i];
      expect(res).toBeDefined();
      if (res !== undefined) {
        expect(res.statusCode).toBe(200);
        const parsed = JSON.parse(res.body) as { id: string; pathname: string };
        expect(parsed.id).toBe(ids[i]);
        expect(parsed.pathname).toBe(`/api/echo/${ids[i] ?? ""}`);
      }
    }
  });

  // 11. Functional and class-based routes with equivalent behavior
  it("Scenario 11: demonstrates identical observable behavior between functional and class-based endpoints", async () => {
    interface GreeterService {
      greet(name: string): string;
    }
    const GreeterToken = createToken<GreeterService>("greeter.service");

    // Shared Greeter Provider Feature
    const greeterFeature = defineFeature({
      exports: [GreeterToken],
      name: "greeter-feature",
      providers: [
        defineProvider({
          provide: GreeterToken,
          useValue: { greet: (name: string) => `Hello, ${name}!` },
        }),
      ],
    });

    // Functional Feature
    interface FuncContext {
      readonly greeter: GreeterService;
    }
    const funcFeature = defineFeature<FuncContext>({
      context: (c) => ({ greeter: c.get(GreeterToken) }),
      dependencies: [greeterFeature],
      name: "func-feature",
      routes: {
        routes: {
          "POST /api/functional-greet": async (
            ctx: FeatureHandlerContext<FuncContext, RouteContext<NodeHttpRequest>>,
          ) => {
            const body = await readJsonBody<{ name: string }>(ctx.request);
            return {
              body: JSON.stringify({ message: ctx.context.greeter.greet(body.name) }),
              headers: { "content-type": "application/json" },
              statusCode: 200,
            };
          },
        },
      },
    });

    // Class Feature
    class GreetController {
      static readonly inject = [GreeterToken] as const;
      constructor(private readonly greeter: GreeterService) {}

      async greetUser(ctx: RouteContext<NodeHttpRequest>): Promise<HttpResponse> {
        const body = await readJsonBody<{ name: string }>(ctx.request);
        return {
          body: JSON.stringify({ message: this.greeter.greet(body.name) }),
          headers: { "content-type": "application/json" },
          statusCode: 200,
        };
      }
    }
    const classFeature = defineFeature({
      controllers: [GreetController],
      dependencies: [greeterFeature],
      name: "class-feature",
      providers: [GreetController],
      routes: {
        controller: GreetController,
        routes: {
          "POST /api/class-greet": "greetUser",
        },
      },
    });

    const coreApp = createApplication({
      configuration: { input: {}, validate: (v) => v },
      features: [greeterFeature, funcFeature, classFeature],
    });
    await coreApp.initialize();

    const router = createRouter<NodeHttpRequest>((routes) => {
      for (const r of coreApp.routes) {
        routes.post(r.path, (ctx) => r.handler(ctx));
      }
    });

    application = createNodeHttpApplication({
      configuration: { input: { env: "test" }, validate: (v) => v },
      handler: router.handle,
      http: { host: "127.0.0.1", port: 0 },
    });
    await application.initialize();
    const port = application.address?.port ?? 0;

    const payload = JSON.stringify({ name: "Rovix" });
    const funcRes = await sendRequest(port, {
      body: payload,
      headers: { "content-type": "application/json" },
      method: "POST",
      path: "/api/functional-greet",
    });
    const classRes = await sendRequest(port, {
      body: payload,
      headers: { "content-type": "application/json" },
      method: "POST",
      path: "/api/class-greet",
    });

    expect(funcRes.statusCode).toBe(200);
    expect(classRes.statusCode).toBe(200);
    expect(JSON.parse(funcRes.body)).toEqual(JSON.parse(classRes.body));
    expect(JSON.parse(funcRes.body)).toEqual({ message: "Hello, Rovix!" });
  });

  // 12. Security middleware combined with route-level middleware
  it("Scenario 12: combines securityPreset, group auth, and route-level validation in correct order", async () => {
    rateStore = new MemoryRateLimitStore();

    const authMiddleware: RouteMiddleware<NodeHttpRequest> = (ctx, next) => {
      const auth = ctx.request.headers["authorization"];
      if (auth !== "Bearer secret-token") {
        throw new UnauthorizedError("Invalid or missing authorization header.", {
          code: "ROVIX_AUTH_REQUIRED",
        });
      }
      return next();
    };

    const router = createRouter<NodeHttpRequest>((routes) => {
      // Global security preset
      routes.use(
        securityPreset({
          cors: { origin: "https://app.rovixjs.dev" },
          rateLimit: { store: rateStore },
        }),
      );

      // Authenticated Group
      routes.group("/admin", { middleware: [authMiddleware] }, (admin) => {
        admin.post(
          "/action",
          {
            middleware: [
              createValidationMiddleware({
                body: (data) => {
                  const rec = data as { command?: unknown };
                  if (typeof rec.command !== "string") {
                    throw new Error("Command is required");
                  }
                  return { command: rec.command };
                },
                getBody: (ctx) => readJsonBody((ctx as { request: NodeHttpRequest }).request),
              }),
            ],
          },
          (ctx) => {
            const validated = getValidatedData<{ body: { command: string } }>(ctx);
            return {
              body: JSON.stringify({ executed: validated.body.command }),
              headers: { "content-type": "application/json" },
              statusCode: 200,
            };
          },
        );
      });
    });

    const errorHandler = createHttpErrorHandler({ environment: "test" });
    application = createNodeHttpApplication({
      configuration: { input: { env: "test" }, validate: (v) => v },
      handler: router.handle,
      http: { handleRequestError: errorHandler, host: "127.0.0.1", port: 0 },
    });
    await application.initialize();
    const port = application.address?.port ?? 0;

    // 1. Missing auth: returns 401 Unauthorized, BUT security headers are still present!
    const unauthRes = await sendRequest(port, {
      body: JSON.stringify({ command: "reboot" }),
      headers: {
        "content-type": "application/json",
        origin: "https://app.rovixjs.dev",
      },
      method: "POST",
      path: "/admin/action",
    });
    expect(unauthRes.statusCode).toBe(401);
    expect(unauthRes.headers["x-content-type-options"]).toBe("nosniff");
    expect(unauthRes.headers["access-control-allow-origin"]).toBe("https://app.rovixjs.dev");
    const unauthBody = JSON.parse(unauthRes.body) as Record<string, unknown>;
    expect(unauthBody["code"]).toBe("ROVIX_AUTH_REQUIRED");

    // 2. Valid auth but invalid validation: returns 400 Bad Request with security headers
    const invalidRes = await sendRequest(port, {
      body: JSON.stringify({}),
      headers: {
        authorization: "Bearer secret-token",
        "content-type": "application/json",
        origin: "https://app.rovixjs.dev",
      },
      method: "POST",
      path: "/admin/action",
    });
    expect(invalidRes.statusCode).toBe(400);
    expect(invalidRes.headers["x-content-type-options"]).toBe("nosniff");

    // 3. Valid auth and valid validation: returns 200 with security headers
    const okRes = await sendRequest(port, {
      body: JSON.stringify({ command: "backup" }),
      headers: {
        authorization: "Bearer secret-token",
        "content-type": "application/json",
        origin: "https://app.rovixjs.dev",
      },
      method: "POST",
      path: "/admin/action",
    });
    expect(okRes.statusCode).toBe(200);
    expect(okRes.headers["x-content-type-options"]).toBe("nosniff");
    expect(JSON.parse(okRes.body)).toEqual({ executed: "backup" });
  });
});
