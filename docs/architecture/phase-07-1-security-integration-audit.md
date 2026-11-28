# Phase 07.1: Security Integration & Production Readiness Audit

Status: Approved Audit Report & Architecture Baseline

Date: 2026-11-11

Authority: `ROVIXJS_MASTER_SPEC.md` (`SEC-001` through `SEC-008`, `VAL-001` through `VAL-004`, `ERR-001` through `ERR-005`), `docs/architecture/DECISIONS.md` (`ADR-010`, `ADR-019`, `ADR-030`), `docs/architecture/ARCHITECTURE.md`.

## 1. Executive Summary

Phase 07.1 is a focused, rigorous integration audit and production hardening phase for RovixJS. It evaluates the end-to-end integration of the Core lifecycle, HTTP adapter, router, validation engine, security middleware, and centralized error handling against real HTTP sockets and adversarial workloads.

During this audit, six genuine technical defects and edge cases were discovered, classified, fixed, and verified with 12 comprehensive end-to-end integration test scenarios across both functional and class-based programming styles.

## 2. Audit Findings & Hardening Resolutions

| ID           | Area                    | Severity | Root Cause                                                                                                                                                                                                                                                                  | Resolution                                                                                                                                                                                                                                                                                                                           |
| :----------- | :---------------------- | :------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **AUDIT-01** | **CSRF**                | Moderate | `safeCompare` compared UTF-16 character length (`a.length !== b.length`) before calling `timingSafeEqual`. A multi-byte UTF-8 string with matching UTF-16 length caused `timingSafeEqual` to throw an unhandled `RangeError: Input buffers must have the same byte length`. | Converted both strings to UTF-8 buffers first and compared `bufA.byteLength !== bufB.byteLength`. If byte lengths differ, returns `false` without throwing.                                                                                                                                                                          |
| **AUDIT-02** | **Proxy Trust**         | Low      | Node.js dual-stack listeners emit IPv4-mapped IPv6 addresses (`::ffff:127.0.0.1` or `::ffff:10.0.0.1`). `parseIpv4` failed on the `::ffff:` prefix. In addition, proxies passing `ip:port` in `X-Forwarded-For` caused parsing failures.                                    | Added `normalizeIpAddress` to strip `::ffff:` prefix and strip `:port` from IPv4 targets before evaluating CIDR masks and IP equality.                                                                                                                                                                                               |
| **AUDIT-03** | **Error Handler**       | Low      | In `createHttpErrorHandler`, `JSON.stringify(problem)` lacked serialization error guarding. A circular reference or unstringifiable diagnostic property in an error could trigger an unhandled `TypeError`.                                                                 | Wrapped `JSON.stringify(problem)` in a `try/catch` fallback that emits a minimal standard RFC 7807 500 payload if serialization fails.                                                                                                                                                                                               |
| **AUDIT-04** | **Rate Limiter**        | Low      | When remaining window time was under 1000ms (e.g. 50ms), `Math.ceil(result.resetMs / 1000)` could evaluate to `0` or `1`. Emitting `Retry-After: 0` causes clients to execute an immediate tight retry storm.                                                               | Enforced a lower bound: `rateHeaders["retry-after"] = String(Math.max(1, resetSeconds))`.                                                                                                                                                                                                                                            |
| **AUDIT-05** | **Middleware Unwind**   | Moderate | `securityHeaders` and `cors` previously merged headers onto the response object returned by `await next()`. When downstream middleware or route handlers threw an `HttpError`, the error escaped to `handleRequestError` without security or CORS headers attached.         | Enhanced `HttpError` with `headers?: Readonly<Record<string, HttpResponseHeaderValue>>` and `withHeaders()`. Both `securityHeaders` and `cors` catch `HttpError` on unwind, attach their compiled headers via `cause.withHeaders()`, and re-throw, ensuring error responses (401, 403, 404, 500) preserve CORS and security headers. |
| **AUDIT-06** | **Core / Node Options** | Low      | `NodeHttpApplicationOptions` extended `ApplicationOptions` but `coreApplicationOptions` in `@rovixjs-internal/node` failed to forward `features`, `providers`, and `overrides` to `createApplication`.                                                                      | Updated `coreApplicationOptions` to forward `features`, `providers`, and `overrides`, enabling features to be compiled and initialized directly within `createNodeHttpApplication`.                                                                                                                                                  |

## 3. Detailed Audit by Subsystem

### A. Middleware Execution & Security Ordering

- **Deterministic Pipeline:** Router middleware compilation (`composeMiddleware`) compiles an ordered array from global scopes down to group scopes and route-level middleware.
- **Short-Circuiting:** Middleware returning without calling `next()` safely halts downstream execution.
- **Continuation Invariants:** Calling `next()` multiple times or calling `next()` after execution completes throws `MiddlewareContinuationError("repeated")` or `MiddlewareContinuationError("inactive")`.
- **404 Handling:** `dispatchNotFound` compiles global middleware (`registry.middleware`) around the `notFound` handler, guaranteeing security headers and CORS headers are emitted on 404 responses.
- **Context Isolation:** Each request receives a fresh, frozen `RouteContext` containing an isolated `HttpRequest` reference. Context is never shared or reused across requests.

### B. Rate Limiting Architecture

- **Event Loop Atomicity:** In Node.js's single-threaded event loop, synchronous bucket lookup and increment in `MemoryRateLimitStore.increment` are atomic. Concurrent asynchronous requests do not cause race conditions.
- **Memory Management & Sweep:** `MemoryRateLimitStore` uses an `unref()`'d timer running `#sweep()` every 60s, preventing memory leaks while never blocking Node process termination.
- **Distributed Store Abstraction:** The `RateLimitStore` interface supports asynchronous `increment(key, windowMs, maxRequests): Promise<RateLimitResult> | RateLimitResult`, allowing drop-in Redis or Memcached distributed stores without API modifications.

