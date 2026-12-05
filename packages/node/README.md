# `@rovixjs/node`

Node.js HTTP server adapter and full-stack application entry point uniting `@rovixjs/core`, `@rovixjs/http`, and `@rovixjs/router` (`ADR-027`, `ADR-033`).

---

## Quick Start

**File:** `src/node-quickstart.ts`

```ts
import { createApplication } from "@rovixjs/node";

const app = createApplication({ bodyParser: true });

app.get("/health", (ctx) => ctx.json({ status: app.state }));
app.post("/echo", async (ctx) => ctx.json({ echo: await ctx.readJson() }, 201));

const address = await app.listen(0, "127.0.0.1");
const baseUrl = `http://${address.host}:${String(address.port)}`;

const res = await fetch(`${baseUrl}/echo`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ hello: "node" }),
});
console.log(res.status, await res.json());

await app.shutdown();
```

---

## Exported API Summary

- **Application Factory**: `createApp(options?)` (minimal zero-boilerplate entry with automatic security headers, RFC 7807 error redaction, observability, `security -> timeout -> bodyParser -> middleware` pipeline order, feature route/controller mounting, and `.start()` or `gracefulShutdown: true` signal handling), `createNodeHttpApplication(options?)` and alias `createApplication(options?)`.
- **Feature & Controller Helpers**: `defineFeature`, `mountApplicationFeatures`, `defineController`, `registerController`.
- **Low-Level Server Adapter**: `createNodeHttpServer({ handler, handleRequestError?, host?, port?, onError? })` exposing `.listen()`, `.close()`, `.nativeServer`, `.address`, `.state`.
- **Re-Exports**: `createRouter`, `defineController`, `registerController`, all `HttpError` classes, `createHttpErrorHandler`, `HttpResponse` helpers, `parseQueryString`, and all streaming body parsing utilities from `@rovixjs/http`.

> [!NOTE]
> **Fluent Routing vs. Custom `options.handler`**: Omit `options.handler` when registering routes via `app.get(...)`, `options.routes`, `app.controller(...)`, or `features[].routes` so `@rovixjs/node` compiles them automatically alongside `bodyParser` and `observability`. If you provide a custom `options.handler`, requests dispatch directly to that callback instead.

---

## Independent Examples

### Low-Level `createNodeHttpServer` Without Router

**File:** `src/raw-node-server.ts`

```ts
import { HttpResponse, createNodeHttpServer } from "@rovixjs/node";

const server = createNodeHttpServer({
  handler: (req) => HttpResponse.json({ method: req.method, url: req.url }),
});

const addr = await server.listen({ host: "127.0.0.1", port: 0 });
const res = await fetch(`http://${addr.host}:${String(addr.port)}/ping`);
console.log(res.status, await res.json());
await server.close();
```

---

## Hands-on Practice

1. **Beginner**: Boot `createApplication()` on port `0` (`127.0.0.1`), call `GET /health`, print `address`, and shut down cleanly.
2. **Intermediate**: Chain `.use(...)`, `.group("/v1", ...)` and `.controller(...)` returning `app` and confirm `HEAD /v1/...` succeeds automatically (`autoHead: true` default).

<details>
<summary>Practice Solution</summary>

```ts
import { createApplication } from "@rovixjs/node";

const app = createApplication()
  .use(async (_ctx, next) => {
    const res = await next();
    return { ...res, headers: { ...(res.headers ?? {}), "x-app": "practice" } };
  })
  .group("/v1", (v1) => {
    v1.get("/ping", (ctx) => ctx.text("pong"));
  });

const addr = await app.listen(0, "127.0.0.1");
const head = await fetch(`http://${addr.host}:${String(addr.port)}/v1/ping`, { method: "HEAD" });
console.log("HEAD status:", head.status, "x-app:", head.headers.get("x-app"));
await app.shutdown();
```

</details>

---

## Troubleshooting

| Symptom                                  | Cause                                             | Solution                                                                 |
| :--------------------------------------- | :------------------------------------------------ | :----------------------------------------------------------------------- |
| App routes or `bodyParser` seem ignored  | Passed custom `options.handler` overriding router | Remove `options.handler` or wire middleware manually in custom router.   |
| `LifecycleStateError` registering routes | Called `app.get(...)` after `app.listen()`        | Register all routes and middleware prior to `listen()` / `initialize()`. |

---

## Full Guides

- [Getting Started](../../docs/guides/getting-started.md)
- [Application and Lifecycle](../../docs/guides/application-and-lifecycle.md)
- [Routing and Middleware](../../docs/guides/routing-and-middleware.md)
