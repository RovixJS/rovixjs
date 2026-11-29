# Testing RovixJS Applications

## 1. Introduction

**RovixJS** requires zero decorators or container hacks to test cleanly. Because architecture layers are cleanly separated, you can choose the exact isolation tier each test needs:

1. **Pure unit tests**: Instantiate service classes or validator functions directly with plain TypeScript doubles.
2. **DI & feature integration tests**: Boot Core or Node apps using `overrides` (`{ action: "replace", token, ... }`) without mutating production definitions.
3. **In-memory router dispatch tests**: Invoke `router.handle(request)` cleanly without opening TCP sockets.
4. **Live HTTP socket integration tests**: Bind an ephemeral OS port (`await app.listen(0, "127.0.0.1")`), call real `fetch()`, verify database/trace side effects with `createMockDatabaseAdapter` and `InMemorySpanExporter`, and tear down with `await app.shutdown()`.

---

## 2. Testing Strategies by Layer

| Layer Under Test              | Recommended Harness                                                    | Network Socket? |
| :---------------------------- | :--------------------------------------------------------------------- | :-------------- |
| Services, sanitizers          | Direct `new MyService(...)` or pure function call                      | No              |
| Core DI, features, config     | Core `createApplication` + `initialize()` + `overrides` + `shutdown()` | No              |
| Router paths, 405, validation | `createRouter((r) => ...)` + `router.handle(mockHttpRequest)`          | No              |
| Full HTTP API + body/auth     | Node `createApplication` + `listen(0, "127.0.0.1")` + `fetch()`        | Yes (ephemeral) |
| Database repos / health       | `createMockDatabaseAdapter` + `createDatabaseHealthChecker`            | No              |
| Tracing & spans               | `createObservabilityManager({ spanExporters: [inMemoryExporter] })`    | Optional        |

---

## 3. Quick Start: Ephemeral HTTP Test Helper

**File:** `tests/health-endpoint.test.ts`

```ts
import assert from "node:assert/strict";
import { createApplication } from "@rovixjs-internal/node";

const app = createApplication();
app.get("/health", (ctx) => ctx.json({ ok: true }));

const addr = await app.listen(0, "127.0.0.1");
try {
  const response = await fetch(`http://${addr.host}:${String(addr.port)}/health`);
  assert.equal(response.status, 200);
  const body = (await response.json()) as { ok: boolean };
  assert.equal(body.ok, true);
} finally {
  await app.shutdown();
}
```

Passing port `0` asks the operating system for an unused ephemeral port, preventing test failures when running suites in parallel.

---

## 4. Practical Testing Patterns

### 4.1 Pure Unit Testing Constructor-Injected Services

Because `static readonly inject` has zero runtime reflection hooks, instantiate any class service directly in tests:

**File:** `src/orders.service.ts`

```ts
import { createToken } from "@rovixjs-internal/core";

export interface PaymentClient {
  charge(amount: number): Promise<boolean>;
}

export const PAYMENT_TOKEN = createToken<PaymentClient>("PaymentClient");

export class OrdersService {
  static readonly inject = [PAYMENT_TOKEN] as const;
  private readonly payments: PaymentClient;

  constructor(payments: PaymentClient) {
    this.payments = payments;
  }

  async submit(amount: number): Promise<{ readonly approved: boolean }> {
    if (amount <= 0) {
      return { approved: false };
    }
    const approved = await this.payments.charge(amount);
    return { approved };
  }
}
```

Test it directly with an inline stub—zero DI setup required:

**File:** `src/orders.unit.test.ts`

```ts
import assert from "node:assert/strict";
import { OrdersService } from "./orders.service.js";

const service = new OrdersService({
  charge: async () => true,
});

