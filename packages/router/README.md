# Routing and Middleware

`@rovixjs-internal/router` is the official transport-neutral routing and middleware dispatch engine for RovixJS. It delivers deterministic, ultra-low-latency HTTP request matching, precompiled trie-based dispatch, composable middleware execution, and strict TypeScript parameter inference without runtime reflection or third-party dependencies.

---

## 1. Architectural Overview

RovixJS uses a **precompiled radix trie architecture** organized on a per-HTTP-method basis.

```text
Incoming Request
       │
       ▼
[ Request Context ] (URL parsing, trailing slash normalization, target security)
       │
       ▼
[ Global Middleware Pipeline ] (Application-wide middleware: logging, security, headers)
       │
       ├─► Route Match? ──► [ Route Group Middleware ] ──► [ Route Middleware ] ──► [ Route Handler ]
       │                                                                                   │
       │                                                                                   ▼
       │                                                                               Response
       ├─► HEAD Request & autoHead: true? ─────────────────► GET Route (Body Omitted) ─────┘
       │
       ├─► OPTIONS Request & autoOptions: true? ───────────► 204 No Content (Allow Header)─┘
       │
       ├─► Path Exists for Other Methods & methodNotAllowed?► 405 Method Not Allowed ───────┘
       │
       └─► No Route Found ─────────────────────────────────► 404 Not Found (dispatchNotFound)
```

### Key Principles

- **Precomputation Over Request-Time Reflection**: Route tries, structural conflict validation, and middleware dispatch chains are compiled once at router creation time. Request hot paths execute zero regex recompilation, route sorting, or middleware chain rebuilding.
- **Deterministic Precedence**: Static segments take priority over dynamic parameter segments (`:param`), which take priority over terminal catch-all segments (`*catchAll`). Registration order never dictates matching precedence.
- **Structural Conflict Detection**: Identical or structurally overlapping route patterns for the same HTTP method (e.g., `/users/:id` and `/users/:userId`) throw `RouteConflictError` at creation time, preventing ambiguous routing at runtime.
- **Defensive Immutability & Safety**: Decoded route parameters are stored in frozen, null-prototype records (`Object.create(null)`). Malformed percent encodings, encoded directory separators (`%2F`, `%5C`), control characters, and target fragments immediately reject with safe 400 Bad Request responses.

---

## 2. Route Registration

`createRouter(configure, options?)` provides a functional builder API for declaring routes, middleware, and route groups:

```ts
import { createRouter, STANDARD_HTTP_METHODS } from "@rovixjs-internal/router";

const router = createRouter((routes) => {
  // Global application middleware
  routes.use(async (context, next) => {
    const response = await next();
    return {
      ...response,
      headers: { ...response.headers, "x-response-time": "1ms" },
    };
  });

  // Method conveniences
  routes.get("/health", () => ({ statusCode: 200, body: "ok" }));
  routes.post("/submit", async (context) => ({ statusCode: 201 }));
  routes.put("/items/:id", async (context) => ({ statusCode: 200 }));
  routes.patch("/items/:id", async (context) => ({ statusCode: 200 }));
  routes.delete("/items/:id", async (context) => ({ statusCode: 204 }));
  routes.head("/status", () => ({ statusCode: 200 }));
  routes.options("/config", () => ({ statusCode: 204 }));

  // Multiple methods on a single path
  routes.on(["GET", "POST"], "/api/webhook", async (context) => ({
    statusCode: 200,
    body: context.request.method,
  }));

  // All 7 standard HTTP methods (DELETE, GET, HEAD, OPTIONS, PATCH, POST, PUT)
  routes.all("/api/catch-all-methods", async (context) => ({
    statusCode: 200,
    body: `Handled ${context.request.method}`,
  }));

  // Route groups with shared prefix and middleware
  routes.group("/api/v1", { middleware: [authGuard] }, (api) => {
    api.get("/users/:userId/posts/:postId", async (context) => ({
      statusCode: 200,
      body: JSON.stringify({
        user: context.params.userId,
        post: context.params.postId,
      }),
    }));
  });
});
```

---

## 3. Dynamic Route Parameters & Type Safety

RovixJS supports single and multi-segment dynamic parameters as well as terminal catch-all segments:

- Dynamic parameters: `:paramName` (e.g., `/users/:id`, `/users/:userId/posts/:postId`)
- Catch-all parameters: `*catchAllName` (e.g., `/files/*filePath`)

### Strong TypeScript Type Inference

The router provides compile-time route parameter extraction via `ExtractRouteParams<TPath>`:

```ts
// context.params.id is automatically typed as RouteParameterValue (string | undefined)
routes.get("/users/:id", (context) => {
  const userId = context.params.id; // autocomplete and type-safe!
  return { statusCode: 200, body: userId ?? "" };
});

// Multi-parameter inference:
routes.get("/orgs/:orgId/projects/:projectId", (context) => {
  const org = context.params.orgId;
  const project = context.params.projectId;
  return { statusCode: 200, body: `${org ?? ""}/${project ?? ""}` };
});

// Catch-all parameter inference:
routes.get("/static/*assetPath", (context) => {
  const file = context.params.assetPath;
  return { statusCode: 200, body: file ?? "" };
});
```

---

## 4. HTTP Method Mismatch Handling & Negotiation

When an incoming request target matches a known route path but under a different HTTP method, RovixJS supports configurable method negotiation conforming to RFC 9110:

