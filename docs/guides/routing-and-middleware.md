# Routing and Middleware

## 1. Introduction

**RovixJS** (`@rovixjs-internal/router` and `@rovixjs-internal/node`) resolves incoming URLs using **method-specific precompiled radix tries** and executes **guarded middleware pipelines** (`ADR-028`). All route paths, parameter validators, structural conflicts, and middleware chains are compiled before traffic arrives—so request handling executes zero dynamic regex discovery or route sorting on hot paths.

Use this guide to master route registration, URL parameters and catch-alls, route groups, class controllers (`defineController` / `registerController`), middleware ordering, and automatic `405 Method Not Allowed` / `HEAD` / `OPTIONS` policies.

---

## 2. Core Concepts

### 2.1 Radix-Trie Precedence

When matching a request pathname for a given HTTP method, RovixJS always evaluates segments in deterministic order:

1. **Static segments** (`/users/profile`) — highest precedence
2. **Named parameters** (`/users/:id`) — decoded cleanly (skipping `decodeURIComponent` when `%` is absent)
3. **Catch-all wildcards** (`/assets/*filepath`) — lowest precedence, captures remaining path

Structural conflicts (for example, registering both `GET /users/:id` and `GET /users/:userId`) fail eagerly at startup with `RouteConflictError`.

### 2.2 Middleware Execution Order

Global middleware registered via `use(...)` wraps `group(...)` middleware, which wraps route-level `options.middleware`, which wraps the final handler:

```text
global mw ──► group mw ──► route mw ──► handler(ctx)
   ▲              ▲           ▲            │
   └──────────────┴───────────┴────────────┘  (async unwind / error catching)
```

Calling `next()` more than once or calling `next()` after the middleware function has resolved throws `MiddlewareContinuationError`. Returning an `HttpResponse` without calling `next()` cleanly short-circuits downstream execution.

---

## 3. Quick Start

**File:** `src/routing-quickstart.ts`

```ts
import { createApplication } from "@rovixjs-internal/node";

const app = createApplication({
  router: { methodNotAllowed: true },
});

app.use(async (_ctx, next) => {
  const started = performance.now();
  const response = await next();
  const durationMs = (performance.now() - started).toFixed(2);
  return {
    ...response,
    headers: {
      ...(response.headers ?? {}),
      "x-response-time": `${durationMs}ms`,
    },
  };
});

app.group("/api/v1", (v1) => {
  v1.get("/items/:category/*slug", (ctx) => {
    return ctx.json({
      category: ctx.getParam("category"),
      slug: ctx.getParam("slug"),
      filter: ctx.getQuery("filter") ?? null,
    });
  });
});

const addr = await app.listen(0, "127.0.0.1");
const res = await fetch(
  `http://${addr.host}:${String(addr.port)}/api/v1/items/books/ts/handbook?filter=new`,
);
console.log(res.status, res.headers.get("x-response-time"), await res.json());
await app.shutdown();
```

---

## 4. Function Reference

### `createRouter` (`@rovixjs-internal/router` / `@rovixjs-internal/node`)

Creates a standalone precompiled router without opening a network socket. Ideal for custom transport adapters and fast unit/integration tests.

```ts
export function createRouter<TRequest extends HttpRequest = HttpRequest>(
  configure: (routes: RouteRegistry<TRequest>) => void,
  options?: RouterOptions<TRequest>,
): HttpRouter<TRequest>;
```

- **Parameters (`RouterOptions<TRequest>`)**:
  - `trailingSlash` (`"ignore" | "strict"`, default: `"ignore"`): Whether `/users` and `/users/` normalize to the same trie node.
  - `autoHead` (`boolean`, default in `createRouter`: `false`; default in `createNodeHttpApplication`: `true`): Automatically routes `HEAD` to matching `GET` handlers while stripping response body bytes at Node transport level.
  - `autoOptions` (`boolean`, default: `false`): Responds `204 No Content` with `allow` header for `OPTIONS` requests when routes exist for the path.
  - `methodNotAllowed` (`boolean | RouteMethodNotAllowedHandler`, default: `false`): Returns `405` with `allow` header when path matches another HTTP method instead of falling through to `404`.
  - `notFound` (`RouteHandler`, optional): Custom `404` handler (still wrapped by global middleware).
  - `container` (`unknown`, optional): DI container forwarded to `RouteContext.container` and controller instantiation.
  - `logger` (`unknown`, optional): Logger reference forwarded onto `RouteContext.logger`.
- **Throws**: `RouteDefinitionError`, `RouteConflictError`.

### `defineController` & `registerController` (`@rovixjs-internal/router` / `@rovixjs-internal/node`)

`defineController` binds a plain/DI class controller or route callback cleanly into `RouteRegistry`, and `registerController` mounts a `ControllerDefinition`, controller class, instance, or callback directly onto a registry (resolving class constructors from `options.container` when registered in DI, or via zero-argument `new controllerClass()` otherwise):

```ts
export function defineController<TRequest extends HttpRequest = HttpRequest>(
  definition:
    | {
        readonly controller?: ClassConstructor | undefined;
        readonly middleware?: readonly RouteMiddleware<TRequest>[] | undefined;
        readonly name?: string | undefined;
        readonly prefix?: string | undefined;
        readonly routes:
          ControllerActionMap<TRequest> | ((routes: RouteRegistry<TRequest>) => void);
      }
    | ((routes: RouteRegistry<TRequest>) => void),
): ControllerDefinition<TRequest>;

