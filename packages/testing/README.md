# `@rovixjs-internal/testing`

Official RovixJS testing package (`PKG-027` / `TEST-001`) providing isolated test applications, socket-free request injection, live ephemeral-port test harnesses, typed DI overrides, deterministic fakes, resource/leak isolation checks, and adapter conformance suites.

## Design Principles

- **Zero third-party runtime dependencies**: Runner-agnostic — works identically with Vitest, `node:test`, or standalone `node:assert` scripts.
- **No second application model**: Built directly on `@rovixjs-internal/core`, `@rovixjs-internal/http`, `@rovixjs-internal/router`, `@rovixjs-internal/node`, and `@rovixjs-internal/database`.
- **Safe test isolation**: Every test application owns an isolated container, router, configuration snapshot, and cleanup lifecycle with zero shared global state.
- **Dual transport**: Dispatch requests in-memory via `app.inject()` / `app.client` without binding TCP sockets, or call `await app.listen()` (or `withTestServer`) to exercise real Node.js sockets on ephemeral port `0`.

## Quick Start

### 1. Isolated Test Application & Request Injection (Socket-Free)

```ts
import {
  createToken,
  defineFeature,
  defineProvider,
  type FeatureHandlerContext,
  type ProviderDefinition,
} from "@rovixjs-internal/core";
import type { NodeHttpRequest, RouteContext } from "@rovixjs-internal/node";
import {
  assertCleanShutdown,
  assertJsonResponse,
  createFakeClock,
  createTestApplication,
  overrideValue,
  withTestApplication,
} from "@rovixjs-internal/testing";

const CLOCK_TOKEN = createToken<{ now(): string }>("Clock");

interface HealthContext {
  readonly clock: { now(): string };
}

const healthFeature = defineFeature<HealthContext>({
  name: "health",
  providers: [
    defineProvider({
      provide: CLOCK_TOKEN,
      useValue: { now: () => new Date().toISOString() },
    }) as ProviderDefinition,
  ],
  context: (c) => ({ clock: c.get(CLOCK_TOKEN) }),
  routes: {
    routes: {
      "GET /health": (ctx: FeatureHandlerContext<HealthContext, RouteContext<NodeHttpRequest>>) =>
        ctx.json({ ok: true, timestamp: ctx.context.clock.now() }),
    },
  },
});

const clock = createFakeClock(Date.UTC(2026, 10, 28, 12, 0, 0));

await withTestApplication(
  {
    features: [healthFeature],
    overrides: [overrideValue(CLOCK_TOKEN, { now: () => clock.isoString() })],
  },
  async ({ client }) => {
    const res = await client.get("/health");
    assertJsonResponse(res, 200, {
      ok: true,
      timestamp: "2026-11-28T12:00:00.000Z",
    });
  },
);

// Manual lifecycle check with assertCleanShutdown
const manualApp = createTestApplication({ features: [healthFeature] });
await manualApp.initialize();
await manualApp.shutdown();
assertCleanShutdown(manualApp);
```

### 2. Class Controller & DI Override Parity

```ts
import {
  createToken,
  defineFeature,
  defineProvider,
  type ProviderDefinition,
} from "@rovixjs-internal/core";
import type { NodeHttpRequest, RouteContext } from "@rovixjs-internal/node";
import { assertJsonResponse, overrideClass, withTestApplication } from "@rovixjs-internal/testing";

interface Greeter {
  greet(name: string): string;
}

const GREETER_TOKEN = createToken<Greeter>("Greeter");

class DefaultGreeter implements Greeter {
  greet(name: string): string {
    return `Hello, ${name}!`;
  }
}

class FakeGreeter implements Greeter {
  greet(name: string): string {
    return `Test hello, ${name}!`;
  }
}

class GreetingController {
  static readonly inject = [GREETER_TOKEN] as const;
  private readonly greeter: Greeter;

  constructor(greeter: Greeter) {
    this.greeter = greeter;
  }

  show(ctx: RouteContext<NodeHttpRequest>) {
    return ctx.json({ message: this.greeter.greet(ctx.getParam("name") ?? "world") });
  }
}

const greetingFeature = defineFeature({
  name: "greetings",
  providers: [
    defineProvider({ provide: GREETER_TOKEN, useClass: DefaultGreeter }) as ProviderDefinition,
    defineProvider({
      provide: GreetingController,
      useClass: GreetingController as never,
      inject: [GREETER_TOKEN],
    }) as ProviderDefinition,
  ],
  routes: {
    controller: GreetingController as never,
    prefix: "/greetings",
    routes: { "GET /:name": "show" },
  },
});

await withTestApplication(
  {
    features: [greetingFeature],
    overrides: [overrideClass(GREETER_TOKEN, FakeGreeter)],
  },
  async ({ client }) => {
    const res = await client.get("/greetings/Rovix");
    assertJsonResponse(res, 200, { message: "Test hello, Rovix!" });
  },
);
```

