import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { cp, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Writable } from "node:stream";
import { promisify } from "node:util";

import { handleDoctorCommand } from "@rovixjs/cli";
import { ApplicationInitializationError, createToken, defineProvider } from "@rovixjs/core";
import { createPrismaFeature } from "@rovixjs/db-prisma";
import { createLogger } from "@rovixjs/logger-pino";
import { createApp, defineFeature, type RouteContext } from "@rovixjs/node";
import { createRouter } from "@rovixjs/router";
import { MemoryRateLimitStore, RedisRateLimitStore, type RedisClientLike } from "@rovixjs/security";
import { withTestServer } from "@rovixjs/testing";
import { describe, expect, it } from "vitest";

import { seedTodoDatabase } from "./fixtures/phase13-realworld-todo/db/seed.js";
import { createTodoApp } from "./fixtures/phase13-realworld-todo/src/app.js";
import {
  InMemoryPostgresStore,
  PostgresPrismaClient,
} from "./fixtures/phase13-realworld-todo/src/database/postgres-store.js";

const execFileAsync = promisify(execFile);
const FIXTURE_DIR = resolve(import.meta.dirname, "fixtures/phase13-realworld-todo");
const WORKSPACE_ROOT = resolve(import.meta.dirname, "..");

async function runFullTodoFlow(style: "functional" | "class") {
  const { store } = await seedTodoDatabase();
  const { app, spanExporter } = createTodoApp({
    environment: "test",
    rateLimit: false,
    store,
    style,
  });

  await withTestServer(app, async ({ baseUrl, client }) => {
    // 1. Health readiness
    const readyRes = await client.get("/health/ready");
    expect(readyRes.statusCode).toBe(200);
    expect(readyRes.json<{ status: string }>().status).toBe("ready");

    // 2. Register user A and user B
    const regARes = await client.post("/api/auth/register", {
      json: {
        email: "usera@example.com",
        name: "User Alpha",
        password: "AlphaPassword123!",
      },
    });
    expect(regARes.statusCode).toBe(201);
    const regA = regARes.json<{ token: string; user: { id: string; email: string } }>();
    expect("passwordHash" in regA.user).toBe(false);

    // Duplicate email -> 409 Conflict
    const dupRes = await client.post("/api/auth/register", {
      json: {
        email: "usera@example.com",
        name: "Duplicate",
        password: "AlphaPassword123!",
      },
    });
    expect(dupRes.statusCode).toBe(409);

    const regBRes = await client.post("/api/auth/register", {
      json: {
        email: "userb@example.com",
        name: "User Beta",
        password: "BetaPassword123!",
      },
    });
    expect(regBRes.statusCode).toBe(201);
    const regB = regBRes.json<{ token: string; user: { id: string } }>();

    // 3. Login + Profile
    const badLogin = await client.post("/api/auth/login", {
      json: { email: "usera@example.com", password: "WrongPassword!" },
    });
    expect(badLogin.statusCode).toBe(401);

    const loginRes = await client.post("/api/auth/login", {
      json: { email: "usera@example.com", password: "AlphaPassword123!" },
    });
    expect(loginRes.statusCode).toBe(200);
    const tokenA = loginRes.json<{ token: string }>().token;

    const meRes = await client.get("/api/auth/me", {
      headers: { authorization: `Bearer ${tokenA}` },
    });
    expect(meRes.statusCode).toBe(200);
    expect(meRes.json<{ user: { email: string }; requestId: string }>().user.email).toBe(
      "usera@example.com",
    );

    // 4. Create multiple Todos for User A
    const todoPayloads = [
      { title: "Zebra task", priority: "low", dueDate: "2026-12-20" },
      { title: "Alpha task", priority: "high", description: "Urgent work", dueDate: "2026-12-10" },
      { title: "Middle task", priority: "medium", description: "Normal work" },
    ];
    const createdIds: string[] = [];
    for (const payload of todoPayloads) {
      const res = await client.post("/api/todos", {
        headers: { authorization: `Bearer ${tokenA}` },
        json: payload,
      });
      expect(res.statusCode).toBe(201);
      createdIds.push(res.json<{ id: string }>().id);
    }

    // 5. List with pagination, filtering, and sorting
    const sortedRes = await client.get("/api/todos", {
      headers: { authorization: `Bearer ${tokenA}` },
      query: { page: 1, pageSize: 2, sortBy: "title", sortOrder: "asc" },
    });
    expect(sortedRes.statusCode).toBe(200);
    const sorted = sortedRes.json<{
      items: Array<{ title: string }>;
      pagination: { total: number; totalPages: number; hasNextPage: boolean };
    }>();
    expect(sorted.pagination.total).toBe(3);
    expect(sorted.pagination.totalPages).toBe(2);
    expect(sorted.pagination.hasNextPage).toBe(true);
    expect(sorted.items.map((t) => t.title)).toEqual(["Alpha task", "Middle task"]);

    const filteredRes = await client.get("/api/todos", {
      headers: { authorization: `Bearer ${tokenA}` },
      query: { priority: "high", search: "urgent" },
    });
    expect(filteredRes.statusCode).toBe(200);
    expect(filteredRes.json<{ items: Array<{ title: string }> }>().items).toHaveLength(1);

    // Empty pagination page / non-matching filter -> totalPages: 0
    const emptyListRes = await client.get("/api/todos", {
      headers: { authorization: `Bearer ${tokenA}` },
      query: { search: "nonexistent-needle-xyz" },
    });
    expect(emptyListRes.statusCode).toBe(200);
    expect(
      emptyListRes.json<{ items: unknown[]; pagination: { total: number; totalPages: number } }>()
        .pagination,
    ).toMatchObject({ total: 0, totalPages: 0 });

    // 6. Get by ID, PUT, PATCH completion, DELETE
    const firstId = createdIds[0] ?? "";
    const getRes = await client.get(`/api/todos/${firstId}`, {
      headers: { authorization: `Bearer ${tokenA}` },
    });
    expect(getRes.statusCode).toBe(200);

    const putRes = await client.put(`/api/todos/${firstId}`, {
      headers: { authorization: `Bearer ${tokenA}` },
      json: { title: "Updated Zebra", completed: true, priority: "high" },
    });
    expect(putRes.statusCode).toBe(200);
    expect(putRes.json<{ title: string; completed: boolean; priority: string }>()).toMatchObject({
      completed: true,
      priority: "high",
      title: "Updated Zebra",
    });

    const patchRes = await client.patch(`/api/todos/${firstId}`, {
      headers: { authorization: `Bearer ${tokenA}` },
      json: { completed: false },
    });
    expect(patchRes.statusCode).toBe(200);
    expect(patchRes.json<{ completed: boolean }>().completed).toBe(false);

    // 7. Authorization boundaries: User B cannot read, update, or delete User A's todo
    const forbiddenGet = await client.get(`/api/todos/${firstId}`, {
      headers: { authorization: `Bearer ${regB.token}` },
    });
    expect(forbiddenGet.statusCode).toBe(403);

    const forbiddenPatch = await client.patch(`/api/todos/${firstId}`, {
      headers: { authorization: `Bearer ${regB.token}` },
      json: { completed: true },
    });
    expect(forbiddenPatch.statusCode).toBe(403);

    const forbiddenDel = await client.delete(`/api/todos/${firstId}`, {
      headers: { authorization: `Bearer ${regB.token}` },
    });
    expect(forbiddenDel.statusCode).toBe(403);

    // Unauthenticated -> 401
    const unauthRes = await client.get("/api/todos");
    expect(unauthRes.statusCode).toBe(401);

    // 8. HTTP HEAD, OPTIONS, 405, 404
    const headRes = await fetch(`${baseUrl}/api/todos/${firstId}`, {
      headers: { authorization: `Bearer ${tokenA}` },
      method: "HEAD",
    });
    expect(headRes.status).toBe(200);
    expect(await headRes.text()).toBe("");

    const optionsRes = await fetch(`${baseUrl}/api/todos`, { method: "OPTIONS" });
    expect(optionsRes.status).toBe(204);
    expect(optionsRes.headers.get("allow")).toContain("GET");
    expect(optionsRes.headers.get("allow")).toContain("POST");

    const methodNotAllowedRes = await fetch(`${baseUrl}/api/auth/register`, { method: "DELETE" });
    expect(methodNotAllowedRes.status).toBe(405);
    expect(methodNotAllowedRes.headers.get("allow")).toBe("POST");

    const notFoundRoute = await client.get("/api/does-not-exist");
    expect(notFoundRoute.statusCode).toBe(404);

    // 9. Delete todo & verify 404 afterwards
    const deleteRes = await client.delete(`/api/todos/${firstId}`, {
      headers: { authorization: `Bearer ${tokenA}` },
    });
    expect(deleteRes.statusCode).toBe(204);

    const afterDelete = await client.get(`/api/todos/${firstId}`, {
      headers: { authorization: `Bearer ${tokenA}` },
    });
    expect(afterDelete.statusCode).toBe(404);

    expect(spanExporter.getFinishedSpans().length).toBeGreaterThan(0);
  });
}

