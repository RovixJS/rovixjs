import { describe, expect, it } from "vitest";

import {
  createToken,
  defineFeature,
  defineProvider,
  ProviderOverrideError,
  type FeatureHandlerContext,
  type ProviderDefinition,
} from "../packages/core/src/index.js";
import {
  createApplication,
  createNodeHttpServer,
  NotFoundError,
  type NodeHttpRequest,
  type RouteContext,
} from "../packages/node/src/index.js";
import {
  assertCleanShutdown,
  assertJsonResponse,
  assertProblemDetails,
  assertRouteRegistered,
  createFakeClock,
  createLeakDetector,
  createMockDatabaseAdapter,
  createTestApplication,
  getDatabaseAdapterContractCases,
  getHttpAdapterContractCases,
  overrideValue,
  runDatabaseAdapterContractSuite,
  runHttpAdapterContractSuite,
  withTestApplication,
  withTestServer,
} from "../packages/testing/src/index.js";
import {
  createValidationMiddleware,
  getValidatedData,
  type ValidatedRequestData,
  type ValidationSchema,
} from "../packages/validation/src/index.js";

interface ClockService {
  now(): string;
}

const CLOCK_TOKEN = createToken<ClockService>("ClockService");
const SECRET_TOKEN = createToken<string>("FinalSecret");
const REQUEST_ID_TOKEN = createToken<{ readonly id: string }>("RequestId");

interface TaskItem {
  readonly createdAt: string;
  readonly id: string;
  readonly title: string;
}

class TaskRepository {
  static readonly inject = [CLOCK_TOKEN] as const;
  readonly #items = new Map<string, TaskItem>();
  readonly #clock: ClockService;

  constructor(clock: ClockService) {
    this.#clock = clock;
  }

  create(title: string): TaskItem {
    const item: TaskItem = {
      createdAt: this.#clock.now(),
      id: `task-${String(this.#items.size + 1)}`,
      title,
    };
    this.#items.set(item.id, item);
    return item;
  }

  findById(id: string): TaskItem {
    const found = this.#items.get(id);
    if (found === undefined) {
      throw new NotFoundError(`Task "${id}" was not found.`);
    }
    return found;
  }
}

const TASK_REPO_TOKEN = createToken<TaskRepository>("TaskRepository");

class ClassTasksController {
  static readonly inject = [TASK_REPO_TOKEN] as const;
  static readonly prefix = "/class-tasks";
  static readonly routes = {
    "GET /:id": "getTask",
    "POST /": "createTask",
  } as const;

  readonly #repo: TaskRepository;

  constructor(repo: TaskRepository) {
    this.#repo = repo;
  }

  async createTask(ctx: RouteContext<NodeHttpRequest>) {
    const body = await ctx.readJson<{ readonly title?: string }>();
    const task = this.#repo.create(body.title ?? "untitled");
    return ctx.json(task, 201);
  }