assert.deepEqual(await service.submit(0), { approved: false });
assert.deepEqual(await service.submit(50), { approved: true });
```

### 4.2 Swapping Providers with `overrides`

**File:** `src/orders.overrides.test.ts`

```ts
import {
  createApplication,
  createToken,
  defineFeature,
  defineProvider,
  type ProviderDefinition,
} from "@rovixjs-internal/core";
import { OrdersService, PAYMENT_TOKEN } from "./orders.service.js";

const ORDERS_SERVICE_TOKEN = createToken<OrdersService>("OrdersService");

const ordersFeature = defineFeature({
  name: "orders",
  providers: [
    defineProvider({
      provide: PAYMENT_TOKEN,
      useValue: { charge: async () => true },
    }) as ProviderDefinition,
    defineProvider({
      provide: ORDERS_SERVICE_TOKEN,
      useClass: OrdersService,
      inject: [PAYMENT_TOKEN],
    }) as ProviderDefinition,
  ],
  exports: [ORDERS_SERVICE_TOKEN],
});

const testApp = createApplication({
  configuration: { input: {}, validate: (v) => v },
  features: [ordersFeature],
  overrides: [
    {
      action: "replace",
      token: PAYMENT_TOKEN,
      useValue: { charge: async () => false },
    },
  ],
});

await testApp.initialize();
console.log(await testApp.container?.get(ORDERS_SERVICE_TOKEN).submit(50)); // { approved: false }
await testApp.shutdown();
```

You can also disable entire background features in tests with `{ action: "disable", feature: "metrics-cron" }`.

### 4.3 Testing HTTP Body & Router Pipelines Socket-Free

**File:** `src/test-router-helper.ts`

```ts
import type { HttpRequest } from "@rovixjs-internal/http";
import { createRouter } from "@rovixjs-internal/router";

export function buildRequest(method: string, url: string, jsonPayload?: unknown): HttpRequest {
  const bytes =
    jsonPayload === undefined ? undefined : Buffer.from(JSON.stringify(jsonPayload), "utf8");

  return {
    body: (async function* () {
      if (bytes !== undefined) {
        yield bytes;
      }
    })(),
    headers: jsonPayload === undefined ? {} : { "content-type": "application/json" },
    method,
    signal: new AbortController().signal,
    url,
  };
}

const router = createRouter((routes) => {
  routes.post("/echo", async (ctx) => ctx.json({ received: await ctx.readJson() }, 201));
});

const res = await router.handle(buildRequest("POST", "/echo", { hello: "test" }));
console.log(res.statusCode, res.body);
```

---

## 5. Hands-on Practice

### Exercise 1 (Beginner): Test Rollback When Config Validation Fails

- **Objective**: Assert Core `createApplication` enters `"failed"` and rejects startup on bad input.
- **Requirements**: Pass invalid configuration `{ port: "bad" }` to a validation check throwing an `Error`, call `await app.initialize()`, assert `ApplicationInitializationError` is thrown and `app.state === "failed"`.

### Exercise 2 (Intermediate): Verify Spans & Mock DB Failure Modes

- **Objective**: Verify telemetry recording and optional DB degraded boot together.
- **Requirements**: Combine `createMockDatabaseAdapter({ shouldFailPing: true })` and `InMemorySpanExporter`, trigger `GET /health`, and assert `health` reports `"unhealthy"` while `InMemorySpanExporter.getFinishedSpans().length >= 1`.

<details>
<summary>Solutions for Exercises 1 and 2</summary>

**Solution 1 (`src/exercises/ex1-config-failure.test.ts`):**

```ts
import assert from "node:assert/strict";
import { ApplicationInitializationError, createApplication } from "@rovixjs-internal/core";

const app = createApplication({
  configuration: {
    input: { port: "bad" },
    validate(raw) {
      const port = (raw as { port?: unknown }).port;
      if (typeof port !== "number") {
        throw new Error("port must be numeric");
      }
      return { port };
    },
  },
});