```ts
const router = createRouter(
  (routes) => {
    routes.get("/articles", () => ({ statusCode: 200, body: "read" }));
    routes.post("/articles", () => ({ statusCode: 201, body: "created" }));
  },
  {
    // Enable RFC 9110 compliant 405 Method Not Allowed responses
    methodNotAllowed: true,
  },
);
```

When a client sends `DELETE /articles`:

- Status: `405 Method Not Allowed`
- Header: `Allow: GET, POST`
- Body: `"Method Not Allowed"`

### Custom Method Not Allowed Handler

You can provide a custom handler function to emit RFC 7807 Problem Details or custom JSON:

```ts
const router = createRouter(
  (routes) => {
    routes.get("/orders", () => ({ statusCode: 200 }));
  },
  {
    methodNotAllowed: (context, allowedMethods) => ({
      statusCode: 405,
      headers: {
        allow: allowedMethods.join(", "),
        "content-type": "application/problem+json",
      },
      body: JSON.stringify({
        type: "https://rovixjs.org/errors/method-not-allowed",
        title: "Method Not Allowed",
        status: 405,
        detail: `Method ${context.request.method} is not allowed for ${context.pathname}.`,
        allowed: allowedMethods,
      }),
    }),
  },
);
```

---

## 5. Automatic HEAD & OPTIONS Handling

RovixJS provides opt-in automatic handling for `HEAD` and `OPTIONS` requests:

### Automatic HEAD (`autoHead: true`)

According to RFC 9110, `HEAD` requests are identical to `GET` requests except the server must not transmit a message body:

```ts
const router = createRouter(
  (routes) => {
    routes.get("/documents/:id", () => ({
      statusCode: 200,
      headers: { "content-type": "application/pdf" },
      body: "binary-pdf-stream",
    }));
  },
  { autoHead: true },
);
```

- A `HEAD /documents/123` request invokes the GET handler pipeline and middleware, retains headers and status code `200`, but strips the response body.
- An explicitly registered `head(...)` route always takes precedence over automatic fallback.

### Automatic OPTIONS (`autoOptions: true`)

```ts
const router = createRouter(
  (routes) => {
    routes.get("/users", () => ({ statusCode: 200 }));
    routes.post("/users", () => ({ statusCode: 201 }));
  },
  { autoOptions: true },
);
```

- An `OPTIONS /users` request responds with `204 No Content` and an `Allow: GET, HEAD, OPTIONS, POST` header.
- An explicitly registered `options(...)` route always takes precedence over automatic options.

---

## 6. Router Introspection

`HttpRouter` exposes introspection methods for tooling, documentation, and diagnostics:

```ts
// 1. Inspect route matching without dispatching:
const match = router.match("GET", "/users/42?tab=activity");
if (match) {
  console.log(match.params); // { id: "42" }
  console.log(match.pathname); // "/users/42"
  console.log(match.queryString); // "tab=activity"
  console.log(match.route.id); // "GET /users/:id"
}

// 2. Discover allowed HTTP methods for a path:
const allowed = router.findAllowedMethods("/users/42");
console.log(allowed); // ["DELETE", "GET", "PUT"]

// 3. Inspect immutable compiled route metadata:
for (const route of router.routes) {
  console.log(route.id, route.methods, route.path, route.metadata);
}
```

---

## 7. Middleware Architecture & Execution Order

RovixJS middleware uses composable asynchronous functions:

```ts
type HttpMiddleware<TContext, TResult = HttpResponse> = (
  context: TContext,
  next: () => Promise<TResult>,
) => Promise<TResult> | TResult;
```

### Scoping and Ordering

Middleware executes in strict outer-to-inner order, unwinding in reverse order:

1. **Application Middleware** (`routes.use(...)`)
2. **Outer Route Group Middleware** (`routes.group("/admin", { middleware: [...] }, ...)`)
3. **Inner Route Group Middleware**
4. **Route Middleware** (`routes.get("/path", { middleware: [...] }, handler)`)
5. **Route Handler**

```text
[ Application Middleware (Enter) ]
  └──► [ Group Middleware (Enter) ]
        └──► [ Route Middleware (Enter) ]
              └──► [ Route Handler ]
        ◄── [ Route Middleware (Unwind) ]
  ◄── [ Group Middleware (Unwind) ]
[ Application Middleware (Unwind) ]
```

### Safety & Guarded Continuation

- **Short-Circuiting**: Returning a response without calling `await next()` terminates downstream execution immediately.
- **Repeated Continuation Guard**: Calling `next()` more than once throws `MiddlewareContinuationError` (`ROVIX_HTTP_MIDDLEWARE_NEXT_REPEATED`).
- **Inactive Continuation Guard**: Calling `next()` after the middleware has returned throws `MiddlewareContinuationError` (`ROVIX_HTTP_MIDDLEWARE_NEXT_INACTIVE`).
- **Error Bubbling**: Thrown or rejected errors unwind up the middleware chain where they can be caught with standard `try/catch` or allowed to reach the centralized error boundary.

---

## 8. HTTP & Node.js Adapter Integration

`router.handle` conforms directly to the standard `HttpHandler` contract:

```ts
import { createNodeHttpApplication } from "@rovixjs-internal/node";
import { createRouter } from "@rovixjs-internal/router";

const router = createRouter((routes) => {
  routes.get("/api/v1/ping", () => ({
    statusCode: 200,
    headers: { "content-type": "text/plain" },
    body: "pong",
  }));
});

const application = createNodeHttpApplication({
  configuration: { input: {}, validate: (v) => v },
  handler: router.handle,
  http: { host: "127.0.0.1", port: 3000 },
});

await application.initialize();
console.log(`Server listening on port ${application.address?.port}`);
```