export function registerController<TRequest extends HttpRequest = HttpRequest>(
  routes: RouteRegistry<TRequest>,
  controller:
    | ControllerDefinition<TRequest>
    | ClassConstructor
    | object
    | ((routes: RouteRegistry<TRequest>) => void),
  options?: ControllerOptions<TRequest>,
): void;
```

- **Parameters (`registerController`)**:
  - `routes` (`RouteRegistry<TRequest>`): Destination registry (`createRouter((routes) => ...)` or route group).
  - `controller`: A `ControllerDefinition`, class constructor, object instance, or `(routes) => void` builder function.
  - `options` (`ControllerOptions<TRequest>`, optional): `{ container?, middleware?, prefix?, routes? }`.
- **Throws**: `RouteDefinitionError` if instantiation fails when no DI binding exists or an action name/target is invalid.
- **TypeScript Notes**:
  - `@rovixjs-internal/router` defines `ClassConstructor<T> = new (...args: readonly unknown[]) => T`, so classes whose constructors take typed DI parameters require `MyController as unknown as ClassConstructor` under strict `functionTypes`.
  - `@rovixjs-internal/router` does not re-export `HttpRequest`; import `HttpRequest` from `@rovixjs-internal/http` or `NodeHttpRequest` from `@rovixjs-internal/node`.

### Independent Class Controller Example

**File:** `src/controllers/health.controller.ts`

```ts
import { createToken } from "@rovixjs-internal/core";
import { defineController, type ClassConstructor, type RouteContext } from "@rovixjs-internal/node";

export interface HealthChecker {
  check(): { readonly ok: boolean; readonly region: string };
}

export const HEALTH_CHECKER_TOKEN = createToken<HealthChecker>("HealthChecker");

export class HealthController {
  static readonly inject = [HEALTH_CHECKER_TOKEN] as const;
  private readonly checker: HealthChecker;

  constructor(checker: HealthChecker) {
    this.checker = checker;
  }

  live(ctx: RouteContext) {
    return ctx.json(this.checker.check());
  }
}