await assert.rejects(() => app.initialize(), ApplicationInitializationError);
assert.equal(app.state, "failed");
```

**Solution 2 (`src/exercises/ex2-db-spans.test.ts`):**

```ts
import assert from "node:assert/strict";
import { createDatabaseHealthCheck, createMockDatabaseAdapter } from "@rovixjs-internal/database";
import type { HttpRequest } from "@rovixjs-internal/http";
import { createApplication } from "@rovixjs-internal/node";
import {
  InMemorySpanExporter,
  createObservabilityManager,
  observability,
} from "@rovixjs-internal/observability";

const adapter = createMockDatabaseAdapter({ name: "test-db", shouldFailPing: true });
const conn = await adapter.connect({});
const exporter = new InMemorySpanExporter();
const manager = createObservabilityManager({ serviceName: "test-svc", spanExporters: [exporter] });

const app = createApplication({
  observability: observability<{ readonly request: HttpRequest }>(manager),
});
app.get("/health", async (ctx) => {
  const status = await createDatabaseHealthCheck(conn).check();
  return ctx.json(status, status.status === "healthy" ? 200 : 503);
});

const addr = await app.listen(0, "127.0.0.1");
try {
  const res = await fetch(`http://${addr.host}:${String(addr.port)}/health`);
  assert.equal(res.status, 503);
  assert.ok(exporter.getFinishedSpans().length >= 1);
} finally {
  await conn.close();
  await app.shutdown();
  await manager.shutdown();
}
```

</details>

---

## 6. Mini Project Tutorial: Tested Task API Suite

### 1. Project Objective

Build a Task API module with full validation and HTTP status codes (`201`, `200`, `400`, `404`), plus an automated test harness testing the service, provider override, and real HTTP endpoints.

### 2. Directory Structure

```text
tested-tasks/
├── src/
│   └── app.ts
└── tests/
    └── tasks.test.ts
```

### 3. Complete Source Code

**File:** `src/app.ts`

```ts
import {
  createToken,
  defineFeature,
  defineProvider,
  type ApplicationOverride,
  type FeatureHandlerContext,
  type ProviderDefinition,
} from "@rovixjs-internal/core";
import {
  NotFoundError,
  createApplication,
  type NodeHttpRequest,
  type RouteContext,
} from "@rovixjs-internal/node";
import {
  createValidationMiddleware,
  getValidatedData,
  type ValidatedRequestData,
  type ValidationSchema,
} from "@rovixjs-internal/validation";

export interface Task {
  readonly id: string;
  readonly title: string;
  readonly createdAt: string;
}

export interface Clock {
  now(): string;
}

export const CLOCK_TOKEN = createToken<Clock>("Clock");

export class TaskService {
  static readonly inject = [CLOCK_TOKEN] as const;
  readonly #tasks = new Map<string, Task>();
  private readonly clock: Clock;

  constructor(clock: Clock) {
    this.clock = clock;
  }

  create(title: string): Task {
    const task: Task = {
      createdAt: this.clock.now(),
      id: `task-${String(this.#tasks.size + 1)}`,
      title,
    };
    this.#tasks.set(task.id, task);
    return task;
  }

  get(id: string): Task {
    const found = this.#tasks.get(id);
    if (found === undefined) {
      throw new NotFoundError(`Task "${id}" not found.`);
    }
    return found;
  }
}

export const TASK_SERVICE_TOKEN = createToken<TaskService>("TaskService");

const createTaskSchema: ValidationSchema<unknown, { readonly title: string }> = {
  validate(raw) {
    const title =
      typeof raw === "object" &&
      raw !== null &&
      typeof (raw as Record<string, unknown>)["title"] === "string"
        ? ((raw as Record<string, unknown>)["title"] as string).trim()
        : "";
    if (title.length < 3) {
      return { success: false, issues: [{ path: ["title"], message: "Minimum 3 chars." }] };
    }
    return { success: true, data: { title } };
  },
};

