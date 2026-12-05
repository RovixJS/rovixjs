import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Writable } from "node:stream";

import { inspectSourceContent, runInspect } from "@rovixjs/cli";
import {
  RovixError,
  createApplication,
  createToken,
  defineProvider,
  formatDateOnlyInTimeZone,
  getTimeZoneDayRange,
  isIsoDateString,
  parseDateOnly,
  todayDateOnlyInTimeZone,
  toUtcTimestamp,
} from "@rovixjs/core";
import {
  HttpError,
  createHttpErrorHandler,
  createPaginationMeta,
  normalizePagination,
  paginate,
  parsePaginationQuery,
  type HttpRequest,
  type StandardSchemaV1,
} from "@rovixjs/http";
import { createLogger, type LogEntry } from "@rovixjs/logger-pino";
import { createApp, defineController, defineFeature, type RouteContext } from "@rovixjs/node";
import {
  InMemorySpanExporter,
  SimpleSpanProcessor,
  SpanKind,
  SpanStatusCode,
  Tracer,
  createObservabilityManager,
  observability,
  redactSecretsInString,
} from "@rovixjs/observability";
import {
  MemoryRateLimitStore,
  RedisRateLimitStore,
  rateLimit,
  type RedisClientLike,
} from "@rovixjs/security";
import { createTestApplication, overrideValue } from "@rovixjs/testing";
import { describe, expect, it, vi } from "vitest";

/** Minimal Zod-compatible Standard Schema v1 helper for zero-dependency test suites. */
function makeStandardSchema<TOut>(
  parse: (
    input: unknown,
  ) => { ok: true; value: TOut } | { ok: false; message: string; path?: string[] },
): StandardSchemaV1<unknown, TOut> {
  return {
    "~standard": {
      validate(value: unknown) {
        const res = parse(value);
        if (res.ok) return { value: res.value };
        return {
          issues: [{ message: res.message, ...(res.path ? { path: res.path } : {}) }],
        };
      },
      vendor: "zod-compatible-test",
      version: 1,
    },
  };
}

function createMockRequest(overrides: Partial<HttpRequest> = {}): HttpRequest {
  const controller = new AbortController();
  return {
    headers: {},
    method: "GET",
    signal: controller.signal,
    url: "/",
    ...overrides,
  };
}

