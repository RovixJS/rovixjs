# Phase 05 Routing and Middleware Engine

Status: Manual engine implemented and locally validated; file discovery/manifest work awaits syntax approval
Date: 2026-11-10
Authority: `ROVIXJS_MASTER_SPEC.md`; implementation does not change requirement or ADR status

## Scope

Phase 05 adds generic middleware composition to `packages/http` and a transport-neutral manual router to `packages/router`. Static, dynamic, and terminal catch-all routes compile into method-specific tries. Application, nested group, and route middleware compile once around handlers. The resulting `router.handle` composes with every `HttpHandler` adapter, including the existing Node/Core application path.

This delivery does not implement filesystem discovery or a production manifest compiler. `ROUTE-010` keeps the final file-based/public manual routing syntax pending, while `OPEN-004` keeps the production route-manifest syntax and schema pending. The manual API remains private and provisional so the prototype can inform the owner decision.

## Requirement checklist

| Area                  | Implementation                                                                                                          | Verification                                                                                                          |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Static routing        | Literal-segment trie edges and root routes.                                                                             | Direct dispatch and immutable route-list tests.                                                                       |
| Dynamic routing       | `:name` segments with once-decoded, frozen null-prototype parameter records.                                            | Encoded values, parameter handoff, and prototype tests.                                                               |
| Catch-all routing     | Terminal `*name` segments consume one or more remaining path segments.                                                  | Static/dynamic/catch-all precedence tests.                                                                            |
| Methods               | One or many registered methods; uppercase registration normalization; exact incoming match.                             | GET/POST multi-method, mismatch, HEAD, and case tests.                                                                |
| Precedence            | Static, then dynamic, then catch-all, with backtracking and no registration-order policy.                               | Reverse-registration precedence tests.                                                                                |
| Conflicts             | Per-method structural collisions, duplicate IDs/methods, invalid patterns, and non-terminal catch-all rejection.        | Construction failure tests with stable router errors.                                                                 |
| URL handling          | Raw URL retained by HTTP request; normalized pathname and raw query text exposed; safe origin/absolute target handling. | Query, absolute URL, duplicate/trailing separator, malformed encoding, encoded separator/control, and fragment tests. |
| Unmatched requests    | Shared safe 404 or custom not-found handler; application middleware wraps both.                                         | Default/custom 404 and global middleware tests.                                                                       |
| Middleware            | Generic async composition, short-circuiting, reverse unwind, normal error bubbling/recovery, and guarded `next()`.      | Dedicated HTTP middleware and routed pipeline tests.                                                                  |
| HTTP/Core integration | `router.handle` uses the existing engine-neutral handler contract with no Node router dependency.                       | Real local-socket Node request and initialize/shutdown test.                                                          |
| Packaging             | Router declares only the internal HTTP dependency; public exports remain allowlisted.                                   | Linked ESM and clean packed ESM/TypeScript consumer tests.                                                            |

## Public prototype

```ts
import { createNodeHttpApplication, type NodeHttpRequest } from "@rovixjs-internal/node";
import { createRouter } from "@rovixjs-internal/router";

const router = createRouter<NodeHttpRequest>((routes) => {
  routes.use(async (_context, next) => next());

  routes.group("/api", (api) => {
    api.get(
      "/users/:id",
      { middleware: [async (_context, next) => next()] },
      ({ params, queryString, request }) => ({
        body: JSON.stringify({
          id: params["id"],
          method: request.raw.method,
          queryString,
        }),
        headers: { "content-type": "application/json" },
        statusCode: 200,
      }),
    );
  });
});

const application = createNodeHttpApplication({
  configuration: { input: {}, validate: (value) => value },
  handler: router.handle,
});
```

## Middleware semantics

For a matched route, execution order is application middleware, outer-to-inner route groups, route middleware, then handler. Awaited continuation unwinds in reverse. Returning without `next()` short-circuits. A thrown/rejected error can be handled by outer middleware or reaches the adapter's existing centralized request error boundary. Calling `next()` twice or after the middleware completes rejects with `ROVIX_HTTP_MIDDLEWARE_NEXT_REPEATED` or `ROVIX_HTTP_MIDDLEWARE_NEXT_INACTIVE`.

Feature middleware joins this ordering in Phase 06 after the feature API exists. Engine-native middleware remains adapter-owned and is not silently accepted by the portable router.

## Deferred and unresolved work

- `ROUTE-010`: exact public manual syntax, file-route naming, discovery behavior, and explicit replacement syntax.
- `OPEN-004`: production route-manifest syntax and schema.
- Feature middleware and feature ownership, which require Phase 06.
- Automatic HEAD/OPTIONS, 405 responses, redirecting trailing slashes, host/version constraints, constrained parameters, and optional parameters until separately approved.
- Request body parsing/limits, authentication/authorization, validation, DI, public Feature API, database/ORM work, CLI/generator, process signals, expanded response streaming, and benchmark infrastructure as required by the Phase 05 brief.
- Numeric performance claims or budgets; no benchmark was run or claimed.

## Validation checklist

- [x] Frozen pnpm installation
- [x] Prettier check
- [x] ESLint with zero warnings
- [x] Strict TypeScript project build
- [x] Full workspace build
- [x] Complete Vitest suite with coverage
- [x] Existing Core and HTTP regression suites
- [x] Real Node.js HTTP integration
- [x] Workspace ESM consumer
- [x] Packed ESM and TypeScript consumer
- [x] Workspace/package validation
- [x] `git diff --check`

Validation ran with pnpm 12.9.1 and Node.js 24.20.0. Vitest passed 83 tests across 8 files. V8 coverage reported 87.56% statements, 79.71% branches, 89.02% functions, and 87.46% lines across all runtime packages; Router reported 86.87% statements, 82.53% branches, 88.37% functions, and 86.61% lines. Exact coverage thresholds remain unapproved under `TEST-010`, so these figures are recorded as diagnostics rather than a new policy.
