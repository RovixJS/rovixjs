import { get as httpGet } from "node:http";
import { Writable } from "node:stream";

import { createApplication, defineFeature, LifecycleStateError } from "@rovixjs-internal/core";
import { HttpError, type HttpRequest, type HttpResponse } from "@rovixjs-internal/http";
import { createNodeHttpApplication, type NodeHttpRequest } from "@rovixjs-internal/node";
import { createRouter } from "@rovixjs-internal/router";
import { describe, expect, it } from "vitest";

import {
  createErrorSerializer,
  createLogger,
  createLoggingFeature,
  DEFAULT_CENSOR,
  getRequestLogger,
  hasRequestLogger,
  LOGGER_TOKEN,
  REQUEST_LOGGER_TOKEN,
  requestLogger,
  type LogLevel,
  type Logger,
} from "../packages/logger-pino/src/index.js";

class MemoryStream extends Writable {
  readonly chunks: string[] = [];

  override _write(
    chunk: Buffer | string,
    _encoding: BufferEncoding,
    callback: (error?: Error | null) => void,
  ): void {
    this.chunks.push(chunk.toString());
    callback();
  }

  get lines(): readonly string[] {
    return this.chunks
      .join("")
      .split("\n")
      .filter((line) => line.trim().length > 0);
  }

  get entries(): readonly Record<string, unknown>[] {
    return this.lines
      .map((line) => {
        try {
          return JSON.parse(line) as Record<string, unknown>;
        } catch {
          return null;
        }
      })
      .filter((entry): entry is Record<string, unknown> => entry !== null);
  }

  clear(): void {
    this.chunks.length = 0;
  }
}

function createTestLogger(options: Parameters<typeof createLogger>[0] = {}): {
  logger: Logger;
  stream: MemoryStream;
} {
  const stream = new MemoryStream();
  const logger = createLogger({
    base: null,
    destination: stream,
    level: "trace",
    timestamp: false,
    ...options,
  });
  return { logger, stream };
}

async function* emptyAsyncBody(): AsyncIterable<Uint8Array> {
  // empty
}

function createFakeHttpRequest(overrides: Partial<HttpRequest> = {}): HttpRequest {
  return {
    body: emptyAsyncBody(),
    headers: {},
    method: "GET",
    signal: new AbortController().signal,
    url: "/",
    ...overrides,
  };
}

