# ADR-030: Phase 07 Security, Validation, and Error Hardening

Status: Accepted

Date: 2026-11-11
Requirements: `PKG-002`, `PKG-008`, `PKG-009`, `VALID-001`, `VALID-002`, `SEC-001` through `SEC-007`, `RATE-001`, `CORS-001`, `CSRF-001`, `ERROR-001` through `ERROR-004`, `ADR-010`, `ADR-019`

## Context

Production HTTP backend services require robust, modular, and defensible security controls, input validation contracts, and centralized error handling. In line with RovixJS architectural tenets, these features must not bloat the minimal core, must not require decorators or runtime reflection, and must not create implicit global singletons. Furthermore, security claims must accurately separate framework-layer controls from network and edge DDoS protection.

## Decision

1. **Centralized Safe Error Handling (`ADR-010`, `PKG-002`, `packages/http`):**
   - Provide an `HttpError` base hierarchy with standard HTTP status codes (400, 401, 403, 404, 405, 408, 409, 413, 415, 422, 429, 500, 503) and RFC 7807 Problem Details formatting.
   - Implement `createHttpErrorHandler` which intercepts uncaught request errors, normalizes them, injects or preserves correlation IDs (`X-Correlation-ID`), and formats them into sanitized JSON (`application/problem+json`).
   - In production (`NODE_ENV === "production"`), status >= 500 errors are sanitized to generic error messages, completely omitting internal stack traces, database queries, file paths, and secrets. In development, detailed diagnostics and causes are preserved.

2. **Input Validation Architecture (`PKG-008`, `packages/validation`):**
   - Establish `@rovixjs-internal/validation` as an official modular package.
   - Decouple validation from specific schema libraries by supporting the Standard Schema v1 specification (`~standard` duck-typing), custom validation functions, and native Rovix schemas.
   - Support independent and compositional validation of request `body`, `query`, `params`, and `headers`.
   - Provide high-order middleware (`createValidationMiddleware`) and helper (`validateRequest`) that attach validated, strongly-typed data to context and throw `ValidationError` (400 Bad Request with structured issue paths) on validation failure.

3. **Security Response Headers (`PKG-009`, `packages/security`):**
   - Provide `securityHeaders` middleware setting defensive default headers: `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Resource-Policy: same-origin`, `Origin-Agent-Cluster: ?1`, and configurable Content Security Policy (CSP).

4. **CORS (Cross-Origin Resource Sharing):**
   - Provide `cors` middleware supporting explicit string, RegExp, or predicate origin allowlists.
   - Enforce the security invariant that credentials (`Access-Control-Allow-Credentials: true`) cannot be combined with wildcard origins (`*`).
   - Automatically handle `OPTIONS` preflight requests by returning `204 No Content` with appropriate headers without running downstream handlers.

5. **CSRF Protection:**
   - Provide `csrf` middleware implementing the Double Submit Cookie pattern for cookie-authenticated browser requests with `SameSite: "lax"`, `Secure: true`, and constant-time token verification (`crypto.timingSafeEqual`).
   - Document that CSRF protection is specifically intended for ambient cookie-authenticated browser flows, and is not required for stateless bearer-token APIs.

6. **Proxy Trust:**
   - Provide a proxy trust resolver that forbids trusting `X-Forwarded-*` headers indiscriminately.
   - Support configurable hop counts and trusted IP/CIDR allowlists with right-to-left traversal to derive the authentic `clientIp` and protocol.

7. **Request Limits & Streaming Body Parsing:**
   - Enforce chunk-by-chunk maximum byte limits while reading `request.body` (`AsyncIterable<Uint8Array>`), terminating oversized streams immediately with `PayloadTooLargeError` (HTTP 413) to protect against memory exhaustion.
   - Provide `readJsonBody` with prototype pollution guards (`__proto__`, `constructor`, `prototype`).
   - Provide `requestTimeout` middleware throwing `RequestTimeoutError` (HTTP 408) when processing exceeds the deadline.

8. **Rate Limiting (`RATE-001`):**
   - Provide `rateLimit` middleware with standard rate limit headers (`RateLimit-Limit`, `RateLimit-Remaining`, `RateLimit-Reset`, `Retry-After`) and HTTP 429 response.
   - Implement `MemoryRateLimitStore` with sliding window counters and automatic timer sweeps for local single-process deployments.
   - Provide a clean `RateLimitStore` contract for external distributed backends (e.g. Redis).

9. **Security Threat Model (`ADR-019`, `SEC-004`, `SEC-005`):**
   - Explicitly document framework-level, application-level, and edge/infrastructure-level responsibilities, making clear that network-layer and volumetric DDoS attacks require CDN/WAF and edge infrastructure defenses.

## Consequences

- Applications gain comprehensive production security protections and centralized RFC 7807 error formatting out of the box.
- Core packages remain lightweight and free of unnecessary dependencies.
- Validation is interoperable with popular schema libraries (Zod, Valibot, ArkType) via Standard Schema without runtime framework bloat.
- Memory and denial-of-service risks (OOM from large payloads, prototype pollution, memory leaks in rate limiting) are mitigated by design.
