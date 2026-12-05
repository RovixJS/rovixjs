# Getting Started with RovixJS

## 1. Introduction

**RovixJS** is a strict TypeScript backend framework designed directly for **Node.js**. Instead of hiding HTTP and lifecycle mechanics behind decorators (`@Controller`, `@Injectable`) or runtime reflection (`reflect-metadata`), RovixJS precompiles your routes and dependency graph at startup and exposes clean functional and class-based APIs over standard Node.js streams.

Use this guide when you are:

- Creating your first HTTP server in RovixJS.
- Learning how requests, routes, responses, and shutdown work together.
- Deciding between starting with the CLI wizard (`rovixjs`) or assembling a server manually from workspace packages.

> [!NOTE]
> **Workspace Package Imports**: In the RovixJS monorepo, runtime packages are scoped as `@rovixjs/*` (for example `@rovixjs/node`). Every file path and example in this guide compiles directly against the workspace packages.

---

## 2. Core Concepts

A RovixJS HTTP service connects three layers cleanly:

```text
  Node.js Socket (IncomingMessage / ServerResponse)
         │
         ▼
  @rovixjs/node   ──  Normalizes HTTP requests, manages listen/close, catches errors as RFC 7807 JSON
         │
         ▼
  @rovixjs/router ──  Matches routes in a precompiled radix trie and builds frozen RouteContext
         │
         ▼
  Your Handler / Feature   ──  Reads params/query/body and returns HttpResponse (ctx.json, ctx.text, etc.)
```

Key beginner takeaways:

1. **Handlers return `HttpResponse` objects**: Rather than mutating an Express `res` object with `res.send()`, you return `ctx.json(...)`, `ctx.text(...)`, or `HttpResponse.json(...)`.
2. **Lifecycles are explicit**: Calling `await app.listen(port, host)` initializes configuration, compiles routes, and starts the socket server. Calling `await app.shutdown()` drains connections and closes resources cleanly.
3. **Zero magic globals**: All state belongs to the `app` instance returned by `createApplication()`.

---

## 3. Quick Start

The fastest way to run a RovixJS server is via `createApplication` (an alias of `createNodeHttpApplication`) from `@rovixjs/node`.

**File:** `src/quick-start.ts`

```ts
import { createApplication } from "@rovixjs/node";

const app = createApplication({
  bodyParser: true,
});

app.get("/hello", (ctx) => {
  return ctx.json({
    framework: "RovixJS",
    message: "Hello from your first RovixJS endpoint!",
  });
});

app.get("/users/:id", (ctx) => {
  const userId = ctx.getParam("id");
  const role = ctx.getQuery("role") ?? "member";
  return ctx.json({ userId, role });
});

const address = await app.listen(3000, "127.0.0.1");
console.log(`Server running at http://${address.host}:${String(address.port)}`);
```

### Run & Verify

Compile with TypeScript (NodeNext ESM) and execute with Node.js:

```sh
npx tsc --module NodeNext --moduleResolution NodeNext --target ES2022 src/quick-start.ts
node src/quick-start.js
```

In a second terminal, query both routes:

```sh
curl -s http://127.0.0.1:3000/hello
curl -s "http://127.0.0.1:3000/users/42?role=admin"
```

### Expected Output

```text
{"framework":"RovixJS","message":"Hello from your first RovixJS endpoint!"}
{"userId":"42","role":"admin"}
```

### Pure JavaScript (Node.js ESM `.mjs`) Quick Start

RovixJS builds cleanly for plain Node.js ESM JavaScript without a TypeScript compiler step (`VISION-006`):

**File:** `src/quick-start.mjs`

```js
import assert from "node:assert/strict";
import { createApplication } from "@rovixjs/node";

const app = createApplication({ bodyParser: true });

app.get("/hello", (ctx) => ctx.json({ runtime: "javascript-esm", ok: true }));

const addr = await app.listen(0, "127.0.0.1");
try {
  const res = await fetch(`http://${addr.host}:${String(addr.port)}/hello`);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { runtime: "javascript-esm", ok: true });
} finally {
  await app.shutdown();
}
```

---

### Minimal Zero-Boilerplate Entry with `createApp` (`@rovixjs/node`)

When you want automatic security headers, centralized RFC 7807 error redaction, body parsing, observability, feature DI route mounting, and signal-safe shutdown without assembling internal middleware manually, use `createApp`:

**File:** `src/minimal-create-app.ts`

```ts
import { createApp, defineFeature } from "@rovixjs/node";