export const healthController = defineController({
  name: "health",
  prefix: "/health",
  controller: HealthController as unknown as ClassConstructor,
  routes: {
    "GET /live": "live",
  },
});
```

### `composeMiddleware` (`@rovixjs-internal/http`)

Composes an array of `HttpMiddleware<TContext, TResult>` around a terminal handler with single-call `next()` guards (`MiddlewareContinuationError`).

```ts
export function composeMiddleware<TContext, TResult = HttpResponse>(
  middleware: readonly HttpMiddleware<TContext, TResult>[],
  terminal: (context: TContext) => Promise<TResult> | TResult,
): ComposedMiddleware<TContext, TResult>;
```

- **Parameters**:
  - `middleware` (`readonly HttpMiddleware<TContext, TResult>[]`): Ordered middleware pipeline (`undefined` slots are skipped).
  - `terminal` (`(context: TContext) => Promise<TResult> | TResult`): Final downstream handler invoked when all middleware call `next()`.
- **Returns**: `ComposedMiddleware<TContext, TResult>` (`(context: TContext) => Promise<TResult>`).
- **Throws**: `MiddlewareContinuationError` if a middleware invokes `next()` more than once (`"repeated"`) or after already returning/rejecting (`"inactive"`).

See Section 6 for a runnable standalone middleware pipeline demonstrating `composeMiddleware` and single-call `next()` protection.

---

## 5. Class and Method-by-Method Explanation: `RouteContext` & `DefaultHandlerContext`

Every route handler and middleware receives a `RouteContext<TRequest, TParams>` backed by `DefaultHandlerContext`:

| Property / Method                                                                  | Signature / Type                                                  | Behavior & Purpose                                                                        |
| :--------------------------------------------------------------------------------- | :---------------------------------------------------------------- | :---------------------------------------------------------------------------------------- |
| `method`, `pathname`, `url`                                                        | `string`                                                          | Normalized uppercase method, decoded pathname, and full request target URL.               |
| `params`                                                                           | `Readonly<TParams>`                                               | Frozen null-prototype route params extracted by the radix trie.                           |
| `query`, `queryString`                                                             | `Readonly<Record<string, string \| readonly string[]>>`, `string` | Parsed frozen query dictionary and raw query substring.                                   |
| `headers`                                                                          | `TRequest["headers"]`                                             | Incoming request headers dictionary.                                                      |
| `state`                                                                            | `Record<string, unknown>`                                         | Mutable per-request bag scoped cleanly to a single request execution.                     |
| `metadata`, `route`                                                                | `RouteMetadata`, `RouteInfo \| undefined`                         | Frozen per-route metadata and route definition descriptor (`id`, `methods`, `path`).      |
| `signal`, `raw`, `container`                                                       | `AbortSignal`, `unknown`, `unknown`                               | Request abort signal, underlying transport request (`IncomingMessage`), and DI container. |
| `getHeader(name)`                                                                  | `(name: string) => string \| undefined`                           | Case-insensitive header lookup (joins array headers with `, `).                           |
| `getParam(name)`                                                                   | `<K>(name: K) => TParams[K]`                                      | Reads a decoded route parameter (`undefined` if missing).                                 |
| `getQuery(name)`                                                                   | `(name: string) => string \| undefined`                           | Reads first/single value for a query key.                                                 |
| `getQueryAll(name)`                                                                | `(name: string) => readonly string[]`                             | Always returns a readonly string array (empty array if absent).                           |
| `json`, `text`, `html`, `empty`, `redirect`                                        | `(data, init?) => HttpResponse`                                   | Delegated response helpers setting `content-type` and normalized headers.                 |
| `readJson`, `readText`, `readMultipart`, `readUrlEncoded`, `readBody`, `parseBody` | `Promise<...>`                                                    | Streaming body readers; respect cache populated by `bodyParser: true`.                    |

### `HttpRouter` Methods (`createRouter` return value)

- `match(method, url)`: Pure lookup returning `RouteMatch | undefined` (params, pathname, queryString, route info) without running middleware or handlers.
- `findAllowedMethods(url)`: Returns sorted array of HTTP methods registered for the URL path.
- `handle(request)`: Executes full middleware, 405/autoHead/autoOptions/404 negotiation, and returns `Promise<HttpResponse>`.
- `routes`: Readonly snapshot of compiled `RouteInfo[]` sorted deterministically.

---

## 6. Practical Examples

### Example 1: Guarding a Route Group with Middleware Short-Circuiting

**File:** `src/middleware-guard.ts`

```ts
import { UnauthorizedError, type RouteContext, type RouteMiddleware } from "@rovixjs-internal/node";

export const requireApiKey: RouteMiddleware = async (ctx: RouteContext, next) => {
  const key = ctx.getHeader("x-api-key");
  if (key !== "dev-secret") {
    throw new UnauthorizedError("Missing or invalid API key.");
  }
  ctx.state["caller"] = "internal-tool";
  return next();
};
```

### Example 2: Inspecting Route Precedence with `router.match()`

```ts
import type { HttpRequest } from "@rovixjs-internal/http";
import { createRouter } from "@rovixjs-internal/router";

const router = createRouter<HttpRequest>((routes) => {
  routes.get("/files/*rest", (ctx) =>
    ctx.json({ matched: "catchAll", rest: ctx.getParam("rest") }),
  );
  routes.get("/files/:id", (ctx) => ctx.json({ matched: "param", id: ctx.getParam("id") }));
  routes.get("/files/readme", (ctx) => ctx.json({ matched: "static" }));
});

