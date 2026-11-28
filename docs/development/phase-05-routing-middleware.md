# Phase 05 Routing and Middleware Engine

Status: Manual routing engine, multi-parameter extraction, method mismatch (405), autoHead/OPTIONS, and compiled middleware implemented and validated
Date: 2026-11-23
Authority: `ROVIXJS_MASTER_SPEC.md`; implementation does not change requirement or ADR status

## Scope

Phase 05 establishes the transport-neutral routing and middleware foundation in `packages/router` and `packages/http`. Static, dynamic, multi-parameter, and terminal catch-all routes compile into method-specific radix tries. Composable application, group, and route middleware compile ahead of time with guarded continuation and reverse error unwind. The engine provides configurable HTTP method mismatch negotiation (`405 Method Not Allowed` with `Allow` header), automatic `HEAD` and `OPTIONS` handling, route introspection, and strong TypeScript parameter extraction.

The resulting `router.handle` composes with every `HttpHandler` adapter, including the standard Node.js adapter and Core application lifecycle.

File-route discovery and production route-manifest compiler remain owner-gated under `ROUTE-010` and `OPEN-004`.

## Requirement checklist

| Area                     | Implementation                                                                                                          | Verification                                                                                                          |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Static routing           | Literal-segment trie edges, root routes, and fast static path lookup.                                                   | Direct dispatch and immutable route-list tests.                                                                       |
| Dynamic routing          | Single and multi-segment `:param` routes with once-decoded, frozen null-prototype parameter records.                    | Encoded values, multi-parameter handoff, and prototype tests.                                                         |
| Catch-all routing        | Terminal `*name` segments consume one or more remaining path segments.                                                  | Static/dynamic/catch-all multi-depth precedence tests.                                                                |
| Methods                  | DELETE, GET, HEAD, OPTIONS, PATCH, POST, PUT, `on()`, and `all()` conveniences; exact uppercase matching.               | Multi-method registration, `routes.all()`, mismatch, case, and live socket tests.                                     |
| Precedence               | Static, then dynamic, then catch-all, with backtracking and zero registration-order bias.                               | Reverse-registration precedence tests.                                                                                |
| Conflicts                | Per-method structural collisions, duplicate IDs/methods, invalid patterns, and non-terminal catch-all rejection.        | Construction failure tests with stable router errors (`RouteConflictError`, `RouteDefinitionError`).                  |
| URL handling             | Raw URL retained by HTTP request; normalized pathname and raw query text exposed; safe origin/absolute target handling. | Query, absolute URL, duplicate/trailing separator, malformed encoding, encoded separator/control, and fragment tests. |
| Unmatched requests       | Configurable safe 404 or custom not-found handler; application middleware wraps not-found responses.                    | Default/custom 404 and global middleware tests.                                                                       |
| Method mismatch (405)    | Configurable `405 Method Not Allowed` with `Allow` header or custom handler; preserves 404 baseline when disabled.      | Method mismatch, `Allow` header formatting, custom handler, and live socket tests.                                    |
| Automatic HEAD & OPTIONS | Opt-in `autoHead: true` (GET fallback with stripped body) and `autoOptions: true` (204 with `Allow` header).            | Automatic vs explicit route precedence tests and wire verification.                                                   |
| Router introspection     | `router.match(method, url)` and `router.findAllowedMethods(url)`.                                                       | Match introspection and allowed-methods resolution tests.                                                             |
| Middleware               | Generic async composition, short-circuiting, reverse unwind, normal error bubbling/recovery, and guarded `next()`.      | Dedicated HTTP middleware and routed pipeline tests.                                                                  |
| HTTP/Core integration    | `router.handle` uses the existing engine-neutral handler contract with no Node router dependency.                       | Real local-socket Node request and initialize/shutdown test.                                                          |
| Packaging                | Router declares only the internal HTTP dependency; public exports remain allowlisted.                                   | Linked ESM and clean packed ESM/TypeScript consumer tests.                                                            |

## Public prototype

```ts
import { createNodeHttpApplication, type NodeHttpRequest } from "@rovixjs-internal/node";
import { createRouter, STANDARD_HTTP_METHODS } from "@rovixjs-internal/router";

const router = createRouter<NodeHttpRequest>(
  (routes) => {
    routes.use(async (_context, next) => next());

    routes.all("/api/ping", () => ({ statusCode: 200, body: "pong" }));

    routes.group("/api", (api) => {
      api.get(
        "/users/:userId/posts/:postId",
        { middleware: [async (_context, next) => next()] },
        ({ params, queryString, request }) => ({
          body: JSON.stringify({
            postId: params["postId"],
            userId: params["userId"],
            method: request.raw.method,
            queryString,
          }),
          headers: { "content-type": "application/json" },
          statusCode: 200,
        }),
      );
    });
  },
  {
    autoHead: true,
    autoOptions: true,
    methodNotAllowed: true,
  },
);

const application = createNodeHttpApplication({
  configuration: { input: {}, validate: (value) => value },
  handler: router.handle,
});
```

## Middleware semantics

For a matched route, execution order is application middleware, outer-to-inner route groups, route middleware, then handler. Awaited continuation unwinds in reverse. Returning without `next()` short-circuits. A thrown/rejected error can be handled by outer middleware or reaches the adapter's existing centralized request error boundary. Calling `next()` twice or after the middleware completes rejects with `ROVIX_HTTP_MIDDLEWARE_NEXT_REPEATED` or `ROVIX_HTTP_MIDDLEWARE_NEXT_INACTIVE`.

Feature middleware joins this ordering via the feature system (`compileFeatureRoutes`). Engine-native middleware remains adapter-owned and is not silently accepted by the portable router.

## Deferred and unresolved work

- `ROUTE-010`: exact public file-route naming, discovery behavior, and explicit replacement syntax.
- `OPEN-004`: production route-manifest syntax and schema.
- Redirecting trailing slashes, host/version constraints, and custom constrained parameters until separately approved.

## Validation checklist

- [x] Frozen pnpm installation
- [x] Prettier check
- [x] ESLint with zero warnings
- [x] Strict TypeScript project build
- [x] Full workspace build
- [x] Complete Vitest suite with coverage (440 passed across 36 files)
- [x] Existing Core and HTTP regression suites
- [x] Real Node.js HTTP integration over live sockets
- [x] Workspace ESM consumer
- [x] Packed ESM and TypeScript consumer
- [x] Workspace/package validation
- [x] `git diff --check`