describe("RovixJS DX Evolution — Comprehensive Regression Suite", () => {
  describe("Phase A — DI Constructor & Provider Type Safety", () => {
    it("resolves ordinary TypeScript class constructors with injected dependencies without casts", async () => {
      class TodoRepository {
        list() {
          return [{ id: "1", title: "Write tests" }];
        }
      }

      class TodoService {
        static readonly inject = [TodoRepository] as const;
        constructor(private readonly repository: TodoRepository) {}

        getAll() {
          return this.repository.list();
        }
      }

      const LABEL_TOKEN = createToken<string>("Label");
      const SUMMARY_TOKEN = createToken<string>("Summary");

      const feature = defineFeature({
        name: "todos",
        providers: [
          TodoRepository,
          TodoService,
          defineProvider({ provide: LABEL_TOKEN, useValue: "Work" }),
          defineProvider({
            factory: (service, label) => `${label}:${String(service.getAll().length)}`,
            inject: [TodoService, LABEL_TOKEN],
            provide: SUMMARY_TOKEN,
          }),
        ],
      });

      const app = createApplication({
        configuration: { input: {}, validate: (v) => v },
        features: [feature],
      });
      await app.initialize();
      try {
        expect(app.container?.get(TodoService).getAll()).toHaveLength(1);
        expect(app.container?.get(SUMMARY_TOKEN)).toBe("Work:1");
      } finally {
        await app.shutdown();
      }
    });

    it("supports @rovixjs/testing overrides for classes and factories cleanly", async () => {
      class ClockService {
        now() {
          return 1000;
        }
      }

      const FEATURE_TOKEN = createToken<number>("NowPlusOne");
      const feature = defineFeature({
        name: "clock",
        providers: [
          ClockService,
          defineProvider({
            factory: (clock) => clock.now() + 1,
            inject: [ClockService],
            provide: FEATURE_TOKEN,
          }),
        ],
      });

      const app = createTestApplication({
        features: [feature],
        overrides: [overrideValue(ClockService, { now: () => 5000 })],
      });
      await app.initialize();

      try {
        expect(app.resolve(FEATURE_TOKEN)).toBe(5001);
      } finally {
        await app.shutdown();
      }
    });

    it("enforces compile-time negative errors for invalid factory return and provider types", () => {
      const NUM_TOKEN = createToken<number>("Num");
      const STR_TOKEN = createToken<string>("Str");

      defineProvider({
        // @ts-expect-error Factory returning number cannot satisfy Token<string>
        factory: (num: number) => num * 2,
        inject: [NUM_TOKEN],
        provide: STR_TOKEN,
      });

      class ConcreteImpl {
        ping() {
          return "pong";
        }
      }
      const OTHER_TOKEN = createToken<{ bar: number }>("Other");
      defineProvider({
        provide: OTHER_TOKEN,
        // @ts-expect-error ConcreteImpl does not satisfy { bar: number }
        useClass: ConcreteImpl,
      });

      expect(RovixError).toBeDefined();
    });
  });

  describe("Phase B — Type-Safe Controllers & Routes", () => {
    it("enforces compile-time action keys on defineController and defineFeature", () => {
      class StatsController {
        getStats(ctx: RouteContext) {
          return ctx.json({ count: 3 });
        }
      }

      const validCtrl = defineController({
        controller: StatsController,
        prefix: "/api",
        routes: {
          "GET /stats": "getStats",
        },
      });
      expect(validCtrl.prefix).toBe("/api");

      defineController({
        controller: StatsController,
        prefix: "/api",
        routes: {
          // @ts-expect-error nonexistentAction is not a method on StatsController
          "GET /bad": "nonexistentAction",
        },
      });

      defineFeature({
        name: "stats",
        routes: {
          controller: StatsController,
          prefix: "/api",
          routes: {
            // @ts-expect-error typoAction must fail compile-time check
            "GET /typo": "typoAction",
          },
        },
      });
    });

    it("dispatches defineController routes with middleware & guards end-to-end", async () => {
      const order: string[] = [];

      class ProfileController {
        static readonly inject = [] as const;
        show(ctx: RouteContext) {
          order.push("handler");
          return ctx.json({ id: ctx.params["id"] ?? "none" });
        }
      }

      const profileCtrl = defineController({
        controller: ProfileController,
        middleware: [
          async (_ctx, next) => {
            order.push("ctrl-mw");
            return next();
          },
        ],
        prefix: "/profiles",
        routes: {
          "GET /:id": {
            action: "show",
            middleware: [
              async (ctx, next) => {
                order.push("route-mw");
                if (ctx.params["id"] === "blocked") {
                  return ctx.json({ error: "Forbidden" }, 403);
                }
                return next();
              },
            ],
          },
        },
      });

      const app = createTestApplication({ controllers: [profileCtrl] });
      await app.initialize();
      try {
        const ok = await app.client.get("/profiles/42");
        expect(ok.statusCode).toBe(200);
        expect(ok.json()).toEqual({ id: "42" });
        expect(order).toEqual(["ctrl-mw", "route-mw", "handler"]);

        const denied = await app.client.get("/profiles/blocked");
        expect(denied.statusCode).toBe(403);
      } finally {
        await app.shutdown();
      }
    });
  });

  describe("Phase C — End-to-End Schema & Route Param Inference", () => {
    it("infers route params, validated body/query/headers, and JSON responses cleanly", async () => {
      const bodySchema = makeStandardSchema<{ title: string; priority?: number }>((v) => {
        if (typeof v === "object" && v !== null && "title" in v && typeof v.title === "string") {
          const priority = "priority" in v && typeof v.priority === "number" ? v.priority : 1;
          return { ok: true, value: { priority, title: v.title } };
        }
        return { message: "title is required", ok: false, path: ["title"] };
      });

      const querySchema = makeStandardSchema<{ dryRun: boolean }>((v) => {
        const dryRun = typeof v === "object" && v !== null && "dryRun" in v && v.dryRun === "true";
        return { ok: true, value: { dryRun } };
      });

      const testApp = createTestApplication({ bodyParser: true });
      testApp.post(
        "/projects/:projectId/tasks",
        {
          schema: {
            body: bodySchema,
            query: querySchema,
          },
        },
        (ctx) => {
          const projectId: string = ctx.params.projectId;
          const title: string = ctx.validated.body.title;
          const dryRun: boolean = ctx.validated.query.dryRun;

          // Verify compile-time rejections for unvalidated fields & nonexistent params
          const _checkCompileErrors = (): unknown => {
            if (Date.now() < 0) {
              // @ts-expect-error nonExistentParam does not exist on /projects/:projectId/tasks
              return ctx.params.nonExistentParam;
            }
            // @ts-expect-error missingField does not exist on body schema output
            return ctx.validated.body.missingField;
          };
          expect(_checkCompileErrors).toBeTypeOf("function");

          return ctx.json({ dryRun, projectId, title }, 201);
        },
      );

      await testApp.initialize();
      try {
        const badRes = await testApp.client.post("/projects/p1/tasks", {
          json: { wrongField: true },
        });
        expect(badRes.statusCode).toBe(400);

        const goodRes = await testApp.client.post("/projects/p1/tasks?dryRun=true", {
          json: { priority: 2, title: "Ship v0.2" },
        });
        expect(goodRes.statusCode).toBe(201);
        expect(goodRes.json()).toEqual({
          dryRun: true,
          projectId: "p1",
          title: "Ship v0.2",
        });
      } finally {
        await testApp.shutdown();
      }
    });
  });

  describe("Minimal + Flexible DX — createApp()", () => {
    it("boots minimal createApp({ features }) with automatic security headers, DI, and graceful shutdown", async () => {
      class GreetingRepo {
        greeting() {
          return "Welcome to RovixJS";
        }
      }

      const greetingFeature = defineFeature({
        name: "greeting",
        providers: [GreetingRepo],
        routes(routes, container) {
          const repo = container.get(GreetingRepo);
          routes.get("/hello/:name", (ctx) =>
            ctx.json({ greeting: `${repo.greeting()}, ${ctx.params.name}` }),
          );
          routes.get("/fail", () => {
            throw new Error("boom with postgres://admin:topsecret@localhost/app");
          });
        },
      });

      const app = createApp({
        environment: "production",
        features: [greetingFeature],
        observability: false,
        port: 0,
      });

      await app.initialize();
      try {
        const port = app.address?.port;
        expect(port).toBeGreaterThan(0);

        const okRes = await fetch(`http://127.0.0.1:${String(port)}/hello/Ada`);
        expect(okRes.status).toBe(200);
        expect(okRes.headers.get("x-content-type-options")).toBe("nosniff");
        expect(await okRes.json()).toEqual({ greeting: "Welcome to RovixJS, Ada" });

        const errRes = await fetch(`http://127.0.0.1:${String(port)}/fail`);
        expect(errRes.status).toBe(500);
        const problemText = await errRes.text();
        expect(problemText).not.toContain("topsecret");
        expect(problemText).toContain("Internal Server Error");
      } finally {
        await app.shutdown();
      }
    });
  });

  describe("Phase D — rovix inspect AST-Token Scanner Reliability", () => {
    it("discovers arbitrary receiver names, .on(), default exports, groups, middleware, params, and cross-file helpers", async () => {
      const single = inspectSourceContent(
        `
        const PREFIX = "/v2";
        const authGuard = () => {};
        export default defineFeature({
          name: "billing",
          middleware: [authGuard],
          routes(api) {
            api.group(PREFIX, (grp) => grp.on(["GET", "POST"], "/invoices/:invoiceId", () => {}));
            api.delete("/invoices/:invoiceId", () => {});
          },
        });
      `,
        "src/billing.feature.ts",
      );

      const keys = single.routes.map((r) => `${r.method} ${r.fullPath}`);
      expect(keys).toContain("GET /v2/invoices/:invoiceId");
      expect(keys).toContain("POST /v2/invoices/:invoiceId");
      expect(keys).toContain("DELETE /invoices/:invoiceId");
      expect(single.routes[0]?.feature).toBe("billing");
      expect(single.routes[0]?.params).toEqual(["invoiceId"]);
      expect(single.routes[0]?.isDynamic).toBe(true);
      expect(single.routes[0]?.middleware).toContain("authGuard");

      const tempDir = await mkdtemp(join(tmpdir(), "rovix-inspect-cross-"));
      try {
        await writeFile(
          join(tempDir, "package.json"),
          JSON.stringify({ dependencies: { "@rovixjs/node": "^0.1.0" }, name: "cross-app" }),
          "utf8",
        );
        await mkdir(join(tempDir, "src", "todos"), { recursive: true });
        await writeFile(
          join(tempDir, "src", "todos", "todos.routes.ts"),
          `
          import type { RouteRegistry } from "@rovixjs/router";
          export function registerTodoRoutes(r: RouteRegistry): void {
            r.get("/todos", (c) => c.json([]));
            r.patch("/todos/:todoId", (c) => c.json({ id: c.params.todoId }));
          }
          `,
          "utf8",
        );
        await writeFile(
          join(tempDir, "src", "app.ts"),
          `
          import { createApp } from "@rovixjs/node";
          import { registerTodoRoutes } from "./todos/todos.routes.js";
          export const app = createApp({
            routes(server) {
              server.group("/api", (v1) => {
                registerTodoRoutes(v1);
              });
            },
          });
          `,
          "utf8",
        );

        const report = await runInspect({ cwd: tempDir });
        const fullPaths = report.routes.map((r) => `${r.method} ${r.fullPath}`);
        expect(fullPaths).toContain("GET /api/todos");
        expect(fullPaths).toContain("PATCH /api/todos/:todoId");
      } finally {
        await rm(tempDir, { force: true, recursive: true });
      }
    });
  });

  describe("Phase E — Comprehensive Secret Redaction Across HTTP, Logger, and Observability", () => {
    it("redacts secrets in createHttpErrorHandler dev diagnostics, cause chains, stacks, and log messages", () => {
      const logMock = vi.fn();
      const handler = createHttpErrorHandler({
        environment: "development",
        logger: logMock,
      });

      const rootCause = new Error(
        "ECONNREFUSED postgresql://dbadmin:UltraSecret99@db.internal:5432/prod?token=tok_xyz",
      );
      const midCause = new Error('Auth failed header="Bearer my_jwt_secret_123"', {
        cause: rootCause,
      });
      const outerErr = new Error("Query crashed", { cause: midCause });

      const res = handler(outerErr, createMockRequest({ url: "/todos" }));
      expect(res.statusCode).toBe(500);
      const bodyStr = String(res.body);
      expect(bodyStr).not.toContain("UltraSecret99");
      expect(bodyStr).not.toContain("tok_xyz");
      expect(bodyStr).not.toContain("my_jwt_secret_123");
      expect(bodyStr).toContain("***");

      expect(logMock).toHaveBeenCalledOnce();
      const logArg = logMock.mock.calls[0]?.[0] as { error: unknown; message: string };
      expect(logArg.error).toBe(outerErr);
      expect(logArg.message).toBe("Query crashed");
    });

    it("redacts nested Pino metadata, SQL parameters, AggregateError, circular refs, and child bindings", () => {
      const lines: Record<string, unknown>[] = [];
      const stream = new Writable({
        write(chunk: Buffer | string, _enc, cb) {
          for (const line of String(chunk).split("\n")) {
            if (line.trim()) lines.push(JSON.parse(line) as Record<string, unknown>);
          }
          cb();
        },
      });

      const logger = createLogger({ destination: stream });

      // Deep nested metadata + SQL bind params
      logger.info(
        {
          deep: {
            nested: {
              apiKey: "live_key_999",
              jwt: "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig_abc",
            },
          },
          queryMeta: {
            parameters: ["alice@test.com", "PlainPassword123"],
            sql: "SELECT * FROM users",
          },
        },
        "Query with token=secret_query_tok",
      );

      // AggregateError + circular Error reference
      const a = new Error("redis://user:redisPass88@cache:6379");
      const b = new Error("Secondary", { cause: a });
      (a as unknown as { cause?: unknown }).cause = b;
      const agg = new AggregateError([a, b], "Multiple failures Bearer secret_bearer_99");
      logger.error(agg);

      // Child logger bindings
      const child = logger.child({ databaseUrl: "mongodb://root:mongoPass@mongo:27017/app" });
      child.warn("Child warning");

      const dumped = JSON.stringify(lines);
      expect(dumped).not.toContain("live_key_999");
      expect(dumped).not.toContain("sig_abc");
      expect(dumped).not.toContain("PlainPassword123");
      expect(dumped).not.toContain("secret_query_tok");
      expect(dumped).not.toContain("redisPass88");
      expect(dumped).not.toContain("secret_bearer_99");
      expect(dumped).not.toContain("mongoPass");
      expect(dumped).toContain("[Circular]");
    });

    it("redacts span status messages and exception events in observability Tracer and middleware", async () => {
      const exporter = new InMemorySpanExporter();
      const tracer = new Tracer("test-svc", "1.0.0", {
        processors: [new SimpleSpanProcessor(exporter)],
      });
      const span = tracer.startSpan("db.query", { kind: SpanKind.CLIENT });

      span.recordException(
        new Error(
          "Failed against postgres://user:SecretDbPass@localhost/db with Bearer topSecretTok",
        ),
      );
      span.end();

      const readable = exporter.getFinishedSpans()[0];
      expect(readable?.status.code).toBe(SpanStatusCode.ERROR);
      expect(readable?.status.message).not.toContain("SecretDbPass");
      expect(readable?.status.message).not.toContain("topSecretTok");
      expect(readable?.status.message).toContain("Bearer [REDACTED]");
      expect(redactSecretsInString('{"password":"s3cr3t"}')).not.toContain("s3cr3t");

      const manager = createObservabilityManager({ serviceName: "test-svc" });
      const mw = observability(manager);
      const ac = new AbortController();
      const req = createMockRequest({ signal: ac.signal, url: "/boom?token=abc" });
      await expect(
        mw({ request: req }, () =>
          Promise.reject(new Error("crash postgres://u:mwSecret@host/db")),
        ),
      ).rejects.toThrow("crash");
    });
  });

  describe("Phase F — Distributed Rate Limiting & Multi-Instance Concurrency", () => {
    it("bounds MemoryRateLimitStore via maxKeys without throwing", () => {
      const store = new MemoryRateLimitStore({ cleanupIntervalMs: 60_000, maxKeys: 3 });
      try {
        expect(store.increment("k1", 10_000, 5).remaining).toBe(4);
        expect(store.increment("k2", 10_000, 5).remaining).toBe(4);
        expect(store.increment("k3", 10_000, 5).remaining).toBe(4);
        // Adding 4th evicts oldest ("k1"), so re-incrementing "k1" starts fresh at 4 remaining
        store.increment("k4", 10_000, 5);
        expect(store.increment("k1", 10_000, 5).remaining).toBe(4);
      } finally {
        store.dispose();
      }
    });

    it("enforces global rate limit across multiple concurrent instances via RedisRateLimitStore", async () => {
      const counters = new Map<string, { count: number; expiresAt: number }>();

      const sharedRedisClient: RedisClientLike = {
        del(key) {
          counters.delete(key);
          return Promise.resolve(1);
        },
        eval(_script, _numKeysOrOpts, ...args) {
          const key =
            typeof _numKeysOrOpts === "object"
              ? (_numKeysOrOpts.keys[0] ?? "")
              : String(args[0] ?? "");
          const ttlMs =
            typeof _numKeysOrOpts === "object"
              ? Number(_numKeysOrOpts.arguments[0] ?? 60_000)
              : Number(args[1] ?? 60_000);
          const now = Date.now();
          let entry = counters.get(key);
          if (!entry || now >= entry.expiresAt) {
            entry = { count: 1, expiresAt: now + ttlMs };
            counters.set(key, entry);
          } else {
            entry.count += 1;
          }
          return Promise.resolve([entry.count, Math.max(0, entry.expiresAt - now)]);
        },
      };

      const storeA = new RedisRateLimitStore({ client: sharedRedisClient, keyPrefix: "test:rl:" });
      const storeB = new RedisRateLimitStore({ client: sharedRedisClient, keyPrefix: "test:rl:" });

      const mwA = rateLimit({ maxRequests: 5, store: storeA, windowMs: 10_000 });
      const mwB = rateLimit({ maxRequests: 5, store: storeB, windowMs: 10_000 });

      const req = createMockRequest({ url: "/items" });
      const okNext = () => Promise.resolve({ body: "ok", statusCode: 200 });

      // Fire 8 concurrent requests alternating between Instance A and Instance B
      const results = await Promise.all(
        Array.from({ length: 8 }, async (_, idx) => {
          const mw = idx % 2 === 0 ? mwA : mwB;
          try {
            const res = await mw(req, okNext);
            return { allowed: true, status: res.statusCode };
          } catch (err) {
            return {
              allowed: false,
              status: err instanceof HttpError ? err.statusCode : 500,
            };
          }
        }),
      );

      const allowedCount = results.filter((r) => r.allowed).length;
      const blockedCount = results.filter((r) => !r.allowed && r.status === 429).length;
      expect(allowedCount).toBe(5);
      expect(blockedCount).toBe(3);

      await storeA.reset("127.0.0.1");
      await storeA.dispose();
      await storeB.dispose();
    });

    it("supports configurable fail-closed and fail-open behavior on Redis store outages", async () => {
      const brokenStore: RedisClientLike = {
        eval: () => Promise.reject(new Error("ECONNREFUSED")),
      };
      const store = new RedisRateLimitStore({ client: brokenStore });
      const errors: string[] = [];

      const closedMw = rateLimit({
        failureMode: "fail-closed",
        onStoreError: (err) => errors.push(err instanceof Error ? err.message : String(err)),
        store,
      });

      const openMw = rateLimit({
        failureMode: "fail-open",
        onStoreError: (err) => errors.push(err instanceof Error ? err.message : String(err)),
        store,
      });

      const req = createMockRequest();
      await expect(
        closedMw(req, () => Promise.resolve({ body: "ok", statusCode: 200 })),
      ).rejects.toThrow("Rate limiting service is temporarily unavailable.");

      const openRes = await openMw(req, () => Promise.resolve({ body: "ok", statusCode: 200 }));
      expect(openRes.statusCode).toBe(200);
      expect(errors).toEqual(["ECONNREFUSED", "ECONNREFUSED"]);
    });
  });

  describe("Phase G — Pagination & Explicit Timezone/Date Utilities", () => {
    it("computes totalPages = 0 when total is 0 and handles query normalization accurately", () => {
      const emptyMeta = createPaginationMeta(0, 1, 20);
      expect(emptyMeta).toEqual({
        hasNextPage: false,
        hasPreviousPage: false,
        page: 1,
        pageSize: 20,
        total: 0,
        totalPages: 0,
      });

      const emptyPage2 = createPaginationMeta(0, 3, 25);
      expect(emptyPage2.totalPages).toBe(0);
      expect(emptyPage2.hasNextPage).toBe(false);
      expect(emptyPage2.hasPreviousPage).toBe(false);

      const query = parsePaginationQuery({ limit: "250", page: "-4" }, { maxPageSize: 50 });
      expect(query).toEqual({ offset: 0, page: 1, pageSize: 50 });

      const paged = paginate(["a", "b"], 5, normalizePagination({ page: 2, pageSize: 2 }));
      expect(paged.items).toEqual(["a", "b"]);
      expect(paged.pagination).toEqual({
        hasNextPage: true,
        hasPreviousPage: true,
        page: 2,
        pageSize: 2,
        total: 5,
        totalPages: 3,
      });
    });

    it("distinguishes ISO date-only strings vs explicit-timezone conversions & DST ranges cleanly", () => {
      expect(isIsoDateString("2026-06-15")).toBe(true);
      expect(isIsoDateString("2024-02-29")).toBe(true);
      expect(isIsoDateString("2025-02-29")).toBe(false);
      expect(isIsoDateString("2026-04-31")).toBe(false);

      expect(parseDateOnly("2026-12-05")).toEqual({ day: 5, month: 12, year: 2026 });
      expect(() => parseDateOnly("2026-02-30")).toThrow(RangeError);

      // Instant 2026-06-15T02:00:00Z is still June 14 in America/New_York (UTC-4)
      const instant = new Date("2026-06-15T02:00:00.000Z");
      expect(formatDateOnlyInTimeZone(instant, "America/New_York")).toBe("2026-06-14");
      expect(formatDateOnlyInTimeZone(instant, "Asia/Tokyo")).toBe("2026-06-15");
      expect(todayDateOnlyInTimeZone("UTC", instant)).toBe("2026-06-15");
      expect(toUtcTimestamp("2026-06-15")).toBe("2026-06-15T00:00:00.000Z");

      // DST spring-forward in America/New_York on 2026-03-08 has 23 hours
      const springRange = getTimeZoneDayRange("2026-03-08", "America/New_York");
      const springHours =
        (springRange.endExclusive.getTime() - springRange.start.getTime()) / 3_600_000;
      expect(springHours).toBe(23);

      // DST fall-back in America/New_York on 2026-11-01 has 25 hours
      const fallRange = getTimeZoneDayRange("2026-11-01", "America/New_York");
      const fallHours = (fallRange.endExclusive.getTime() - fallRange.start.getTime()) / 3_600_000;
      expect(fallHours).toBe(25);
    });
  });
});

// Keep LogEntry referenced to verify type export
export type _UnusedLogEntry = LogEntry;