export const tasksFeature = defineFeature<{ readonly tasks: TaskService }>({
  name: "tasks",
  providers: [
    defineProvider({
      provide: CLOCK_TOKEN,
      useValue: { now: () => new Date().toISOString() },
    }) as ProviderDefinition,
    defineProvider({
      provide: TASK_SERVICE_TOKEN,
      useClass: TaskService,
      inject: [CLOCK_TOKEN],
    }) as ProviderDefinition,
  ],
  context: (c) => ({ tasks: c.get(TASK_SERVICE_TOKEN) }),
  routes: {
    routes: {
      "POST /tasks": {
        middleware: [createValidationMiddleware({ body: createTaskSchema })],
        handler: (
          ctx: FeatureHandlerContext<
            { readonly tasks: TaskService },
            RouteContext<NodeHttpRequest>
          >,
        ) => {
          const { body } = getValidatedData<ValidatedRequestData<{ readonly title: string }>>(ctx);
          return ctx.json(ctx.context.tasks.create(body.title), 201);
        },
      },
      "GET /tasks/:id": (
        ctx: FeatureHandlerContext<{ readonly tasks: TaskService }, RouteContext<NodeHttpRequest>>,
      ) => {
        return ctx.json(ctx.context.tasks.get(ctx.getParam("id") ?? ""));
      },
    },
  },
});

export function buildTasksApp(overrides: readonly ApplicationOverride[] = []) {
  return createApplication({
    bodyParser: true,
    features: [tasksFeature],
    overrides,
  });
}
```

**File:** `tests/tasks.test.ts`

```ts
import assert from "node:assert/strict";

import { CLOCK_TOKEN, TaskService, buildTasksApp, type Task } from "../src/app.js";

// 1. Pure service test
const svc = new TaskService({ now: () => "2026-01-01T00:00:00.000Z" });
assert.equal(svc.create("Write tests").createdAt, "2026-01-01T00:00:00.000Z");

// 2. Full HTTP integration test with deterministic Clock override
const app = buildTasksApp([
  {
    action: "replace",
    token: CLOCK_TOKEN,
    useValue: { now: () => "2026-11-25T12:00:00.000Z" },
  },
]);

const addr = await app.listen(0, "127.0.0.1");
const baseUrl = `http://${addr.host}:${String(addr.port)}`;

try {
  const bad = await fetch(`${baseUrl}/tasks`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ title: "No" }),
  });
  assert.equal(bad.status, 400);

  const created = await fetch(`${baseUrl}/tasks`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ title: "Deploy service" }),
  });
  assert.equal(created.status, 201);
  const task = (await created.json()) as Task;
  assert.equal(task.createdAt, "2026-11-25T12:00:00.000Z");

  const fetched = await fetch(`${baseUrl}/tasks/${task.id}`);
  assert.equal(fetched.status, 200);

  const missing = await fetch(`${baseUrl}/tasks/unknown`);
  assert.equal(missing.status, 404);
} finally {
  await app.shutdown();
}

console.log("All Task API unit and HTTP tests passed.");
```

---

## 7. Official Testing Package (`@rovixjs-internal/testing`)

For reusable test harnesses, socket-free request injection across full feature/DI applications, typed override helpers, leak/cleanup verification, and adapter conformance suites, use `@rovixjs-internal/testing`:

- `createTestApplication(options)` & `withTestApplication(options, fn)` — Boots an isolated RovixJS application (Core DI, features, controllers, `bodyParser`, `observability`, RFC 7807 error boundary) without binding a TCP port until `.listen()` is called.
- `withTestServer(app, fn)` — Runs an existing `createApplication()` instance on ephemeral port `0` (`127.0.0.1`) and guarantees `shutdown()` + clean state assertions in `finally`.
- `injectRequest(target, options)` & `createTestClient(target)` — Dispatches `createTestRequest` inputs into handlers, routers, or applications and wraps responses with `.json()`, `.text()`, `.bytes()`, `.problem()`, and `.headerText()`.
- `createFakeClock()` & `createTestLogger()` — Deterministic injectable clock and in-memory `CoreLogger` capture without global monkey-patching.
- `overrideValue()`, `overrideClass()`, `overrideFactory()`, `disableFeature()`, `replaceFeature()` — Type-safe DI and feature overrides.
- `createResourceTracker()`, `createLeakDetector()`, & assertion helpers (`assertHttpStatus`, `assertJsonResponse`, `assertProblemDetails`, `assertRouteRegistered`, `assertCleanShutdown`).
- `getHttpAdapterContractCases()` & `getDatabaseAdapterContractCases()` — Runner-agnostic conformance suites for HTTP and Database adapters.

**File:** `tests/testing-package.example.ts`

```ts
import assert from "node:assert/strict";