console.log(router.match("GET", "/files/readme")?.route.path); // "/files/readme"
console.log(router.match("GET", "/files/42")?.route.path); // "/files/:id"
console.log(router.match("GET", "/files/a/b.txt")?.route.path); // "/files/*rest"
```

---

## 7. Hands-on Practice

### Exercise 1 (Beginner): Query Multi-Value Filtering

- **Objective**: Use `ctx.getQueryAll` and `ctx.getQuery`.
- **Requirements**:
  1. Register `GET /search` returning `{ q: ctx.getQuery("q") ?? "", tags: ctx.getQueryAll("tag") }`.
  2. Call `router.handle(...)` with URL `"/search?q=rovix&tag=node&tag=esm"`.
  3. Verify `tags` evaluates to `["node", "esm"]`.

### Exercise 2 (Intermediate): Route Conflict & 405 Detection

- **Objective**: Observe eager startup conflict errors and 405 responses.
- **Requirements**:
  1. Verify `createRouter((r) => { r.get("/users/:id", ...); r.get("/users/:name", ...); })` throws `RouteConflictError` immediately during creation.
  2. Create a valid router with `methodNotAllowed: true`, register only `GET /ping`, dispatch `POST /ping`, and assert HTTP `405` with header `allow: "GET"`.

<details>
<summary>Solutions for Exercises 1 and 2</summary>

**Solution 1 (`src/exercises/ex1-query.ts`):**

```ts
import type { HttpRequest } from "@rovixjs-internal/http";
import { createRouter } from "@rovixjs-internal/router";

const router = createRouter<HttpRequest>((routes) => {
  routes.get("/search", (ctx) =>
    ctx.json({
      q: ctx.getQuery("q") ?? "",
      tags: ctx.getQueryAll("tag"),
    }),
  );
});

const res = await router.handle({
  body: (async function* () {})(),
  headers: {},
  method: "GET",
  signal: new AbortController().signal,
  url: "/search?q=rovix&tag=node&tag=esm",
});

console.log(res.statusCode, res.body);
```

**Solution 2 (`src/exercises/ex2-conflicts-405.ts`):**

```ts
import { RouteConflictError, createRouter } from "@rovixjs-internal/router";
import type { HttpRequest } from "@rovixjs-internal/http";

try {
  createRouter<HttpRequest>((routes) => {
    routes.get("/users/:id", (ctx) => ctx.text("a"));
    routes.get("/users/:name", (ctx) => ctx.text("b"));
  });
} catch (error) {
  console.log("Conflict caught at startup:", error instanceof RouteConflictError);
}

const strictRouter = createRouter<HttpRequest>(
  (routes) => {
    routes.get("/ping", (ctx) => ctx.text("pong"));
  },
  { methodNotAllowed: true },
);

const res405 = await strictRouter.handle({
  body: (async function* () {})(),
  headers: {},
  method: "POST",
  signal: new AbortController().signal,
  url: "/ping",
});

console.log(res405.statusCode, res405.headers?.["allow"]);
```

</details>

---

## 8. Mini Project Tutorial: Product Catalog REST API

### 1. Project Objective

Combine route groups, middleware timing/authorization, a DI-injected class controller (`defineController`), typed path parameters, and `methodNotAllowed: true` into a Product Catalog REST API.

### 2. Directory Structure

```text
product-catalog/
└── src/
    ├── products.controller.ts
    └── server.ts
```

### 3. Complete Source Code

**File:** `src/products.controller.ts`

```ts
import { createToken } from "@rovixjs-internal/core";
import {
  NotFoundError,
  defineController,
  type ClassConstructor,
  type RouteContext,
} from "@rovixjs-internal/node";

export interface Product {
  readonly id: string;
  readonly name: string;
  readonly priceCents: number;
}

export class ProductCatalog {
  readonly #items = new Map<string, Product>([
    ["p-1", { id: "p-1", name: "Mechanical Keyboard", priceCents: 12900 }],
    ["p-2", { id: "p-2", name: "USB-C Dock", priceCents: 8900 }],
  ]);

  list(maxPriceCents?: number): readonly Product[] {
    const all = Array.from(this.#items.values());
    if (maxPriceCents === undefined) {
      return all;
    }
    return all.filter((item) => item.priceCents <= maxPriceCents);
  }

  findById(id: string): Product {
    const product = this.#items.get(id);
    if (product === undefined) {
      throw new NotFoundError(`Product "${id}" was not found.`);
    }
    return product;
  }

  create(name: string, priceCents: number): Product {
    const id = `p-${String(this.#items.size + 1)}`;
    const product: Product = { id, name, priceCents };
    this.#items.set(id, product);
    return product;
  }
}

