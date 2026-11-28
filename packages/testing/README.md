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
import { createToken, defineFeature, defineProvider } from "@rovixjs-internal/core";
import {
  assertCleanShutdown,
  assertJsonResponse,
  createFakeClock,
  withTestApplication,
} from "@rovixjs-internal/testing";

const CLOCK_TOKEN = createToken<{ now(): string }>("Clock");

const healthFeature = defineFeature({
  name: "health",
  providers: [
    defineProvider({
      provide: CLOCK_TOKEN,
      useValue: { now: () => new Date().toISOString() },
    }),
  ],
  context: (c) => ({ clock: c.get(CLOCK_TOKEN) }),
  routes: {
    routes: {
      "GET /health": (ctx) => ({
        body: JSON.stringify({ ok: true, timestamp: ctx.context.clock.now() }),
        headers: { "content-type": "application/json; charset=utf-8" },
        statusCode: 200,
      }),
    },
  },
});

const clock = createFakeClock(Date.UTC(2026, 10, 28, 12, 0, 0));

await withTestApplication(
  {
    features: [healthFeature],
    overrides: [
      {
        action: "replace",
        token: CLOCK_TOKEN,
        useValue: { now: () => clock.isoString() },
      },
    ],
  },
  async ({ client }) => {
    const res = await client.get("/health");
    assertJsonResponse(res, 200, {
      ok: true,
      timestamp: "2026-11-28T12:00:00.000Z",
    });
  },
);
```

### 2. Testing an Existing `createApplication()` Factory Over Real Sockets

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

### 3. Adapter Conformance Suites

```ts
import { createNodeHttpServer } from "@rovixjs-internal/node";
import {
  getHttpAdapterContractCases,
  getDatabaseAdapterContractCases,
  createMockDatabaseAdapter,
} from "@rovixjs-internal/testing";

const httpCases = getHttpAdapterContractCases((opts) => createNodeHttpServer(opts));
const dbCases = getDatabaseAdapterContractCases(() => createMockDatabaseAdapter());
```