import {
  createToken,
  defineFeature,
  defineProvider,
  type ProviderDefinition,
} from "@rovixjs-internal/core";
import type { NodeHttpRequest, RouteContext } from "@rovixjs-internal/node";
import {
  assertJsonResponse,
  createFakeClock,
  createLeakDetector,
  createTestLogger,
  overrideValue,
  withTestApplication,
} from "@rovixjs-internal/testing";

const CLOCK_TOKEN = createToken<{ now(): string }>("Clock");

class AuditController {
  static readonly inject = [CLOCK_TOKEN] as const;
  private readonly clock: { now(): string };

  constructor(clock: { now(): string }) {
    this.clock = clock;
  }

  status(ctx: RouteContext<NodeHttpRequest>) {
    return ctx.json({ ok: true, at: this.clock.now() });
  }
}

const auditFeature = defineFeature({
  name: "audit",
  providers: [
    defineProvider({
      provide: CLOCK_TOKEN,
      useValue: { now: () => new Date().toISOString() },
    }) as ProviderDefinition,
    defineProvider({
      provide: AuditController,
      useClass: AuditController as never,
      inject: [CLOCK_TOKEN],
    }) as ProviderDefinition,
  ],
  routes: {
    controller: AuditController as never,
    prefix: "/audit",
    routes: { "GET /status": "status" },
  },
});

const leakDetector = createLeakDetector();
const clock = createFakeClock(Date.UTC(2026, 10, 28, 12, 0, 0));
const logger = createTestLogger();

await withTestApplication(
  {
    features: [auditFeature],
    logger,
    overrides: [overrideValue(CLOCK_TOKEN, { now: () => clock.isoString() })],
  },
  async ({ client }) => {
    const res = await client.get("/audit/status");
    assertJsonResponse(res, 200, { ok: true, at: "2026-11-28T12:00:00.000Z" });
  },
);

assert.ok(logger.entries.length > 0);
leakDetector.assertNoLeaks();
```

See the [`@rovixjs-internal/testing` README](../../packages/testing/README.md) for complete examples.

---

## 8. Common Mistakes and Troubleshooting

| Symptom                                             | Likely Cause                                                        | Solution                                                                                      |
| :-------------------------------------------------- | :------------------------------------------------------------------ | :-------------------------------------------------------------------------------------------- |
| `EADDRINUSE` during concurrent test runs            | Hardcoded `app.listen(3000)` in multiple test files                 | Always pass `app.listen(0, "127.0.0.1")` for OS-assigned free ports.                          |
| Test runner hangs after tests pass                  | Forgot `await app.shutdown()` or left `MemoryRateLimitStore` open   | Always wrap `listen()` in `try { ... } finally { await app.shutdown(); }`.                    |
| Feature routes return 404 on bare `app.handle(req)` | `app.handle()` before `app.listen()` has not run `app.initialize()` | Use `app.listen(0)` for full-app feature tests or `createRouter` for socket-free route tests. |

---

## 9. Related Documentation

- **Framework Test Philosophy**: [Architecture Testing Spec](../architecture/testing.md)
- **Dependency Overrides**: [Dependency Injection and Features](./dependency-injection-and-features.md)
- **Mock DB Helpers**: [Database Integration](./database.md)