export const PRODUCT_CATALOG_TOKEN = createToken<ProductCatalog>("ProductCatalog");

export class ProductsController {
  static readonly inject = [PRODUCT_CATALOG_TOKEN] as const;
  private readonly catalog: ProductCatalog;

  constructor(catalog: ProductCatalog) {
    this.catalog = catalog;
  }

  list(ctx: RouteContext) {
    const rawMax = ctx.getQuery("maxPriceCents");
    const max = rawMax !== undefined ? Number(rawMax) : undefined;
    const validMax = max !== undefined && Number.isFinite(max) ? max : undefined;
    return ctx.json({ items: this.catalog.list(validMax) });
  }

  getOne(ctx: RouteContext) {
    const id = ctx.getParam("id") ?? "";
    return ctx.json(this.catalog.findById(id));
  }

  async create(ctx: RouteContext) {
    const body = await ctx.readJson<{ name?: string; priceCents?: number }>();
    const created = this.catalog.create(body?.name ?? "Unnamed Item", body?.priceCents ?? 0);
    return ctx.json(created, 201);
  }
}

export const productsController = defineController({
  name: "products",
  prefix: "/products",
  controller: ProductsController as unknown as ClassConstructor,
  routes: {
    "GET /": "list",
    "GET /:id": "getOne",
    "POST /": "create",
  },
});
```

**File:** `src/server.ts`

```ts
import { defineProvider, type ProviderDefinition } from "@rovixjs-internal/core";
import { createApplication } from "@rovixjs-internal/node";

import {
  PRODUCT_CATALOG_TOKEN,
  ProductCatalog,
  ProductsController,
  productsController,
} from "./products.controller.js";

const app = createApplication({
  bodyParser: true,
  router: { methodNotAllowed: true },
  providers: [
    defineProvider({
      provide: PRODUCT_CATALOG_TOKEN,
      useClass: ProductCatalog,
    }) as ProviderDefinition,
    defineProvider({
      provide: ProductsController,
      useClass: ProductsController,
      inject: [PRODUCT_CATALOG_TOKEN],
    }) as ProviderDefinition,
  ],
});

app.use(async (_ctx, next) => {
  const res = await next();
  return {
    ...res,
    headers: { ...(res.headers ?? {}), "x-catalog-version": "v1" },
  };
});

app.controller(productsController, { prefix: "/api" });

const addr = await app.listen(0, "127.0.0.1");
const baseUrl = `http://${addr.host}:${String(addr.port)}`;

try {
  const listRes = await fetch(`${baseUrl}/api/products?maxPriceCents=10000`);
  const createRes = await fetch(`${baseUrl}/api/products`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "Trackpad", priceCents: 7500 }),
  });
  const badMethod = await fetch(`${baseUrl}/api/products`, { method: "DELETE" });

  console.log(
    "Filtered list:",
    listRes.status,
    listRes.headers.get("x-catalog-version"),
    await listRes.json(),
  );
  console.log("Created:", createRes.status, await createRes.json());
  console.log("DELETE /api/products ->", badMethod.status, badMethod.headers.get("allow"));
} finally {
  await app.shutdown();
}
```

### 4. Common Mistakes

| Symptom                                           | Likely Cause                                                                             | Solution                                                                                                                             |
| :------------------------------------------------ | :--------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------- |
| `MiddlewareContinuationError` during request      | Middleware called `await next()` more than once or in a background timer                 | Invoke `next()` at most once inside the middleware execution span.                                                                   |
| Controller action `this` dep is `undefined`       | Controller not in `providers` or registered via `group.controller()` without `container` | Add the controller class to `providers` and mount via `app.controller(def, { prefix })` (or pass `{ container }` to `createRouter`). |
| Feature/app routes skipped when passing `handler` | Supplied custom `options.handler` alongside `app.get(...)` or `features`                 | Omit `options.handler` when using `app.get`, `options.routes`, or `features[].routes`.                                               |

---

## 9. Related Documentation

- **HTTP & RFC 7807**: [HTTP and Error Handling](./http-and-error-handling.md)
- **Dependency Injection**: [Dependency Injection and Features](./dependency-injection-and-features.md)
- **Validation**: [Validation](./validation.md)
- **Router Package Reference**: [`@rovixjs-internal/router` README](../../packages/router/README.md)
