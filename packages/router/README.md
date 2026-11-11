# Routing and middleware

`@rovixjs-internal/router` contains the transport-neutral Phase 05 manual router. The workspace name, version, and function signatures remain private provisional APIs rather than npm identity or compatibility promises.

## Routing

`createRouter()` registers and compiles routes synchronously. Static segments win over `:parameter` segments, which win over terminal `*catchAll` segments regardless of registration order. Routes can declare one or many methods, nested groups, route metadata, and route middleware.

```ts
import { createRouter } from "@rovixjs-internal/router";

const router = createRouter((routes) => {
  routes.use(async (context, next) => {
    const response = await next();
    return {
      ...response,
      headers: { ...response.headers, "x-path": context.pathname },
    };
  });

  routes.get("/users/:id", { id: "users.read" }, ({ params, queryString }) => ({
    body: JSON.stringify({ id: params["id"], queryString }),
    headers: { "content-type": "application/json" },
    statusCode: 200,
  }));

  routes.on(["GET", "POST"], "/health", () => ({ statusCode: 204 }));
});
```

`router.handle` is an ordinary engine-neutral `HttpHandler`, so it can be passed directly to any compatible adapter. `router.match()` provides immutable route information and null-prototype decoded parameters without dispatching.

## URL and method policy

- Incoming HTTP methods match exactly; registering a method normalizes it to uppercase.
- Route paths require a leading slash, collapse duplicate separators, and ignore a trailing slash by default. `trailingSlash: "strict"` is available.
- The raw URL remains on `context.request.url`; `context.pathname` and the raw query text without `?` are exposed separately.
- Parameters are decoded once. Malformed encoding, encoded separators/control characters, fragments, and unsafe absolute targets produce a safe 400 response.
- Method misses and path misses use the same 404 path. There is no implicit HEAD fallback or automatic OPTIONS response.

## Middleware

Application middleware wraps group middleware, which wraps route middleware and then the handler. Async unwind occurs in reverse order. Returning without `next()` short-circuits the chain; thrown or rejected failures bubble normally. Calling `next()` more than once or after middleware completion rejects with a stable middleware error.

File-route discovery and deterministic production manifests are not implemented. Final file-based/public manual routing syntax remains an owner decision in `ROUTE-010`; production route-manifest syntax and schema remain an owner decision in `OPEN-004`.