### C. CSRF Protection (Double Submit Cookie)

- **Timing-Safe Comparison:** Compares token from custom header (`x-csrf-token` / `x-xsrf-token` or custom extractor) against cookie value using `crypto.timingSafeEqual` over normalized byte buffers.
- **Safe Method Exemption:** Automatically skips state-safe methods (`GET`, `HEAD`, `OPTIONS`) while generating a fresh cookie if missing.
- **Cookie Security Attributes:** Configurable `SameSite` (`lax`, `strict`, `none`), `Secure`, `Path`, `Domain`, `HttpOnly`, and `Max-Age`.

### D. Trusted Proxy & IP Resolution

- **Default Invariant:** `trustProxy: false` by default; untrusted client-supplied headers are never used.
- **CIDR & Subnet Matching:** Supports CIDR subnet masks (e.g. `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`) using 32-bit bitwise masking, normalized for IPv4-mapped IPv6.
- **Hop Limit Enforcement:** Numeric trust configuration limits the number of trusted upstream hops from the right of `X-Forwarded-For`, preventing client spoofing.

### E. Body Limits & JSON Parser

- **Content-Length Fast Path:** Rejects requests with `Content-Length > maxBytes` with 413 `PayloadTooLargeError` before reading any stream chunks.
- **Streaming Byte Limit:** Chunks are monitored in `for await (const chunk of request.body)`; the stream is aborted immediately when cumulative bytes exceed `maxBytes`.
- **Prototype Pollution Defense:** `sanitizePrototypePollution` recursively creates objects using `Object.create(null)` and strips `__proto__`, `constructor`, and `prototype` keys.

### F. Request Timeout & Cancellation Boundary

- **Deadline Race:** `requestTimeout` races `next()` against a timer promise, rejecting with 408 `RequestTimeoutError` upon deadline expiration.
- **Resource Cleanup:** Timer is unref'd and cleared in a `finally` block upon completion.
- **Cancellation Propagation:** HTTP connection termination aborts `request.signal`. Downstream asynchronous handlers must observe `request.signal.aborted` or pass `signal` to external I/O (database, fetch) to guarantee downstream cancellation.

### G. Centralized Error Handling & RFC 7807

- **Structure:** Emits `application/problem+json` containing `type`, `title`, `status`, `detail`, `instance`, `code`, `correlationId`, and optional `invalidParams`.
- **Production Redaction:** In production (`NODE_ENV === "production"`), 5xx errors redact internal error messages to `"An unexpected error occurred."` and strip `stack` and `diagnostics`.
- **Correlation ID:** Preserves incoming `x-correlation-id` / `x-request-id` or generates a UUID, returning it in both JSON and response headers.

### H. Validation Engine & Non-Destructive Storage

- **Standard Schema v1 Duck-Typing:** Compatible with Zod, Valibot, ArkType without third-party dependencies.
- **Frozen Context Safety:** Uses an internal `WeakMap<object, ValidatedRequestData>` accessed via `getValidatedData(context)`, preventing `TypeError` on frozen router contexts.

### I. Developer Experience: Functional vs. Class-Based Architecture

Both functional and class-based paradigms have equal capabilities and ergonomic parity:

```ts
// Functional Style:
export const usersFeature = defineFeature<UsersContext>({
  context: (c) => ({ usersService: c.get(UsersServiceToken) }),
  routes: {
    routes: {
      "POST /users": async (
        ctx: FeatureHandlerContext<UsersContext, RouteContext<NodeHttpRequest>>,
      ) => {
        const validated = getValidatedData<{ body: UserDto }>(ctx);
        const result = await ctx.context.usersService.create(validated.body);
        return { statusCode: 201, body: JSON.stringify(result) };
      },
    },
  },
});

// Class-Based Style:
export class UsersController {
  static readonly inject = [UsersServiceToken] as const;
  constructor(private readonly usersService: UsersService) {}

  async createUser(ctx: RouteContext<NodeHttpRequest>): Promise<HttpResponse> {
    const validated = getValidatedData<{ body: UserDto }>(ctx);
    const result = await this.usersService.create(validated.body);
    return { statusCode: 201, body: JSON.stringify(result) };
  }
}
```

Neither style uses decorators or runtime reflection. Both share the identical dependency container, validation middleware, and security presets.

## 4. Canonical Security Boundaries

1. **Application Rate Limiting vs. Network DDoS:**
   - RovixJS rate limiting protects application endpoints against brute force and abuse.
   - It is NOT a substitute for network-layer DDoS mitigation (Cloudflare, AWS Shield, SYN flood protection).
2. **In-Memory vs. Distributed Storage:**
   - `MemoryRateLimitStore` tracks requests within a single process. Multi-process clustering requires a distributed `RateLimitStore` implementation (e.g. Redis).
3. **CSRF vs. Authentication:**
   - Double Submit Cookie CSRF protects against unauthorized state-changing cross-site requests. It does not authenticate users or replace secure session management.
4. **Input Validation vs. Parameterized Queries:**
   - Request schema validation ensures input conformity. It does not replace SQL query parameterization or secure ORM practices.
5. **Security Headers vs. Application Code:**
   - Headers (CSP, HSTS) restrict browser execution context. They do not prevent server-side business logic flaws.
6. **Proxy Trust vs. Network Topology:**
   - `trustProxy` must be configured strictly to match the actual reverse proxy CIDR / IP. Setting `trustProxy: true` in open internet environments exposes the application to IP spoofing.