describe("Pino Logging Integration (@rovixjs-internal/logger-pino)", () => {
  describe("Logger creation and configuration", () => {
    it("creates a logger with default settings", () => {
      const { logger, stream } = createTestLogger();
      expect(logger).toBeDefined();
      expect(typeof logger.info).toBe("function");
      expect(typeof logger.error).toBe("function");
      expect(typeof logger.warn).toBe("function");
      expect(typeof logger.debug).toBe("function");
      expect(typeof logger.trace).toBe("function");
      expect(typeof logger.fatal).toBe("function");

      logger.info("system ready");
      expect(stream.entries.length).toBe(1);
      const entry = stream.entries[0];
      expect(entry).toBeDefined();
      expect(entry?.["msg"]).toBe("system ready");
      expect(entry?.["level"]).toBe(30);
    });

    it("respects log levels and suppresses logs below threshold", () => {
      const { logger, stream } = createTestLogger({ level: "warn" });

      logger.trace("trace message");
      logger.debug("debug message");
      logger.info("info message");
      expect(stream.entries.length).toBe(0);

      logger.warn("warning message");
      logger.error("error message");
      logger.fatal("fatal message");

      expect(stream.entries.length).toBe(3);
      expect(stream.entries[0]?.["msg"]).toBe("warning message");
      expect(stream.entries[0]?.["level"]).toBe(40);
      expect(stream.entries[1]?.["msg"]).toBe("error message");
      expect(stream.entries[1]?.["level"]).toBe(50);
      expect(stream.entries[2]?.["msg"]).toBe("fatal message");
      expect(stream.entries[2]?.["level"]).toBe(60);
    });

    it("allows dynamically changing the log level", () => {
      const { logger, stream } = createTestLogger({ level: "error" });
      logger.info("ignored");
      expect(stream.entries.length).toBe(0);

      logger.level = "info";
      expect(logger.level).toBe("info");

      logger.info("now visible");
      expect(stream.entries.length).toBe(1);
      expect(stream.entries[0]?.["msg"]).toBe("now visible");
    });

    it("throws a RangeError on invalid log level", () => {
      expect(() => createLogger({ level: "invalid-level" as unknown as LogLevel })).toThrow(
        RangeError,
      );
      const { logger } = createTestLogger();
      expect(() => {
        (logger as unknown as { level: string }).level = "unknown";
      }).toThrow(RangeError);
    });

    it("supports custom base bindings and logger name", () => {
      const { logger, stream } = createTestLogger({
        base: { environment: "test", service: "rovix-api" },
        name: "my-logger",
      });

      logger.info("ping");
      expect(stream.entries.length).toBe(1);
      const entry = stream.entries[0];
      expect(entry).toBeDefined();
      expect(entry?.["msg"]).toBe("ping");
      expect(entry?.["service"]).toBe("rovix-api");
      expect(entry?.["environment"]).toBe("test");
      expect(entry?.["name"]).toBe("my-logger");
    });

    it("supports wrapping an external Pino instance directly", () => {
      const { logger: original } = createTestLogger();
      const wrapped = createLogger({ pinoInstance: original.raw });

      expect(wrapped.raw).toBe(original.raw);
      expect(typeof wrapped.info).toBe("function");
    });
  });

  describe("Structured logging & CoreLogger integration", () => {
    it("logs structured object fields at root level", () => {
      const { logger, stream } = createTestLogger();

      logger.info({ amount: 99.5, orderId: "ord_123" }, "order processed");

      expect(stream.entries.length).toBe(1);
      const entry = stream.entries[0];
      expect(entry).toBeDefined();
      expect(entry?.["msg"]).toBe("order processed");
      expect(entry?.["orderId"]).toBe("ord_123");
      expect(entry?.["amount"]).toBe(99.5);
    });

    it("logs object without explicit message", () => {
      const { logger, stream } = createTestLogger();

      logger.info({ metric: "cpu_usage", value: 42 });

      expect(stream.entries.length).toBe(1);
      const entry = stream.entries[0];
      expect(entry).toBeDefined();
      expect(entry?.["metric"]).toBe("cpu_usage");
      expect(entry?.["value"]).toBe(42);
    });

    it("satisfies CoreLogger and accepts CoreLogEvents seamlessly", () => {
      const { logger, stream } = createTestLogger();
      const coreLogger = logger.asCoreLogger();

      coreLogger.info?.({
        event: "core.lifecycle.initialization.started",
        state: "initializing",
      });

      coreLogger.debug?.({
        event: "core.resource.registered",
        resource: "db:postgres",
      });

      coreLogger.warn?.({
        event: "core.lifecycle.rollback.cleanupFailed",
        resource: "cache:redis",
      });

      coreLogger.error?.({
        event: "core.lifecycle.initialization.failed",
        state: "failed",
      });

      expect(stream.entries.length).toBe(4);
      expect(stream.entries[0]?.["event"]).toBe("core.lifecycle.initialization.started");
      expect(stream.entries[0]?.["state"]).toBe("initializing");
      expect(stream.entries[0]?.["level"]).toBe(30);

      expect(stream.entries[1]?.["event"]).toBe("core.resource.registered");
      expect(stream.entries[1]?.["resource"]).toBe("db:postgres");
      expect(stream.entries[1]?.["level"]).toBe(20);

      expect(stream.entries[2]?.["event"]).toBe("core.lifecycle.rollback.cleanupFailed");
      expect(stream.entries[2]?.["level"]).toBe(40);

      expect(stream.entries[3]?.["event"]).toBe("core.lifecycle.initialization.failed");
      expect(stream.entries[3]?.["level"]).toBe(50);
    });
  });

  describe("Child loggers", () => {
    it("creates child loggers with inherited bindings", () => {
      const { logger, stream } = createTestLogger();
      const child = logger.child({ component: "billing", tenantId: "tenant_abc" });

      child.info({ invoiceId: "inv_999" }, "invoice generated");

      expect(stream.entries.length).toBe(1);
      const entry = stream.entries[0];
      expect(entry).toBeDefined();
      expect(entry?.["msg"]).toBe("invoice generated");
      expect(entry?.["tenantId"]).toBe("tenant_abc");
      expect(entry?.["component"]).toBe("billing");
      expect(entry?.["invoiceId"]).toBe("inv_999");
    });

    it("supports child logger log level overriding and validation", () => {
      const { logger, stream } = createTestLogger({ level: "info" });
      const child = logger.child({ scope: "diagnostics" }, { level: "trace" });

      logger.debug("hidden parent debug");
      child.debug("visible child debug");

      expect(stream.entries.length).toBe(1);
      expect(stream.entries[0]?.["msg"]).toBe("visible child debug");

      expect(() => logger.child({}, { level: "invalid" as unknown as LogLevel })).toThrow(
        RangeError,
      );
    });

    it("supports multi-level nested child loggers", () => {
      const { logger, stream } = createTestLogger();
      const child1 = logger.child({ layer: 1 });
      const child2 = child1.child({ layer: 2 });

      child2.info("deep log");
      expect(stream.entries.length).toBe(1);
      const entry = stream.entries[0];
      expect(entry).toBeDefined();
      expect(entry?.["layer"]).toBe(2);
      expect(entry?.["msg"]).toBe("deep log");
    });
  });

  describe("Error and exception serialization", () => {
    it("serializes standard JavaScript errors with stack traces preserved", () => {
      const { logger, stream } = createTestLogger();
      const err = new Error("Database query timeout");

      logger.error(err);

      expect(stream.entries.length).toBe(1);
      const entry = stream.entries[0];
      expect(entry).toBeDefined();
      expect(entry?.["msg"]).toBe("Database query timeout");
      const serialized = entry?.["err"] as Record<string, unknown>;
      expect(serialized["type"]).toBe("Error");
      expect(serialized["message"]).toBe("Database query timeout");
      expect(typeof serialized["stack"]).toBe("string");
      expect((serialized["stack"] as string).includes("Database query timeout")).toBe(true);
    });

    it("serializes custom RovixError and includes diagnostic metadata", () => {
      const { logger, stream } = createTestLogger();
      const error = new LifecycleStateError("initialize", "stopped");

      logger.error(error);

      expect(stream.entries.length).toBe(1);
      const entry = stream.entries[0];
      expect(entry).toBeDefined();
      const serialized = entry?.["err"] as Record<string, unknown>;
      expect(serialized["code"]).toBe("ROVIX_CORE_INVALID_LIFECYCLE_STATE");
      expect(serialized["category"]).toBe("lifecycle");
      expect(serialized["type"]).toBe("LifecycleStateError");
      expect(serialized["context"]).toEqual({
        operation: "initialize",
        state: "stopped",
      });
      expect(serialized["diagnostic"]).toBeDefined();
    });

    it("serializes HttpError with status code, title, and headers", () => {
      const { logger, stream } = createTestLogger();
      const httpError = new HttpError(429, "Rate limit exceeded", {
        code: "RATE_LIMITED",
        headers: { "retry-after": 60 },
        title: "Too Many Requests",
      });

      logger.error(httpError);

      expect(stream.entries.length).toBe(1);
      const entry = stream.entries[0];
      expect(entry).toBeDefined();
      const serialized = entry?.["err"] as Record<string, unknown>;
      expect(serialized["statusCode"]).toBe(429);
      expect(serialized["code"]).toBe("RATE_LIMITED");
      expect(serialized["title"]).toBe("Too Many Requests");
    });

    it("recursively serializes nested error causes", () => {
      const { logger, stream } = createTestLogger();
      const rootCause = new Error("Connection reset by peer");
      const intermediate = new Error("Failed to reach auth service", { cause: rootCause });
      const topError = new Error("Authentication request failed", { cause: intermediate });

      logger.error(topError);

      expect(stream.entries.length).toBe(1);
      const entry = stream.entries[0];
      expect(entry).toBeDefined();
      const serialized = entry?.["err"] as Record<string, unknown>;
      expect(serialized["message"]).toBe("Authentication request failed");
      const cause1 = serialized["cause"] as Record<string, unknown>;
      expect(cause1["message"]).toBe("Failed to reach auth service");
      const cause2 = cause1["cause"] as Record<string, unknown>;
      expect(cause2["message"]).toBe("Connection reset by peer");
    });
  });

  describe("Secret redaction and security", () => {
    it("redacts default sensitive fields in log payloads", () => {
      const { logger, stream } = createTestLogger();

      logger.info({
        apiKey: "api_secret_key_12345",
        password: "superSecretPassword!",
        token: "jwt.token.secret",
        user: {
          credential: "creds_password_99",
          secret: "hidden_token",
        },
      });

      expect(stream.entries.length).toBe(1);
      const entry = stream.entries[0];
      expect(entry).toBeDefined();
      expect(entry?.["password"]).toBe(DEFAULT_CENSOR);
      expect(entry?.["token"]).toBe(DEFAULT_CENSOR);
      expect(entry?.["apiKey"]).toBe(DEFAULT_CENSOR);
      const user = entry?.["user"] as Record<string, unknown>;
      expect(user["credential"]).toBe(DEFAULT_CENSOR);
      expect(user["secret"]).toBe(DEFAULT_CENSOR);
    });

    it("redacts credentials from database URLs and URIs in error messages and stacks", () => {
      const { logger, stream } = createTestLogger();
      const dbError = new Error(
        "Connection failed to postgres://admin:superSecretPassword@10.0.0.1:5432/production_db?ssl=true",
      );

      logger.error(dbError);

      expect(stream.entries.length).toBe(1);
      const entry = stream.entries[0];
      expect(entry).toBeDefined();
      expect(entry?.["msg"]).not.toContain("superSecretPassword");
      expect(entry?.["msg"]).toContain("postgres://admin:***@10.0.0.1:5432/production_db");

      const serialized = entry?.["err"] as Record<string, unknown>;
      expect(serialized["message"]).not.toContain("superSecretPassword");
      expect(serialized["message"]).toContain("postgres://admin:***@10.0.0.1:5432/production_db");
      expect(serialized["stack"]).not.toContain("superSecretPassword");
    });

    it("redacts authorization bearer tokens and cookies in error messages", () => {
      const { logger, stream } = createTestLogger();
      const authError = new Error(
        "Failed auth for Bearer secret_jwt_token_123456789 with cookie: session=abc",
      );

      logger.error(authError);

      expect(stream.entries.length).toBe(1);
      const entry = stream.entries[0];
      expect(entry).toBeDefined();
      expect(entry?.["msg"]).not.toContain("secret_jwt_token_123456789");
      expect(entry?.["msg"]).toContain("Bearer ***");
      expect(entry?.["msg"]).not.toContain("session=abc");
    });

    it("merges custom redaction paths without weakening default protections", () => {
      const { logger, stream } = createTestLogger({
        redact: ["customSecretField", "billing.cvv"],
      });

      logger.info({
        billing: { cvv: "123" },
        customSecretField: "classified",
        password: "myPassword123",
      });

      expect(stream.entries.length).toBe(1);
      const entry = stream.entries[0];
      expect(entry).toBeDefined();
      expect(entry?.["password"]).toBe(DEFAULT_CENSOR);
      expect(entry?.["customSecretField"]).toBe(DEFAULT_CENSOR);
      expect((entry?.["billing"] as Record<string, unknown>)["cvv"]).toBe(DEFAULT_CENSOR);
    });

    it("supports custom censor replacement", () => {
      const { logger, stream } = createTestLogger({
        redact: {
          censor: "[CLASSIFIED]",
          paths: ["mySecret"],
        },
      });

      logger.info({ mySecret: "val", password: "123" });

      expect(stream.entries.length).toBe(1);
      const entry = stream.entries[0];
      expect(entry).toBeDefined();
      expect(entry?.["mySecret"]).toBe("[CLASSIFIED]");
      expect(entry?.["password"]).toBe("[CLASSIFIED]");
    });

    it("supports remove: true to completely delete redacted keys", () => {
      const { logger, stream } = createTestLogger({
        redact: {
          paths: ["secretData"],
          remove: true,
        },
      });

      logger.info({ publicData: "visible", secretData: "hidden" });

      expect(stream.entries.length).toBe(1);
      const entry = stream.entries[0];
      expect(entry).toBeDefined();
      expect(entry?.["publicData"]).toBe("visible");
      expect(entry?.["secretData"]).toBeUndefined();
    });

    it("redacts query parameters containing secrets in requestSerializer", () => {
      const serializer = createErrorSerializer();
      expect(serializer).toBeDefined();
      const { logger, stream } = createTestLogger();

      logger.info({
        req: {
          method: "GET",
          url: "/auth/callback?code=super_secret_auth_code&token=secret_jwt_token&user=alice",
        },
      });

      expect(stream.entries.length).toBe(1);
      const entry = stream.entries[0];
      expect(entry).toBeDefined();
      const req = entry?.["req"] as Record<string, unknown>;
      expect(req["url"]).toContain("user=alice");
      expect(req["url"]).not.toContain("super_secret_auth_code");
      expect(req["url"]).not.toContain("secret_jwt_token");
    });
  });

  describe("Request logging middleware", () => {
    it("generates a request ID and propagates it to child logger and response headers", async () => {
      const { logger, stream } = createTestLogger();
      const middleware = requestLogger({ logger });

      let capturedReqId = "";
      const fakeRequest = createFakeHttpRequest({ url: "/api/items" });
      const fakeContext = { request: fakeRequest };

      const response = await middleware(fakeContext, async () => {
        await Promise.resolve();
        const reqLogger = getRequestLogger(fakeContext);
        expect(reqLogger).toBeDefined();
        expect(hasRequestLogger(fakeContext)).toBe(true);

        const child = reqLogger.raw as { bindings: () => { reqId?: string } };
        capturedReqId = child.bindings().reqId ?? "";
        return { statusCode: 200 };
      });

      expect(capturedReqId).toBeDefined();
      expect(capturedReqId.length).toBeGreaterThan(0);
      expect(response.headers?.["x-request-id"]).toBe(capturedReqId);

      expect(stream.entries.length).toBe(1);
      const entry = stream.entries[0];
      expect(entry).toBeDefined();
      expect(entry?.["msg"]).toBe("HTTP request completed");
      expect(entry?.["reqId"]).toBe(capturedReqId);
      expect((entry?.["req"] as Record<string, unknown>)["method"]).toBe("GET");
      expect((entry?.["req"] as Record<string, unknown>)["url"]).toBe("/api/items");
      expect((entry?.["res"] as Record<string, unknown>)["statusCode"]).toBe(200);
      expect(typeof entry?.["durationMs"]).toBe("number");
    });

    it("respects existing incoming x-request-id header", async () => {
      const { logger, stream } = createTestLogger();
      const middleware = requestLogger({ logger });

      const incomingId = "custom-client-id-999";
      const fakeRequest = createFakeHttpRequest({
        headers: { "x-request-id": incomingId },
        method: "POST",
        url: "/api/create",
      });
      const fakeContext = { request: fakeRequest };

      const response = await middleware(fakeContext, async () => {
        await Promise.resolve();
        return { statusCode: 201 };
      });

      expect(response.headers?.["x-request-id"]).toBe(incomingId);
      expect(stream.entries.length).toBe(1);
      expect(stream.entries[0]?.["reqId"]).toBe(incomingId);
    });

    it("logs failure and duration on unhandled handler errors without corrupting the error", async () => {
      const { logger, stream } = createTestLogger();
      const middleware = requestLogger({ logger });

      const fakeRequest = createFakeHttpRequest({ method: "DELETE", url: "/api/remove" });
      const fakeContext = { request: fakeRequest };
      const expectedError = new Error("Database timeout on delete");

      await expect(
        middleware(fakeContext, async () => {
          await Promise.resolve();
          throw expectedError;
        }),
      ).rejects.toThrow("Database timeout on delete");

      expect(stream.entries.length).toBe(1);
      const entry = stream.entries[0];
      expect(entry).toBeDefined();
      expect(entry?.["level"]).toBe(50);
      expect(entry?.["msg"]).toBe("HTTP request failed");
      expect(typeof entry?.["durationMs"]).toBe("number");
      expect((entry?.["req"] as Record<string, unknown>)["method"]).toBe("DELETE");
    });

    it("avoids duplicate request logging when middleware or handler is re-evaluated", async () => {
      const { logger, stream } = createTestLogger();
      const middleware = requestLogger({ logger });

      const fakeRequest = createFakeHttpRequest({ url: "/api/idempotent" });
      const fakeContext = { request: fakeRequest };

      await middleware(fakeContext, async () => {
        await Promise.resolve();
        return { statusCode: 200 };
      });
      expect(stream.entries.length).toBe(1);

      await middleware(fakeContext, async () => {
        await Promise.resolve();
        return { statusCode: 200 };
      });
      expect(stream.entries.length).toBe(1);
    });

    it("allows custom log level mapping and custom messages", async () => {
      const { logger, stream } = createTestLogger();
      const middleware = requestLogger({
        customLogLevel: (_ctx, _duration, error) => (error ? "fatal" : "warn"),
        customSuccessMessage: () => "Transaction committed",
        logger,
      });

      const fakeRequest = createFakeHttpRequest({ method: "PATCH", url: "/api/update" });
      const fakeContext = { request: fakeRequest };

      await middleware(fakeContext, async () => {
        await Promise.resolve();
        return { statusCode: 204 };
      });

      expect(stream.entries.length).toBe(1);
      expect(stream.entries[0]?.["level"]).toBe(40);
      expect(stream.entries[0]?.["msg"]).toBe("Transaction committed");
    });

    it("supports custom props callback", async () => {
      const { logger, stream } = createTestLogger();
      const middleware = requestLogger({
        customProps: () => ({ cluster: "us-east-1", routeTag: "v1_beta" }),
        logger,
      });

      const fakeRequest = createFakeHttpRequest({ url: "/metrics" });
      const fakeContext = { request: fakeRequest };

      await middleware(fakeContext, async () => {
        await Promise.resolve();
        return { statusCode: 200 };
      });

      expect(stream.entries.length).toBe(1);
      expect(stream.entries[0]?.["routeTag"]).toBe("v1_beta");
      expect(stream.entries[0]?.["cluster"]).toBe("us-east-1");
    });

    it("handles frozen non-extensible context objects seamlessly via WeakMap", async () => {
      const { logger } = createTestLogger();
      const middleware = requestLogger({ logger });

      const fakeRequest = createFakeHttpRequest({ url: "/frozen" });
      const frozenContext = Object.freeze({ request: fakeRequest });

      await middleware(frozenContext, async () => {
        expect(hasRequestLogger(frozenContext)).toBe(true);
        const reqLogger = getRequestLogger(frozenContext);
        expect(reqLogger).toBeDefined();
        await Promise.resolve();
        return { statusCode: 200 };
      });
    });

    it("throws a descriptive error when getRequestLogger is called on uninstrumented context", () => {
      const bareContext = { request: createFakeHttpRequest() };
      expect(hasRequestLogger(bareContext)).toBe(false);
      expect(() => getRequestLogger(bareContext)).toThrow(
        "No request-scoped logger found on the provided context.",
      );
    });

    it("suppresses request completion log when customLogLevel returns silent", async () => {
      const { logger, stream } = createTestLogger();
      const middleware = requestLogger({
        customLogLevel: () => "silent",
        logger,
      });

      const fakeRequest = createFakeHttpRequest({ url: "/healthz" });
      const fakeContext = { request: fakeRequest };

      await middleware(fakeContext, async () => {
        await Promise.resolve();
        return { statusCode: 200 };
      });
      expect(stream.entries.length).toBe(0);
    });

    it("falls back gracefully when pretty: true is passed without crashing", () => {
      const stream = new MemoryStream();
      const logger = createLogger({
        base: null,
        destination: stream,
        pretty: true,
      });
      expect(logger).toBeDefined();
      logger.info("testing pretty handling");
      expect(stream.lines.length).toBeGreaterThanOrEqual(1);
    });
  });

  describe("Application Lifecycle & Feature Integration", () => {
    it("integrates seamlessly into createApplication and registers CoreLogger", async () => {
      const { logger, stream } = createTestLogger();

      const app = createApplication({
        configuration: { input: {}, validate: (v) => v },
        logger,
      });

      await app.initialize();
      expect(app.state).toBe("ready");

      const events = stream.entries.map((e) => e["event"]);
      expect(events).toContain("core.lifecycle.initialization.started");
      expect(events).toContain("core.lifecycle.initialization.ready");

      await app.shutdown();
      expect(app.state).toBe("stopped");

      const shutdownEvents = stream.entries.map((e) => e["event"]);
      expect(shutdownEvents).toContain("core.lifecycle.shutdown.started");
      expect(shutdownEvents).toContain("core.lifecycle.shutdown.stopped");
    });

    it("supports createLoggingFeature to inject logger through DI container", async () => {
      const { logger } = createTestLogger();
      const loggingFeature = createLoggingFeature({ logger });

      let injectedLogger: Logger | undefined;

      const appFeature = defineFeature({
        dependencies: [loggingFeature],
        name: "test-consumer",
        initialize: (container) => {
          injectedLogger = container.get(LOGGER_TOKEN);
        },
      });

      const app = createApplication({
        configuration: { input: {}, validate: (v) => v },
        features: [loggingFeature, appFeature],
      });

      await app.initialize();
      expect(injectedLogger).toBe(logger);

      const requestScope = app.container?.createRequestScope();
      expect(requestScope).toBeDefined();
      const scopedLogger = requestScope?.get(REQUEST_LOGGER_TOKEN);
      expect(scopedLogger).toBeDefined();

      await app.shutdown();
    });

    it("flushes logger on application shutdown", async () => {
      const { logger } = createTestLogger();
      let flushCalled = false;
      const originalFlush = logger.flush.bind(logger);
      logger.flush = async () => {
        flushCalled = true;
        await originalFlush();
      };

      const loggingFeature = createLoggingFeature({ logger });

      const app = createApplication({
        configuration: { input: {}, validate: (v) => v },
        features: [loggingFeature],
      });

      await app.initialize();
      await app.shutdown();

      expect(flushCalled).toBe(true);
    });

    it("runs an end-to-end HTTP application with requestLogger and route handler", async () => {
      const { logger, stream } = createTestLogger();
      const loggingMiddleware = requestLogger<{ request: NodeHttpRequest }>({ logger });

      const router = createRouter<NodeHttpRequest>((routes) => {
        routes.use(loggingMiddleware);
        routes.get("/users/:id", (context) => {
          const reqLogger = getRequestLogger(context);
          reqLogger.info({ userId: context.params["id"] }, "Processing user profile");
          const response: HttpResponse = {
            body: JSON.stringify({ id: context.params["id"], name: "Alice" }),
            headers: { "content-type": "application/json" },
            statusCode: 200,
          };
          return response;
        });
      });

      const app = createNodeHttpApplication({
        configuration: { input: {}, validate: (v) => v },
        handler: router.handle,
        http: { host: "127.0.0.1", port: 0 },
        logger,
      });

      await app.initialize();
      const address = app.address;
      expect(address).toBeDefined();

      const responseBody = await new Promise<string>((resolve, reject) => {
        const req = httpGet(
          {
            host: "127.0.0.1",
            path: "/users/42",
            port: address?.port,
          },
          (res) => {
            let data = "";
            res.on("data", (chunk: Buffer | string) => {
              data += String(chunk);
            });
            res.on("end", () => {
              resolve(data);
            });
          },
        );
        req.on("error", reject);
      });

      expect(JSON.parse(responseBody)).toEqual({ id: "42", name: "Alice" });

      await app.shutdown();

      const userLog = stream.entries.find((e) => e["msg"] === "Processing user profile");
      expect(userLog).toBeDefined();
      expect(userLog?.["userId"]).toBe("42");
      expect(userLog?.["reqId"]).toBeDefined();

      const completionLog = stream.entries.find((e) => e["msg"] === "HTTP request completed");
      expect(completionLog).toBeDefined();
      expect((completionLog?.["res"] as Record<string, unknown>)["statusCode"]).toBe(200);
      expect((completionLog?.["req"] as Record<string, unknown>)["url"]).toBe("/users/42");
    });
  });
});