const healthFeature = defineFeature({
  name: "health",
  routes(routes) {
    routes.get("/health/live", (ctx) => ctx.json({ status: "ok" }));
  },
});

export function buildApp() {
  return createApp({
    features: [healthFeature],
    host: "127.0.0.1",
    port: 0,
  });
}
```

## 4. Function and Application Entry Reference

Two functions share the name `createApplication` in RovixJS—choosing the right package is important:

| Package         | Exported Function                                 | Starts HTTP Server? | Configuration Required? |
| :-------------- | :------------------------------------------------ | :------------------ | :---------------------- |
| `@rovixjs/node` | `createApplication` (`createNodeHttpApplication`) | **Yes** (`listen`)  | No (defaults provided)  |
| `@rovixjs/core` | `createApplication`                               | No (engine-free)    | **Yes**                 |

For web APIs, import `createApplication` from `@rovixjs/node`.

### `createApplication` (from `@rovixjs/node`)

Creates a Node.js HTTP application combining Core lifecycle/DI ownership, precompiled routing, RFC 7807 error handling, and graceful socket drain.

```ts
export function createNodeHttpApplication<T = unknown>(
  options?: NodeHttpApplicationOptions<T>,
): NodeHttpApplication<T>;
```

- **Key Options**:
  - `bodyParser` (`boolean | BodyParserOptions`, default: `false`): Enables lazy caching body parsing middleware globally when set to `true` or an options object.
  - `configuration` (`ConfigurationDefinition<T>`, optional): Validated configuration snapshot schema (defaults to an empty object configuration).
  - `features` (`readonly FeatureDefinition[]`, optional): Feature modules providing scoped DI services and feature routes.
  - `providers` (`readonly (ClassConstructor | ProviderDefinition)[]`, optional): Top-level DI providers.
  - `observability` (`RouteMiddleware | HttpMiddleware`, optional): Telemetry middleware returned by `observability()` from `@rovixjs/observability`.
  - `shutdownTimeoutMs` (`number`, default: `10_000`): Graceful shutdown deadline in milliseconds.
- **Returns**: Frozen `NodeHttpApplication<T>` instance exposing fluent route registration (`get`, `post`, `put`, `patch`, `delete`, `group`, `use`, `controller`), lifecycle methods (`initialize`, `listen`, `shutdown`, `close`), and in-memory request dispatch (`handle`).

---

## 5. Practical Examples

### Example 1: Reading Route Params, Query Strings, and JSON Bodies

**File:** `src/echo-app.ts`

```ts
import { BadRequestError, createApplication } from "@rovixjs/node";

interface GreetingInput {
  readonly name?: unknown;
  readonly uppercase?: unknown;
}