  getTask(ctx: RouteContext<NodeHttpRequest>) {
    return ctx.json(this.#repo.findById(ctx.getParam("id") ?? ""));
  }
}

const createTaskSchema: ValidationSchema<unknown, { readonly title: string }> = {
  validate(raw) {
    const title =
      typeof raw === "object" &&
      raw !== null &&
      typeof (raw as Record<string, unknown>)["title"] === "string"
        ? ((raw as Record<string, unknown>)["title"] as string).trim()
        : "";
    if (title.length < 3) {
      return { issues: [{ message: "Minimum 3 chars.", path: ["title"] }], success: false };
    }
    return { data: { title }, success: true };
  },
};

function createTasksFeature() {
  return defineFeature<{ readonly repo: TaskRepository }>({
    context: (c) => ({ repo: c.get(TASK_REPO_TOKEN) }),
    exports: [TASK_REPO_TOKEN],
    name: "tasks",
    providers: [
      defineProvider({
        provide: CLOCK_TOKEN,
        useValue: { now: () => new Date().toISOString() },
      }) as ProviderDefinition,
      defineProvider({
        provide: TASK_REPO_TOKEN,
        useClass: TaskRepository,
        inject: [CLOCK_TOKEN],
      }) as ProviderDefinition,
    ],
    routes: {
      prefix: "/tasks",
      routes: {
        "GET /:id": (
          ctx: FeatureHandlerContext<
            { readonly repo: TaskRepository },
            RouteContext<NodeHttpRequest>
          >,
        ) => ctx.json(ctx.context.repo.findById(ctx.getParam("id") ?? "")),
        "POST /": {
          middleware: [createValidationMiddleware({ body: createTaskSchema })],
          handler: (
            ctx: FeatureHandlerContext<
              { readonly repo: TaskRepository },
              RouteContext<NodeHttpRequest>
            >,
          ) => {
            const { body } =
              getValidatedData<ValidatedRequestData<{ readonly title: string }>>(ctx);
            return ctx.json(ctx.context.repo.create(body.title), 201);
          },
        },
      },
    },
  });
}

describe("@rovixjs-internal/testing integration suite", () => {
  it("runs functional feature tests socket-free with deterministic overrides and manifest inspection", async () => {
    const fakeClock = createFakeClock(Date.UTC(2026, 10, 28, 9, 30, 0));

    await withTestApplication(
      {
        bodyParser: true,
        configuration: {
          input: { apiKey: "secret-123", env: "test" },
          secretPaths: [["apiKey"]],
          validate: (v) => v as { readonly apiKey: string; readonly env: string },
        },
        features: [createTasksFeature()],
        overrides: [overrideValue(CLOCK_TOKEN, { now: () => fakeClock.isoString() })],
      },
      async ({ app, client, logs }) => {
        expect(app.address).toBeUndefined();
        expect(app.server.state).toBe("idle");
        expect(logs.hasEvent("core.lifecycle.initialization.ready")).toBe(true);

        const inspection = app.inspect();
        expect(inspection.isListening).toBe(false);
        expect(inspection.configuration).toEqual({ apiKey: "[REDACTED]", env: "test" });
        assertRouteRegistered(app.router, "POST", "/tasks");
        assertRouteRegistered(app.router, "GET", "/tasks/:id");

        const invalid = await client.post("/tasks", { json: { title: "No" } });
        assertProblemDetails(invalid, { status: 400 });

        const created = await client.post("/tasks", { json: { title: "Ship testing pkg" } });
        const task = assertJsonResponse<TaskItem>(created, 201);
        expect(task.createdAt).toBe("2026-11-28T09:30:00.000Z");

        fakeClock.advanceBy(60_000);
        const fetched = await client.get(`/tasks/${task.id}`);
        assertJsonResponse(fetched, 200, task);

        const missing = await client.get("/tasks/unknown");
        assertProblemDetails(missing, { code: "ROVIX_HTTP_NOT_FOUND", status: 404 });
      },
    );
  });

  it("supports class-based controllers with constructor DI and fluent test overrides", async () => {
    const fakeClock = createFakeClock(Date.UTC(2026, 5, 1, 0, 0, 0));
    const app = createTestApplication({
      features: [createTasksFeature()],
      providers: [
        defineProvider({
          inject: [TASK_REPO_TOKEN],
          provide: ClassTasksController,
          useClass: ClassTasksController,
        }) as ProviderDefinition,
      ],
    });

    app.overrideValue(CLOCK_TOKEN, { now: () => fakeClock.isoString() });
    app.registerController(ClassTasksController);

    try {
      const created = await app.client.post("/class-tasks", { json: { title: "Class Task" } });
      const body = assertJsonResponse<TaskItem>(created, 201);
      expect(body.createdAt).toBe("2026-06-01T00:00:00.000Z");

      const fetched = await app.client.get(`/class-tasks/${body.id}`);
      assertJsonResponse(fetched, 200, body);
      expect(app.resolve(TASK_REPO_TOKEN).findById(body.id)).toEqual(body);
    } finally {
      await app.shutdown();
      app.assertCleanShutdown();
    }
  });

  it("enforces final provider override protection and feature disable/replace overrides", async () => {
    const bgFeature = defineFeature({
      name: "background-jobs",
      routes: {
        routes: {
          "GET /bg": () => ({ body: "bg", statusCode: 200 }),
        },
      },
    });

    const app = createTestApplication({
      features: [bgFeature],
    });
    app.disableFeature("background-jobs");

    try {
      const res = await app.inject("/bg");
      expect(res.statusCode).toBe(404);
    } finally {
      await app.shutdown();
    }

    const lockedApp = createTestApplication({
      providers: [
        defineProvider({
          final: true,
          provide: SECRET_TOKEN,
          useValue: "prod-secret",
        }) as ProviderDefinition,
      ],
    });
    lockedApp.overrideValue(SECRET_TOKEN, "tampered");

    await expect(lockedApp.initialize()).rejects.toThrow();
    expect(lockedApp.failure?.cause).toBeInstanceOf(ProviderOverrideError);
    await lockedApp.shutdown();
  });

  it("isolates parallel test applications and request-scoped containers", async () => {
    let reqCounter = 0;
    let disposedCount = 0;

    const appA = createTestApplication({
      providers: [
        defineProvider({
          dispose: () => {
            disposedCount += 1;
          },
          factory: () => {
            reqCounter += 1;
            return { id: `req-${String(reqCounter)}` };
          },
          provide: REQUEST_ID_TOKEN,
          scope: "request",
        }) as ProviderDefinition,
      ],
    });
    appA.get("/whoami", (ctx) => ctx.json({ app: "A" }));

    const appB = createTestApplication();
    appB.get("/whoami", (ctx) => ctx.json({ app: "B" }));

    await Promise.all([appA.initialize(), appB.initialize()]);

    try {
      const [resA, resB] = await Promise.all([appA.inject("/whoami"), appB.inject("/whoami")]);
      assertJsonResponse(resA, 200, { app: "A" });
      assertJsonResponse(resB, 200, { app: "B" });

      const scope1 = appA.createRequestScope();
      const scope2 = appA.createRequestScope();
      expect(scope1.get(REQUEST_ID_TOKEN).id).toBe("req-1");
      expect(scope1.get(REQUEST_ID_TOKEN).id).toBe("req-1");
      expect(scope2.get(REQUEST_ID_TOKEN).id).toBe("req-2");

      await scope1.dispose();
      await scope2.dispose();
      expect(disposedCount).toBe(2);
    } finally {
      await Promise.all([appA.shutdown(), appB.shutdown()]);
      assertCleanShutdown(appA);
      assertCleanShutdown(appB);
    }
  });

  it("supports live ephemeral HTTP sockets via TestApplication.listen and withTestServer", async () => {
    const leakDetector = createLeakDetector();

    await withTestApplication(
      {
        features: [createTasksFeature()],
        overrides: [overrideValue(CLOCK_TOKEN, { now: () => "2026-11-28T00:00:00.000Z" })],
      },
      async ({ app, client, url }) => {
        expect(app.address?.port).toBeGreaterThan(0);
        expect(url("/tasks")).toContain(`127.0.0.1:${String(app.address?.port)}`);

        const created = await client.post("/tasks", { json: { title: "Live socket task" } });
        assertJsonResponse(created, 201);
      },
      { listen: true },
    );

    const standardApp = createApplication();
    standardApp.get("/hello", (ctx) => ctx.json({ hello: "socket" }));

    await withTestServer(standardApp, async ({ address, client }) => {
      expect(address.port).toBeGreaterThan(0);
      const res = await client.get("/hello");
      assertJsonResponse(res, 200, { hello: "socket" });
    });

    leakDetector.assertNoLeaks();
  });

  it("shuts down cleanly even if test callback throws an error", async () => {
    let capturedApp: ReturnType<typeof createTestApplication> | undefined;

    await expect(
      withTestApplication(
        {
          routes: (r) => {
            r.get("/ok", (ctx) => ctx.text("ok"));
          },
        },
        ({ app }) => {
          capturedApp = app;
          throw new Error("simulated test failure");
        },
        { listen: true },
      ),
    ).rejects.toThrow("simulated test failure");

    expect(capturedApp?.state).toBe("stopped");
    expect(capturedApp?.address).toBeUndefined();
  });

  it("cleans up HTTP server if listen() is called after initialize()", async () => {
    const app = createTestApplication();
    app.get("/late-listen", (ctx) => ctx.text("ok"));

    await app.initialize();
    expect(app.address).toBeUndefined();

    const addr = await app.listen(0, "127.0.0.1");
    expect(addr.port).toBeGreaterThan(0);

    const res = await app.client.get("/late-listen");
    expect(res.statusCode).toBe(200);
    expect(res.text()).toBe("ok");

    await app.shutdown();
    app.assertCleanShutdown();
  });
});

describe("Adapter Conformance Suites (TEST-003)", () => {
  describe("NodeHttpServer conformance", () => {
    for (const testCase of getHttpAdapterContractCases((opts) => createNodeHttpServer(opts))) {
      it(testCase.name, () => testCase.run());
    }

    it("passes runHttpAdapterContractSuite aggregate report", async () => {
      const report = await runHttpAdapterContractSuite((opts) => createNodeHttpServer(opts));
      expect(report.failed).toBe(0);
      expect(report.passed).toBe(report.total);
      expect(report.total).toBeGreaterThanOrEqual(8);
    });
  });

  describe("MockDatabaseAdapter conformance", () => {
    for (const testCase of getDatabaseAdapterContractCases(() => createMockDatabaseAdapter(), {
      createFailingAdapter: () => createMockDatabaseAdapter({ shouldFailConnect: true }),
      expectedKind: "sql",
    })) {
      it(testCase.name, () => testCase.run());
    }

    it("passes runDatabaseAdapterContractSuite aggregate report", async () => {
      const report = await runDatabaseAdapterContractSuite(() => createMockDatabaseAdapter(), {
        createFailingAdapter: () => createMockDatabaseAdapter({ shouldFailConnect: true }),
        expectedKind: "sql",
      });
      expect(report.failed).toBe(0);
      expect(report.passed).toBe(report.total);
      expect(report.total).toBe(7);
    });
  });
});