### 3. Testing an Existing `createApplication()` Factory Over Real Sockets

```ts
import { createApplication } from "@rovixjs-internal/node";
import { assertJsonResponse, withTestServer } from "@rovixjs-internal/testing";

const app = createApplication();
app.get("/ping", (ctx) => ctx.json({ pong: true }));

await withTestServer(app, async ({ client }) => {
  const res = await client.get("/ping");
  assertJsonResponse(res, 200, { pong: true });
});
```

### 4. Adapter Conformance Suites

```ts
import { createNodeHttpServer } from "@rovixjs-internal/node";
import {
  createMockDatabaseAdapter,
  runDatabaseAdapterContractSuite,
  runHttpAdapterContractSuite,
} from "@rovixjs-internal/testing";

const httpReport = await runHttpAdapterContractSuite((opts) =>
  createNodeHttpServer({
    handler: opts.handler,
    ...(opts.host !== undefined ? { host: opts.host } : {}),
    ...(opts.port !== undefined ? { port: opts.port } : {}),
    ...(opts.handleRequestError !== undefined
      ? { handleRequestError: opts.handleRequestError }
      : {}),
  }),
);

const dbReport = await runDatabaseAdapterContractSuite(() => createMockDatabaseAdapter(), {
  createFailingAdapter: () => createMockDatabaseAdapter({ shouldFailConnect: true }),
  expectedKind: "sql",
});

console.log({
  httpPassed: `${String(httpReport.passed)}/${String(httpReport.total)}`,
  dbPassed: `${String(dbReport.passed)}/${String(dbReport.total)}`,
});
```

---

## Exported API Summary

- **Application & Lifecycle Harnesses**: `createTestApplication`, `withTestApplication`, `withTestServer`.
- **Request Injection & Client**: `createTestRequest`, `createTestResponse`, `injectRequest`, `createTestClient`.
- **Fakes & Typed Overrides**: `createFakeClock`, `createTestLogger`, `overrideValue`, `overrideClass`, `overrideFactory`, `disableFeature`, `replaceFeature`, `createMockDatabaseAdapter`.
- **Assertions & Isolation**: `assertHttpStatus`, `assertJsonResponse`, `assertProblemDetails`, `assertRouteRegistered`, `assertCleanShutdown`, `createResourceTracker`, `createLeakDetector`.
- **Conformance Suites**: `getHttpAdapterContractCases`, `runHttpAdapterContractSuite`, `getDatabaseAdapterContractCases`, `runDatabaseAdapterContractSuite`.

---

## Troubleshooting

| Symptom                                         | Cause                                             | Solution                                                                                                                 |
| :---------------------------------------------- | :------------------------------------------------ | :----------------------------------------------------------------------------------------------------------------------- |
| `TestLifecycleError` from `withTestApplication` | Route registration attempted after `initialize()` | Register routes via `options.routes` / `features` / `controllers`, or use `createTestApplication` before `initialize()`. |
| `ProviderOverrideError` on `overrideValue`      | Target provider marked `final: true`              | Respect security-critical `final` providers or test against a dedicated test feature.                                    |

---

## Full Guides

- [Testing RovixJS Applications](../../docs/guides/testing.md)
- [Dependency Injection and Features](../../docs/guides/dependency-injection-and-features.md)
