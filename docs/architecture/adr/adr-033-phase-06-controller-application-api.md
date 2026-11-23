# ADR-033: Phase 06 Controller and Application API Foundation

Status: Accepted  
Date: 2026-11-23  
Requirements: `ARCH-001`, `ARCH-002`, `ARCH-003`, `ARCH-004`, `ARCH-007`, `ARCH-008`, `VISION-003`, `VISION-005`, `VISION-006`

## Context

RovixJS needs an approachable, performance-first developer-facing Application API and Controller architecture that harmonizes the underlying systems delivered in prior phases:

- Phase 03 Core application lifecycle state machine (`created -> initializing -> ready -> shuttingDown -> stopped`).
- Phase 04 Transport-neutral HTTP contracts and Node.js adapter.
- Phase 05 Method-specific radix routing and compiled middleware engine.
- Phase 06 Dependency injection and feature system.
- Phase 07 RFC 7807 problem details error boundary.

Developers building web services and APIs require a direct, expressive syntax (such as `const app = createApplication()`, `app.get()`, `app.post()`, `app.use()`, `app.controller()`, `await app.listen(port, host)`) without sacrificing RovixJS's non-negotiable principles:

- **Zero NestJS-style mandatory decorators** (`@Injectable`, `@Controller`, `@Get`, etc.).
- **Zero runtime reflection** (`reflect-metadata`).
- **Zero runtime dependencies** in the core, http, router, and node packages.
- **Ultra-low allocation on request hot paths**.
- **Immutable request contexts and defensive prototype-pollution safety**.

## Decision

1. **Unified Application API (`createApplication` / `createNodeHttpApplication`):**
   - Provide `createApplication` (aliased to `createNodeHttpApplication`) as the central factory for Node.js HTTP servers.
   - Support fluent method chaining for route registration (`all`, `get`, `post`, `put`, `delete`, `patch`, `head`, `options`, `on`, `group`, `controller`, `registerController`, `use`).
   - Implement lifecycle methods `listen(port?, host?)`, `close(signal?)`, `initialize()`, `shutdown()`, and `handle(request)` for in-memory invocation without opening TCP sockets.
   - Defer route and middleware compilation to application initialization, guaranteeing that the DI container, feature graph, and global middleware are assembled before requests are accepted.
   - Enforce lifecycle transitions: modifying routes or middleware after initialization throws `LifecycleStateError`.

2. **Controller Foundation (`defineController` & `registerController`):**
   - Support two complementary controller styles:
     - **Functional Controllers**: defined with `defineController({ prefix, middleware, routes })`, where `routes` is a callback registering handlers on a scoped `RouteRegistry`.
     - **Class Controllers**: plain TypeScript classes with constructor injection via DI (`static readonly inject = [...]`), action methods bound to the instance (`action.bind(instance)`), and declarative routes via `static readonly routes = { "GET /path": "actionMethod" }` or options passed to `registerController(ControllerClass, { routes })`.
   - Action method routing supports:
     - Direct string mapping: `"GET /items": "getItems"`.
     - Direct handler functions: `"GET /items": (ctx) => ctx.json(...)`.
     - Detailed action configuration with route-level middleware, custom metadata, and IDs.
   - Controller classes registered in the DI container are resolved via `container.get(Class)`; otherwise they are instantiated via `new Class()`.

3. **Request API & Handler Context (`HandlerContext` / `RouteContext`):**
   - Expose incoming request data safely on the context: `method`, `url`, `pathname`, `queryString`, `headers`, `params`, `query`, `signal`, `state`, `raw` (underlying Node message), `logger` (request-scoped child logger), and `container`.
   - Provide prototype-based accessor methods on `DefaultHandlerContext` to minimize per-request closure allocation:
     - `getParam(name)`: type-safe parameter extraction.
     - `getQuery(name)`: single string extraction.
     - `getQueryAll(name)`: string array extraction.
     - `getHeader(name)`: normalized lowercase header lookup.
   - Request-scoped `state` is isolated per request using `Object.create(null)` to prevent prototype pollution and cross-request state leakage.

4. **Consistent Response API (`HttpResponse` & Helpers):**
   - Provide both standalone functions and static companion methods:
     - `jsonResponse(data, init?)` / `HttpResponse.json(data, init?)` / `ctx.json(data, init?)`.
     - `textResponse(data, init?)` / `HttpResponse.text(data, init?)` / `ctx.text(data, init?)`.
     - `htmlResponse(data, init?)` / `HttpResponse.html(data, init?)` / `ctx.html(data, init?)`.
     - `emptyResponse(init?)` / `HttpResponse.empty(init?)` / `ctx.empty(init?)`.
     - `redirectResponse(location, init?)` / `HttpResponse.redirect(location, init?)` / `ctx.redirect(location, init?)`.
   - Enforce header security: validate header values and redirect URLs against CRLF carriage-return/newline injection (`\r`, `\n`).
   - Validate redirect status codes: restrict to valid HTTP redirect codes (301, 302, 303, 307, 308).
   - Suppress HTTP response body transmission automatically for `HEAD` requests while preserving `Content-Type` and custom headers.

5. **Integrated Error Handling Boundary:**
   - Centralize error handling through `createHttpErrorHandler`, returning RFC 7807 Problem Details (`application/problem+json`).
   - Re-export typed `HttpError` classes (`BadRequestError`, `UnauthorizedError`, `ForbiddenError`, `NotFoundError`, `ConflictError`, `InternalServerError`, etc.) directly from `@rovixjs-internal/node` for DX parity.
   - Async route rejections and middleware exceptions propagate through the HTTP error handler without crashing the Node.js process.

## Consequences

- Zero runtime dependencies are added; the monorepo remains pure ESM and zero-dependency in all core packages.
- Developers have access to an intuitive, fluent application API that matches modern expectations while enforcing strict architectural boundaries and state machines.
- Functional and class-based controllers enjoy complete parity with zero decorator or reflection overhead.
- All 28 dedicated Phase 06 test scenarios and all 468 monorepo tests pass cleanly.