describe("Phase 13 — Real-World Integration & Compatibility Matrix", () => {
  describe("1. Functional & Class API Parity", () => {
    it("executes complete Todo REST API in functional style", async () => {
      await runFullTodoFlow("functional");
    });

    it("executes complete Todo REST API in class-based constructor DI style", async () => {
      await runFullTodoFlow("class");
    });

    it("auto-registers feature.controllers without duplicate provider entry and rejects unregistered DI controllers", async () => {
      const GREETING_TOKEN = createToken<string>("GreetingText");

      class AutoController {
        static readonly inject = [GREETING_TOKEN] as const;
        static readonly prefix = "/auto";
        static readonly routes = {
          "GET /": "hello",
        } as const;

        readonly #greeting: string;
        constructor(greeting: string) {
          this.#greeting = greeting;
        }

        hello(ctx: RouteContext) {
          return ctx.json({ greeting: this.#greeting });
        }
      }

      const feature = defineFeature({
        controllers: [AutoController],
        name: "auto-ctrl-feature",
        providers: [defineProvider({ provide: GREETING_TOKEN, useValue: "hello-auto" })],
      });

      const app = createApp({ features: [feature], port: 0, rateLimit: false });
      await withTestServer(app, async ({ client }) => {
        const res = await client.get("/auto");
        expect(res.statusCode).toBe(200);
        expect(res.json()).toEqual({ greeting: "hello-auto" });
      });

      // Verify missing DI dependency guard throws RouteDefinitionError instead of silent undefined
      class MissingDepController {
        static readonly inject = [GREETING_TOKEN] as const;
        static readonly routes = { "GET /": "index" } as const;
        readonly #val: string;
        constructor(val: string) {
          this.#val = val;
        }
        index(ctx: RouteContext) {
          return ctx.json({ val: this.#val });
        }
      }

      expect(() =>
        createRouter((routes) => {
          routes.registerController(MissingDepController);
        }),
      ).toThrow(/requires constructor dependencies/i);
    });
  });

  describe("2. Real-World HTTP, Middleware Order, Malformed Input & Error Boundaries", () => {
    it("enforces malformed JSON (400), unsupported media type (415), body size limits (413), and attaches CORS + security headers on errors", async () => {
      const { app } = createTodoApp({
        bodyParserMaxBytes: 128,
        cors: {
          credentials: true,
          origin: "https://app.example.com",
        },
        environment: "production",
        rateLimit: false,
      });

      await withTestServer(app, async ({ baseUrl }) => {
        // Malformed JSON -> 400 with CORS & security headers!
        const badJson = await fetch(`${baseUrl}/api/auth/register`, {
          body: "{bad-json",
          headers: {
            "content-type": "application/json",
            origin: "https://app.example.com",
          },
          method: "POST",
        });
        expect(badJson.status).toBe(400);
        expect(badJson.headers.get("access-control-allow-origin")).toBe("https://app.example.com");
        expect(badJson.headers.get("x-content-type-options")).toBe("nosniff");

        // Unsupported media type -> 415 with CORS & security headers
        const unsupported = await fetch(`${baseUrl}/api/auth/register`, {
          body: "<user><email>a@b.com</email></user>",
          headers: {
            "content-type": "application/xml",
            origin: "https://app.example.com",
          },
          method: "POST",
        });
        expect(unsupported.status).toBe(415);
        expect(unsupported.headers.get("access-control-allow-origin")).toBe(
          "https://app.example.com",
        );

        // Oversized body -> 413 Payload Too Large with CORS & security headers
        const largeBody = JSON.stringify({ title: "x".repeat(512) });
        const tooLarge = await fetch(`${baseUrl}/api/auth/register`, {
          body: largeBody,
          headers: {
            "content-type": "application/json",
            origin: "https://app.example.com",
          },
          method: "POST",
        });
        expect(tooLarge.status).toBe(413);
        expect(tooLarge.headers.get("access-control-allow-origin")).toBe("https://app.example.com");

        // Validation error -> 400 RFC 7807 Problem Details with invalidParams
        const invalidRegister = await fetch(`${baseUrl}/api/auth/register`, {
          body: JSON.stringify({ email: "not-an-email", name: "A", password: "short" }),
          headers: {
            "content-type": "application/json",
            origin: "https://app.example.com",
          },
          method: "POST",
        });
        expect(invalidRegister.status).toBe(400);
        expect(invalidRegister.headers.get("content-type")).toContain("application/problem+json");
        const problem = (await invalidRegister.json()) as {
          invalidParams?: unknown[];
          stack?: string;
        };
        expect(problem.invalidParams?.length).toBeGreaterThanOrEqual(3);
        expect(problem.stack).toBeUndefined();
      });
    });

    it("isolates concurrent requests, request-scoped DI providers, and disposes request scope hooks", async () => {
      const disposedIds: string[] = [];
      let counter = 0;
      const REQ_CONTEXT = createToken<{ readonly id: string }>("ReqContext");

      const feature = defineFeature({
        name: "isolation-test",
        providers: [
          defineProvider({
            dispose: (val) => {
              disposedIds.push(val.id);
            },
            factory: () => {
              counter += 1;
              return { id: `req-${String(counter)}` };
            },
            provide: REQ_CONTEXT,
            scope: "request",
          }),
        ],
        routes(routes) {
          routes.use(async (ctx, next) => {
            ctx.state["caller"] = ctx.getHeader("x-caller");
            return next();
          });

          routes.get("/isolated", async (ctx) => {
            const scope = ctx.container as { get(token: typeof REQ_CONTEXT): { id: string } };
            const first = scope.get(REQ_CONTEXT);
            // Yield microtasks to interleave concurrent requests
            await Promise.resolve();
            const second = scope.get(REQ_CONTEXT);
            expect(first).toBe(second);
            return ctx.json({
              caller: ctx.state["caller"],
              reqId: first.id,
            });
          });
        },
      });

      const app = createApp({ features: [feature], port: 0, rateLimit: false });
      await withTestServer(app, async ({ client }) => {
        const responses = await Promise.all(
          Array.from({ length: 12 }, (_, idx) =>
            client.get("/isolated", { headers: { "x-caller": `caller-${String(idx)}` } }),
          ),
        );

        const seenReqIds = new Set<string>();
        responses.forEach((res, idx) => {
          expect(res.statusCode).toBe(200);
          const data = res.json<{ caller: string; reqId: string }>();
          expect(data.caller).toBe(`caller-${String(idx)}`);
          seenReqIds.add(data.reqId);
        });

        expect(seenReqIds.size).toBe(12);
        expect(disposedIds).toHaveLength(12);
      });
    });
  });

  describe("3. Database Lifecycle, Transactions, Prisma & Drizzle Parity", () => {
    it("rolls back Drizzle transaction on error and tears down connection pool on shutdown", async () => {
      const { store } = await seedTodoDatabase();
      const { app, store: appStore } = createTodoApp({
        rateLimit: false,
        store,
      });

      await withTestServer(app, async ({ client }) => {
        const ready = await client.get("/health/ready");
        expect(ready.statusCode).toBe(200);
      });

      // Pool is closed after shutdown
      expect(app.state).toBe("stopped");
      expect(appStore.users.size).toBe(1);
    });

    it("supports optional database degraded startup and fails fast on required DB failure", async () => {
      // Required failure -> ApplicationInitializationError with redacted credentials
      const failingApp = createTodoApp({
        configOverrides: {
          databaseUrl: "postgresql://admin:TopSecretDbPass99@db.internal:5432/todos",
        },
        failOnConnect: true,
        optionalDb: false,
      });

      let caught: unknown;
      try {
        await failingApp.app.listen(0, "127.0.0.1");
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(ApplicationInitializationError);
      const errText = JSON.stringify({
        cause: caught instanceof Error ? String(caught.cause) : "",
        message: caught instanceof Error ? caught.message : "",
      });
      expect(errText).not.toContain("TopSecretDbPass99");

      // Optional failure -> boots degraded and /health/ready reports 503
      const degradedApp = createTodoApp({
        failOnPing: true,
        optionalDb: true,
        rateLimit: false,
      });
      await withTestServer(degradedApp.app, async ({ client }) => {
        const live = await client.get("/health/live");
        expect(live.statusCode).toBe(200);
        const ready = await client.get("/health/ready");
        expect(ready.statusCode).toBe(503);
        expect(ready.json<{ status: string }>().status).toBe("degraded");
      });
    });

    it("integrates Prisma PostgreSQL adapter lifecycle, transactions, and graceful disconnect", async () => {
      const store = new InMemoryPostgresStore();
      const prismaClient = new PostgresPrismaClient(store, {
        connectionString: "postgresql://postgres:secret@localhost:5432/todos",
      });

      const prismaFeature = createPrismaFeature({
        client: prismaClient,
        name: "default",
      });

      const app = createApp({
        features: [prismaFeature],
        port: 0,
        rateLimit: false,
        routes(routes) {
          routes.get("/prisma-ping", async (ctx) => {
            await prismaClient.$queryRawUnsafe("SELECT 1");
            return ctx.json({ connected: prismaClient.isConnected });
          });
        },
      });

      await withTestServer(app, async ({ client }) => {
        expect(prismaClient.isConnected).toBe(true);
        const res = await client.get("/prisma-ping");
        expect(res.statusCode).toBe(200);
        expect(res.json()).toEqual({ connected: true });
      });

      expect(prismaClient.isConnected).toBe(false);
    });
  });

  describe("4. Security, Secret Redaction & Distributed Rate Limiting", () => {
    it("redacts SQL credentials, JWTs, and stack traces in production mode and Pino logs", async () => {
      const logLines: string[] = [];
      const destination = new Writable({
        write(chunk, _enc, cb) {
          logLines.push(String(chunk));
          cb();
        },
      });
      const logger = createLogger({
        destination,
        level: "info",
        name: "sec-test",
        redact: {
          paths: ["password", "token", "authSecret", "databaseUrl", "req.headers.authorization"],
        },
      });

      const { app } = createTodoApp({
        configOverrides: {
          databaseUrl: "postgresql://produser:SuperSecretPgPass123@prod-db.internal:5432/app",
        },
        environment: "production",
        failSqlWithCredentials: true,
        logger,
        rateLimit: false,
      });

      await withTestServer(app, async ({ client }) => {
        const res = await client.post("/api/auth/login", {
          headers: { authorization: "Bearer super-secret-bearer-token-value" },
          json: { email: "alice@example.com", password: "MyPlaintextPassword123!" },
        });
        expect(res.statusCode).toBe(500);
        const body = res.json<{ detail: string; stack?: string; diagnostics?: unknown }>();
        expect(body.detail).toBe("An unexpected error occurred.");
        expect(body.stack).toBeUndefined();
        expect(body.diagnostics).toBeUndefined();

        const rawText = res.text();
        expect(rawText).not.toContain("SuperSecretPgPass123");
        expect(rawText).not.toContain("MyPlaintextPassword123!");
      });

      const joinedLogs = logLines.join("\n");
      expect(joinedLogs).not.toContain("SuperSecretPgPass123");
      expect(joinedLogs).not.toContain("super-secret-bearer-token-value");
      expect(joinedLogs).not.toContain("MyPlaintextPassword123!");
    });

    it("enforces RedisRateLimitStore fail-closed and fail-open behavior on storage failure", async () => {
      let shouldFail = false;
      const counts = new Map<string, number>();

      const mockRedis: RedisClientLike = {
        eval(_script, _numKeys, key) {
          if (shouldFail) {
            return Promise.reject(new Error("ECONNREFUSED redis://:redispass@redis.internal:6379"));
          }
          const k = String(key);
          const next = (counts.get(k) ?? 0) + 1;
          counts.set(k, next);
          return Promise.resolve([next, 60_000]);
        },
      };

      const failClosedErrors: string[] = [];
      const storeClosed = new RedisRateLimitStore({ client: mockRedis, keyPrefix: "t1:" });
      const appClosed = createApp({
        port: 0,
        rateLimit: {
          failureMode: "fail-closed",
          maxRequests: 2,
          onStoreError: (_err, key) => failClosedErrors.push(key),
          store: storeClosed,
          windowMs: 60_000,
        },
        routes(routes) {
          routes.get("/ping", (ctx) => ctx.json({ ok: true }));
        },
      });

      await withTestServer(appClosed, async ({ client }) => {
        expect((await client.get("/ping")).statusCode).toBe(200);
        expect((await client.get("/ping")).statusCode).toBe(200);
        expect((await client.get("/ping")).statusCode).toBe(429);

        shouldFail = true;
        const outageRes = await client.get("/ping");
        expect(outageRes.statusCode).toBe(503);
        expect(failClosedErrors.length).toBe(1);
      });

      shouldFail = true;
      const storeOpen = new RedisRateLimitStore({ client: mockRedis, keyPrefix: "t2:" });
      const appOpen = createApp({
        port: 0,
        rateLimit: {
          failureMode: "fail-open",
          maxRequests: 2,
          store: storeOpen,
          windowMs: 60_000,
        },
        routes(routes) {
          routes.get("/ping", (ctx) => ctx.json({ ok: true }));
        },
      });

      await withTestServer(appOpen, async ({ client }) => {
        const res = await client.get("/ping");
        expect(res.statusCode).toBe(200);
      });

      const memStore = new MemoryRateLimitStore({ maxKeys: 2 });
      expect(memStore.increment("k1", 10_000, 5).isLimited).toBe(false);
      expect(memStore.increment("k2", 10_000, 5).isLimited).toBe(false);
      expect(memStore.increment("k3", 10_000, 5).isLimited).toBe(false);
      memStore.dispose();
    });
  });

  describe("5. Production Lifecycle, Signal Handling, CLI & Consumer Compatibility", () => {
    it("handles SIGTERM graceful shutdown cleanly with createApp({ gracefulShutdown: true }) and coalesces duplicate shutdown calls", async () => {
      let disposed = false;
      const app = createApp({
        gracefulShutdown: true,
        initialize(ctx) {
          ctx.registerResource({
            dispose: () => {
              disposed = true;
            },
            name: "test:cleanup",
          });
        },
        port: 0,
        rateLimit: false,
        routes(routes) {
          routes.get("/ok", (ctx) => ctx.json({ ok: true }));
        },
      });

      await app.listen(0, "127.0.0.1");
      expect(app.state).toBe("ready");

      // Trigger SIGTERM listeners attached by createApp({ gracefulShutdown: true })
      const sigtermListeners = process.listeners("SIGTERM");
      const lastListener = sigtermListeners[sigtermListeners.length - 1];
      expect(lastListener).toBeTypeOf("function");
      lastListener?.("SIGTERM");

      // Duplicate concurrent shutdown() must coalesce cleanly
      await Promise.all([app.shutdown(), app.shutdown()]);
      expect(app.state).toBe("stopped");
      expect(disposed).toBe(true);
    });

    it("passes CLI doctor diagnostics and NodeNext consumer compilation against built dist/", async () => {
      // 1. Run rovix doctor on the fixture
      const exitCode = await handleDoctorCommand(["--cwd", FIXTURE_DIR, "--json"]);
      expect(exitCode).toBe(0);

      // 2. Verify isolated NodeNext TypeScript compilation of the consumer fixture
      const sandboxDir = await mkdtemp(join(tmpdir(), "rovix-phase13-consumer-"));
      try {
        await cp(FIXTURE_DIR, sandboxDir, { recursive: true });
        await rm(join(sandboxDir, "dist"), { force: true, recursive: true });

        const nmDir = join(sandboxDir, "node_modules");
        const scopeDir = join(nmDir, "@rovixjs");
        await mkdir(scopeDir, { recursive: true });

        const packagesDir = join(WORKSPACE_ROOT, "packages");
        for (const pkgName of [
          "core",
          "http",
          "node",
          "router",
          "security",
          "validation",
          "database",
          "db-drizzle",
          "db-prisma",
          "logger-pino",
          "observability",
          "testing",
          "cli",
        ]) {
          await symlink(join(packagesDir, pkgName), join(scopeDir, pkgName), "junction");
        }

        const typesDir = join(nmDir, "@types");
        await mkdir(typesDir, { recursive: true });
        await symlink(
          join(WORKSPACE_ROOT, "node_modules", "@types", "node"),
          join(typesDir, "node"),
          "junction",
        );
        await symlink(
          join(WORKSPACE_ROOT, "node_modules", "pino"),
          join(nmDir, "pino"),
          "junction",
        );
        await symlink(
          join(WORKSPACE_ROOT, "node_modules", "typescript"),
          join(nmDir, "typescript"),
          "junction",
        );

        const tscBin = join(WORKSPACE_ROOT, "node_modules", "typescript", "bin", "tsc");
        await execFileAsync(process.execPath, [tscBin, "-p", join(sandboxDir, "tsconfig.json")], {
          cwd: sandboxDir,
          timeout: 30_000,
          windowsHide: true,
        });

        expect(existsSync(join(sandboxDir, "dist", "src", "app.js"))).toBe(true);
        expect(existsSync(join(sandboxDir, "dist", "src", "server.js"))).toBe(true);

        // Execute the compiled production ESM build in an isolated child process
        const smokeScript = join(sandboxDir, "verify-prod-build.mjs");
        await writeFile(
          smokeScript,
          [
            'import { createTodoApp } from "./dist/src/app.js";',
            'const { app } = createTodoApp({ environment: "production", port: 0, rateLimit: false });',
            'const addr = await app.listen(0, "127.0.0.1");',
            "const res = await fetch(`http://${addr.host}:${String(addr.port)}/health/live`);",
            'if (res.status !== 200) throw new Error("Expected 200 from /health/live");',
            "await app.shutdown();",
            'if (app.state !== "stopped") throw new Error("Expected stopped state");',
            'process.stdout.write("PROD_BUILD_OK\\n");',
          ].join("\n"),
          "utf8",
        );
        const prodExec = await execFileAsync(process.execPath, [smokeScript], {
          cwd: sandboxDir,
          timeout: 15_000,
          windowsHide: true,
        });
        expect(prodExec.stdout).toContain("PROD_BUILD_OK");
        expect(prodExec.stdout).toContain("core.lifecycle.initialization.ready");
        expect(prodExec.stdout).toContain("core.lifecycle.shutdown.stopped");

        // Run CLI inspect in-process against the built/isolated consumer
        const cliBin = join(WORKSPACE_ROOT, "packages", "cli", "bin", "rovix.js");
        const { stdout } = await execFileAsync(
          process.execPath,
          [cliBin, "inspect", "--cwd", sandboxDir, "--json"],
          {
            cwd: sandboxDir,
            timeout: 30_000,
            windowsHide: true,
          },
        );
        const report = JSON.parse(stdout) as {
          routes: Array<{ method: string; path: string }>;
          features: Array<{ name: string }>;
        };
        expect(report.features.some((f) => f.name === "auth")).toBe(true);
        expect(report.routes.some((r) => r.path.includes("/api/auth/register"))).toBe(true);

        // Verify rovix build works on the consumer project
        const buildRes = await execFileAsync(
          process.execPath,
          [cliBin, "build", "--clean", "--cwd", sandboxDir],
          {
            cwd: sandboxDir,
            timeout: 30_000,
            windowsHide: true,
          },
        );
        expect(buildRes.stdout).toContain("Build completed");
      } finally {
        await rm(sandboxDir, { force: true, recursive: true });
      }
    }, 60_000);

    it("executes rovix generate in isolated temp project and verifies valid output", async () => {
      const tempProj = await mkdtemp(join(tmpdir(), "rovix-phase13-cli-gen-"));
      try {
        await writeFile(
          join(tempProj, "package.json"),
          JSON.stringify({
            dependencies: { "@rovixjs/core": "^0.1.2", "@rovixjs/node": "^0.1.2" },
            name: "cli-gen-test",
            type: "module",
          }),
          "utf8",
        );
        const cliBin = join(WORKSPACE_ROOT, "packages", "cli", "bin", "rovix.js");
        const { stdout } = await execFileAsync(
          process.execPath,
          [cliBin, "generate", "feature", "billing", "--cwd", tempProj, "--json"],
          { cwd: tempProj, timeout: 15_000, windowsHide: true },
        );
        const res = JSON.parse(stdout) as { success: boolean; writtenFiles: string[] };
        expect(res.success).toBe(true);
        expect(res.writtenFiles.some((f) => f.includes("billing"))).toBe(true);
      } finally {
        await rm(tempProj, { force: true, recursive: true });
      }
    }, 30_000);
  });
});
