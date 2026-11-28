# ADR-028: Phase 05 manual routing and middleware engine

Status: Proposed architecture; provisionally implemented for Phase 05
Date: 2026-11-10
Requirements: `PKG-002`, `PKG-003`, `ROUTE-001`, `ROUTE-002`, `ROUTE-005` through `ROUTE-010`, `MW-001` through `MW-005`, `PERF-001`, `PERF-002`

## Context

Phase 04 exposes a transport-neutral `HttpHandler` and a Node.js adapter that already participates in Core lifecycle ownership. Phase 05 needs deterministic matching and middleware without moving request policy into `node:http`, rebuilding chains per request, adopting a third-party router, or freezing the still-pending file-route convention.

The master specification accepts static-over-dynamic-over-catch-all precedence and directs the manual API toward ordinary functions and route groups. Exact public syntax, file naming, manifest schema, automatic HEAD/OPTIONS behavior, and the final trailing-slash policy remain pending or proposed.

## Decision

- Keep generic middleware composition in `packages/http`. `composeMiddleware()` compiles an ordered array around a terminal function and guards each `next()` against repeated or post-completion calls.
- Implement manual route registration and matching in `packages/router`, depending only on the transport-neutral HTTP package. Core and Node do not import Router.
- Use a function-first `createRouter(configure, options?)` prototype. The synchronous callback registers application middleware, method routes, nested groups, route middleware, identifiers, and metadata; router creation compiles immutable method-specific tries and dispatch chains.
- Match literal segments before one dynamic edge and then one terminal catch-all edge. Registration order never decides precedence. Structurally equivalent patterns for the same method fail construction even when parameter names differ.
- Normalize registered methods to uppercase and match incoming methods exactly. Provide opt-in `autoHead: true` (executing GET route with stripped body) and `autoOptions: true` (emitting 204 with `Allow` header), while ensuring explicitly registered HEAD/OPTIONS routes take strict precedence.
- Provide `routes.all(path, handler)` registering all 7 standard HTTP methods (DELETE, GET, HEAD, OPTIONS, PATCH, POST, PUT) in a single declaration.
- Require leading-slash route paths, collapse duplicate separators, and default to ignoring one or more trailing separators. Expose strict trailing-slash matching as an explicit prototype option; redirects are not added.
- Separate raw request URL, normalized encoded pathname, raw query text, and once-decoded parameters. Store parameters in frozen null-prototype records. Reject malformed percent encoding, encoded separators/control characters, fragments, and unsafe absolute-form targets with a fixed 400 response.
- Provide compile-time route parameter type inference via `ExtractRouteParams<TPath>`, enabling type-safe parameter access in handlers and middleware.
- Return a fixed 404 for unmatched paths by default. When `methodNotAllowed: true` (or a custom handler) is configured, negotiate unmatched methods on existing paths with an RFC 9110 compliant `405 Method Not Allowed` response and `Allow` header. Application middleware still wraps both not-found and method-not-allowed handlers.
- Expose router introspection through `router.match(method, url)` and `router.findAllowedMethods(url)`.
- Integrate through `router.handle`, which satisfies the existing `HttpHandler` contract. The Node adapter and Core lifecycle composition require no router-specific API.

The manual function signatures are private and provisional at version `0.0.0`. This record does not resolve `ROUTE-010` or `OPEN-004`. File discovery and production manifest work stop at that approval boundary.

## Consequences

Route conflicts, invalid patterns, middleware composition, and precedence are resolved before a request is served. Request-time work is one target parse, method lookup, trie traversal, context construction, and the already-compiled chain. Static routes can coexist with dynamic and catch-all fallbacks without registration-order behavior.

Middleware can short-circuit by returning without continuation, wrap downstream work by awaiting `next()`, translate a downstream failure with normal `try/catch`, or allow an unhandled failure to reach the existing adapter error boundary. Feature middleware remains Phase 06 because the public feature system does not exist yet.

The default 400/404 bodies are intentionally minimal. Method-not-allowed negotiation, automatic method behavior, redirect policy, structured application errors, response normalization, validation, authentication, body parsing, and limits belong to later approved contracts.

## Performance and security

The matcher uses method-indexed tries with static, parameter, and catch-all edges. It performs no request-time sorting or middleware-array rebuilding and adds no runtime dependency. Route metadata and method lists are frozen. Decoding happens once per segment; encoded separators and control characters do not cross the routing boundary; parameter records cannot mutate `Object.prototype`.

No throughput, latency, allocation, or comparative performance claim is made. Benchmark infrastructure and numeric budgets remain deferred as required.

## Reversal

The private manual syntax can change after usability review without a public compatibility promise. A future manifest compiler must produce the same normalized route semantics and conflict behavior. Alternative matcher internals may replace the trie if contract tests remain valid and benchmark evidence justifies the change.