export function buildEchoApp() {
  const app = createApplication({ bodyParser: true });

  app.post("/api/echo/:channel", async (ctx) => {
    const channel = ctx.getParam("channel") ?? "general";
    const format = ctx.getQuery("format") ?? "json";
    const payload = await ctx.readJson<GreetingInput>();

    if (typeof payload?.name !== "string" || payload.name.trim().length === 0) {
      throw new BadRequestError("Field 'name' must be a non-empty string.");
    }

    const rawGreeting = `Hello, ${payload.name.trim()} on #${channel}!`;
    const message = payload.uppercase === true ? rawGreeting.toUpperCase() : rawGreeting;

    if (format === "text") {
      return ctx.text(message, 200);
    }

    return ctx.json({ channel, message }, 201);
  });

  return app;
}
```

Throwing `BadRequestError` is automatically caught by `@rovixjs/node`'s default `createHttpErrorHandler` and formatted as RFC 7807 `application/problem+json` with status `400`.

### Example 2: Scaffolding a New Project with `rovixjs`

If you want a complete directory layout, `tsconfig.json`, tests, and observability wired upfront, scaffold a starter project with the zero-dependency generator:

```sh
npx rovixjs@latest my-service --starter minimal --yes
```

See the [CLI & Project Generator Guide](../architecture/cli.md) for interactive prompts, Drizzle/Prisma/Mongoose starters, and `rovix generate` commands.

---

## 6. Hands-on Practice

Complete these exercises before opening the solutions.

### Exercise 1 (Beginner): Status & Uptime Endpoint

- **Objective**: Create an application exposing `GET /status` and `GET /ping`.
- **Requirements**:
  1. `GET /ping` returns plain text `"pong"` with HTTP `200` via `ctx.text(...)`.
  2. `GET /status` returns JSON `{ service: "starter-api", status: "healthy" }` with header `x-service-mode: learning`.
- **Suggested File**: `src/exercises/ex1-status.ts`
- **Verification**: Start on ephemeral port `0` (`await app.listen(0, "127.0.0.1")`), call `fetch`, assert body & header, then call `await app.shutdown()`.

### Exercise 2 (Intermediate): In-Memory Note Lookup with 404 Errors

- **Objective**: Build `GET /notes/:id` returning a note or throwing `NotFoundError`.
- **Requirements**:
  1. Store at least two hardcoded notes in a `Map<string, { id: string; title: string }>`.
  2. Look up `ctx.getParam("id")`.
  3. Throw `new NotFoundError(\`Note "\${id}" was not found.\`)` when absent.
  4. Test both existing and missing IDs via `app.handle(...)` or `fetch`.

<details>
<summary>Solutions for Exercises 1 and 2</summary>

**Solution 1 (`src/exercises/ex1-status.ts`):**

```ts
import { createApplication } from "@rovixjs/node";

const app = createApplication();

app.get("/ping", (ctx) => ctx.text("pong"));

app.get("/status", (ctx) =>
  ctx.json(
    { service: "starter-api", status: "healthy" },
    { statusCode: 200, headers: { "x-service-mode": "learning" } },
  ),
);

const address = await app.listen(0, "127.0.0.1");
const baseUrl = `http://${address.host}:${String(address.port)}`;
const pingRes = await fetch(`${baseUrl}/ping`);
const statusRes = await fetch(`${baseUrl}/status`);

console.log(pingRes.status, await pingRes.text());
console.log(statusRes.headers.get("x-service-mode"), await statusRes.json());

await app.shutdown();
```

**Solution 2 (`src/exercises/ex2-notes.ts`):**

```ts
import { NotFoundError, createApplication } from "@rovixjs/node";

const notes = new Map([
  ["1", { id: "1", title: "Read Getting Started" }],
  ["2", { id: "2", title: "Build Greeting API" }],
]);

const app = createApplication();

app.get("/notes/:id", (ctx) => {
  const id = ctx.getParam("id") ?? "";
  const note = notes.get(id);
  if (note === undefined) {
    throw new NotFoundError(`Note "${id}" was not found.`);
  }
  return ctx.json(note);
});

const address = await app.listen(0, "127.0.0.1");
const baseUrl = `http://${address.host}:${String(address.port)}`;
console.log("Found:", (await fetch(`${baseUrl}/notes/1`)).status);
console.log("Missing:", (await fetch(`${baseUrl}/notes/999`)).status);
await app.shutdown();
```

</details>

---

## 7. Mini Project Tutorial: Greeting and Health API

### 1. Project Objective

Build a small, self-contained HTTP API supporting:

- `GET /health` — Service health probe returning uptime and state.
- `GET /greet/:name` — Personalized greeting with optional `?tone=formal|casual` query parameter.
- `POST /greet` — JSON greeting creator validating `name` and returning `201 Created`.
- Clean startup and graceful shutdown on an explicit host/port.

### 2. Requirements & Setup

- Node.js 20+ and TypeScript 5+
- Dependencies: `@rovixjs/node` (or run directly inside the RovixJS monorepo)

### 3. Directory Structure

```text
greeting-api/
└── src/
    ├── greeting.routes.ts
    └── main.ts
```

### 4. File-by-File Implementation

**File:** `src/greeting.routes.ts`

```ts
import { BadRequestError, type RouteRegistry } from "@rovixjs/node";

interface CreateGreetingPayload {
  readonly name?: unknown;
  readonly language?: unknown;
}

const greetingsByLanguage: Readonly<Record<string, string>> = Object.freeze({
  en: "Hello",
  es: "Hola",
  fr: "Bonjour",
});

export function registerGreetingRoutes(routes: RouteRegistry): void {
  routes.get("/health", (ctx) => {
    return ctx.json({
      service: "greeting-api",
      status: "ok",
    });
  });

  routes.get("/greet/:name", (ctx) => {
    const name = ctx.getParam("name");
    if (name === undefined || name.trim().length === 0) {
      throw new BadRequestError("Route parameter 'name' is required.");
    }

    const tone = ctx.getQuery("tone") ?? "casual";
    const message = tone === "formal" ? `Good day, ${name}.` : `Hey ${name}!`;

    return ctx.json({ message, tone });
  });

  routes.post("/greet", async (ctx) => {
    const body = await ctx.readJson<CreateGreetingPayload>();
    if (typeof body?.name !== "string" || body.name.trim().length === 0) {
      throw new BadRequestError("JSON body field 'name' must be a non-empty string.");
    }

    const lang = typeof body.language === "string" ? body.language : "en";
    const prefix = greetingsByLanguage[lang] ?? greetingsByLanguage["en"] ?? "Hello";

    return ctx.json(
      {
        greeting: `${prefix}, ${body.name.trim()}!`,
        language: lang in greetingsByLanguage ? lang : "en",
      },
      201,
    );
  });
}
```

**File:** `src/main.ts`

```ts
import { createApplication } from "@rovixjs/node";

import { registerGreetingRoutes } from "./greeting.routes.js";

const app = createApplication({
  bodyParser: true,
  routes: registerGreetingRoutes,
});

const address = await app.listen(0, "127.0.0.1");
const baseUrl = `http://${address.host}:${String(address.port)}`;

try {
  const healthRes = await fetch(`${baseUrl}/health`);
  const formalRes = await fetch(`${baseUrl}/greet/Ada?tone=formal`);
  const createRes = await fetch(`${baseUrl}/greet`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "Grace", language: "fr" }),
  });
  const invalidRes = await fetch(`${baseUrl}/greet`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "" }),
  });

  console.log("HEALTH:", healthRes.status, await healthRes.json());
  console.log("GET /greet/Ada:", formalRes.status, await formalRes.json());
  console.log("POST /greet:", createRes.status, await createRes.json());
  console.log("POST /greet (invalid):", invalidRes.status, await invalidRes.json());
} finally {
  await app.shutdown();
}
```

### 5. Design Decisions

- Keeping route registration in `registerGreetingRoutes(routes)` allows unit tests and alternate servers to reuse the exact route module cleanly.
- Passing `0` as the port during self-verification binds a free OS ephemeral port automatically, avoiding port-already-in-use collisions.
- Explicit `.js` import extension (`./greeting.routes.js`) satisfies `NodeNext` ESM resolution.

### 6. Expected Results

Running `src/main.ts` outputs structured JSON responses for every endpoint, including RFC 7807 Problem Details for invalid input:

- `GET /health` -> `200`, `{ "service": "greeting-api", "status": "ok" }`
- `GET /greet/Ada?tone=formal` -> `200`, `{ "message": "Good day, Ada.", "tone": "formal" }`
- `POST /greet` (`{ "name": "Grace", "language": "fr" }`) -> `201`, `{ "greeting": "Bonjour, Grace!", "language": "fr" }`
- `POST /greet` (`{ "name": "" }`) -> `400`, Problem Details JSON with `"code": "ROVIX_HTTP_BAD_REQUEST"`

---

## 8. Common Mistakes and Troubleshooting

| Symptom                                               | Likely Cause                                                               | Solution                                                                                                                                          |
| :---------------------------------------------------- | :------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------ |
| `LifecycleStateError` when adding a route             | Calling `app.get(...)` after `await app.listen(...)` or `initialize()`.    | Register all routes and middleware before calling `listen()` or `initialize()`.                                                                   |
| `ctx.body` is `undefined` or `ctx.readJson()` throws  | Omitted `bodyParser: true`, missing JSON `content-type`, or empty/bad JSON | Enable `bodyParser: true` in `createApplication` or call `await ctx.readJson()` on requests with valid JSON and `content-type: application/json`. |
| TypeScript `ERR_MODULE_NOT_FOUND` on relative imports | Missing `.js` extension in ESM import (`"./greeting.routes"`).             | Always include `.js` in relative TypeScript imports (`"./greeting.routes.js"`).                                                                   |
| `createApplication` complains `configuration` missing | Imported `createApplication` from `@rovixjs/core` by mistake.              | Import `createApplication` from `@rovixjs/node` for HTTP servers.                                                                                 |

---

## 9. Related Documentation

- **Next Step**: [Application and Lifecycle](./application-and-lifecycle.md)
- **Routing Deep Dive**: [Routing and Middleware](./routing-and-middleware.md)
- **HTTP & Errors**: [HTTP and Error Handling](./http-and-error-handling.md)
- **Project Scaffolding**: [CLI & Project Generator Guide](../architecture/cli.md)
- **Full Hub**: [Documentation Hub](../README.md)
