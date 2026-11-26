# `@rovixjs-internal/router`

Precompiled, method-specific radix-trie HTTP router, typed `RouteContext`, route groups, middleware scoping, and controller bindings for **RovixJS**.

- **Runtime dependency**: `@rovixjs-internal/http` (workspace link).

---

## Quick Start

**File:** `src/router-quickstart.ts`

```ts
import type { HttpRequest } from "@rovixjs-internal/http";
import { createRouter } from "@rovixjs-internal/router";

const router = createRouter<HttpRequest>(
  (routes) => {
    routes.group("/api", (api) => {
      api.get("/users/:id", (ctx) => {
        return ctx.json({
          id: ctx.getParam("id"),
          includeRoles: ctx.getQuery("roles") === "true",
        });
      });
    });
  },
  { methodNotAllowed: true },
);

const res = await router.handle({
  body: (async function* () {})(),
  headers: {},
  method: "GET",
  signal: new AbortController().signal,
  url: "/api/users/42?roles=true",
});

console.log(res.statusCode, res.body);
```

---

## Exported API Summary

- **Router Factory**: `createRouter(configure, options?)` returning `HttpRouter` (`.match(method, url)`, `.findAllowedMethods(url)`, `.handle(request)`, `.routes`).
- **RouteRegistry Methods**: `get`, `post`, `put`, `patch`, `delete`, `head`, `options`, `all`, `on`, `group`, `use`, `controller`, `registerController`.
- **Controller API**: `defineController`, `registerController`, `CONTROLLER_DEFINITION_BRAND`.
- **Context Class & Contract**: `DefaultHandlerContext` implementing `RouteContext` / `HandlerContext` (`params`, `query`, `queryString`, `headers`, `state`, `metadata`, `getParam`, `getQuery`, `getQueryAll`, `getHeader`, `json`, `text`, `html`, `empty`, `redirect`, `readJson`, `readText`, `readMultipart`, `readUrlEncoded`, `readBody`, `parseBody`).
- **Errors & Constants**: `STANDARD_HTTP_METHODS`, `RouterError`, `RouteDefinitionError`, `RouteConflictError`, `RouteRequestTargetError`, plus body-parser re-exports from `@rovixjs-internal/http`.

---

## Independent Examples

### Inspecting Precedence Without Socket IO

**File:** `src/router-match.ts`

```ts
import type { HttpRequest } from "@rovixjs-internal/http";
import { createRouter } from "@rovixjs-internal/router";

const router = createRouter<HttpRequest>((routes) => {
  routes.get("/docs/*slug", (ctx) => ctx.text(ctx.getParam("slug") ?? ""));
  routes.get("/docs/intro", (ctx) => ctx.text("intro"));
});

console.log(router.match("GET", "/docs/intro")?.route.path); // "/docs/intro"
console.log(router.match("GET", "/docs/guides/auth")?.params["slug"]); // "guides/auth"
```

---

## Hands-on Practice

1. **Beginner**: Register `routes.group("/v1", ...)` containing `GET /items` and `POST /items`, and call `router.findAllowedMethods("/v1/items")` to verify `["GET", "POST"]`.
2. **Intermediate**: Enable `{ autoOptions: true, methodNotAllowed: true }` and dispatch `OPTIONS /v1/items` and `DELETE /v1/items`, confirming `204` and `405` responses with `allow` headers.

<details>
<summary>Practice Solution</summary>

```ts
import type { HttpRequest } from "@rovixjs-internal/http";
import { createRouter } from "@rovixjs-internal/router";

const router = createRouter<HttpRequest>(
  (routes) => {
    routes.group("/v1", (v1) => {
      v1.get("/items", (ctx) => ctx.json([]));
      v1.post("/items", (ctx) => ctx.empty(201));
    });
  },
  { autoOptions: true, methodNotAllowed: true },
);

console.log("Allowed:", router.findAllowedMethods("/v1/items"));
const makeReq = (method: string): HttpRequest => ({
  body: (async function* () {})(),
  headers: {},
  method,
  signal: new AbortController().signal,
  url: "/v1/items",
});

console.log("OPTIONS:", (await router.handle(makeReq("OPTIONS"))).statusCode);
console.log("DELETE:", (await router.handle(makeReq("DELETE"))).statusCode);
```

</details>

---

## Troubleshooting

| Symptom                                             | Cause                                            | Solution                                                     |
| :-------------------------------------------------- | :----------------------------------------------- | :----------------------------------------------------------- |
| `RouteConflictError` on `/users/:a` and `/users/:b` | Duplicate parameter depth under same HTTP method | Consolidate onto a single parameter name or distinct prefix. |
| `DELETE` returns `404` instead of `405`             | `methodNotAllowed` defaults to `false`           | Pass `{ methodNotAllowed: true }` in `createRouter` options. |

---

## Full Guides

- [Routing and Middleware Guide](../../docs/guides/routing-and-middleware.md)
- [Node HTTP Adapter](../node/README.md)
