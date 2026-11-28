# Phase 07: Security, Validation, and Error Hardening — Architecture & Design

Status: Approved Architecture Specification

Date: 2026-11-11
Related Requirements: `PKG-002`, `PKG-008`, `PKG-009`, `VALID-001`, `VALID-002`, `SEC-001` through `SEC-007`, `RATE-001`, `CORS-001`, `CSRF-001`, `ERROR-001` through `ERROR-004`, `ADR-010`, `ADR-019`, `ADR-030`

> [!IMPORTANT]
> **Documentation Classification — `Historical` (`Current` behavior documented in guides)**: This specification records the Phase 07 architecture design alongside its post-design integration audit ([Phase 07.1 Audit](./phase-07-1-security-integration-audit.md)). Shipped Phase 07 behavior (`ADR-030`) is **`Current`** in [Security](../guides/security.md), [Validation](../guides/validation.md), [HTTP and Error Handling](../guides/http-and-error-handling.md), and package READMEs. Design-draft identifiers in this document such as `createProxyTrust` and internal CIDR helpers are **`Superseded`** by the exported API (`compileProxyTrust`, `resolveClientIp`, `resolveClientProtocol`).

---

## 1. Executive Summary & Architectural Invariants

Phase 07 establishes the production-grade security, input validation, and centralized error-handling foundation for RovixJS. It follows RovixJS's core architectural tenets:

1. **Lightweight Core & Zero Unnecessary Dependencies**: The mandatory runtime core remains minimal. New capabilities reside in focused, modular packages (`@rovixjs-internal/validation`, `@rovixjs-internal/security`) and non-breaking extensions to `@rovixjs-internal/http`.
2. **Zero Decorator / Zero Reflection**: Validation, security policies, and error handling rely on explicit TypeScript contracts, high-order middleware, and Standard Schema specification duck-typing, without experimental decorators or runtime reflection (`reflect-metadata`).
3. **Dual Paradigm Support**: Works identically with functional route handlers and class-based controllers.
4. **Zero-Allocation Happy Path**: On successful requests without errors or body inspection, the pipeline introduces minimal latency, no heavy intermediate object creation, and zero blocking operations.
5. **Secure by Default**:
   - Security response headers applied with hardened defaults (`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, etc.).
   - CORS strictly forbids wildcard origins (`*`) with credentials (`Access-Control-Allow-Credentials: true`).
   - Reverse proxy headers (`X-Forwarded-For`, `X-Forwarded-Proto`) are rejected by default unless explicit proxy trust is configured.
   - Request bodies stream with strictly enforced maximum byte limits; oversized streams are terminated immediately with HTTP 413.
   - Production error responses never leak stack traces, internal paths, SQL queries, or credentials.
6. **Realistic Threat Model**: The framework explicitly defines what it protects at the application layer, what belongs in application business logic, and what requires edge/infrastructure defenses (WAF, CDN, DDoS scrubbing).

---

## 2. Package Boundaries & Responsibilities

```mermaid
graph TD
  Core["@rovixjs-internal/core<br/>(Lifecycle, DI, RovixError)"]
  Http["@rovixjs-internal/http<br/>(HTTP contracts, HttpErrors, ProblemDetails, ErrorHandler)"]
  Router["@rovixjs-internal/router<br/>(Matching, RouteContext, Middleware)"]
  Node["@rovixjs-internal/node<br/>(node:http adapter, Streaming)"]
  Validation["@rovixjs-internal/validation<br/>(Validation contracts, Standard Schema, Middleware)"]
  Security["@rovixjs-internal/security<br/>(Headers, CORS, CSRF, Proxy, Limits, RateLimit)"]

  Http --> Core
  Router --> Http
  Node --> Http
  Node --> Core
  Validation --> Http
  Security --> Http
```

### 2.1 Package Map

- **`@rovixjs-internal/http`** (Existing package extended):
  - Adds `HttpError` base class extending `Error` (with `statusCode`, `title`, `expose`, `headers`, `code`).
  - Standard HTTP error classes: `BadRequestError` (400), `UnauthorizedError` (401), `ForbiddenError` (403), `NotFoundError` (404), `MethodNotAllowedError` (405), `RequestTimeoutError` (408), `ConflictError` (409), `PayloadTooLargeError` (413), `UnsupportedMediaTypeError` (415), `UnprocessableEntityError` (422), `TooManyRequestsError` (429), `InternalServerError` (500), `ServiceUnavailableError` (503).
  - RFC 7807 Problem Details interface and formatter (`formatProblemDetails`).
  - Centralized HTTP error handler (`createHttpErrorHandler`) with development vs production sanitization, correlation ID injection, and structured logger hook.
- **`@rovixjs-internal/validation`** (New package, `PKG-008`):
  - Framework-agnostic validation contracts (`ValidationSchema<TInput, TOutput>`, `ValidationIssue`, `ValidationResult<T>`).
  - `StandardSchemaV1` duck-typing detection (`~standard` property) compatible with Zod v3.24+, Valibot, ArkType, and TypeBox without bundling any validator library.
  - Custom function validator support `(value: unknown) => T | Promise<T>`.
  - Request part validation for `body`, `query`, `params`, and `headers`.
  - High-order middleware `createValidationMiddleware` and helper `validateRequest`.
  - `ValidationError` (subclass of `BadRequestError` / `HttpError` with `ROVIX_VALIDATION_ERROR` code).
- **`@rovixjs-internal/security`** (New package, `PKG-009`):
  - Security headers middleware (`securityHeaders`, `defaultSecurityHeaders`, CSP builder).
  - CORS middleware (`cors`, origin allowlist, preflight OPTIONS handler, credentials guard).
  - CSRF protection (`csrf`, Double Submit Cookie pattern, safe method bypass, cookie options).
  - Trusted proxy resolver (`createProxyTrust`, `resolveClientIp`, `resolveClientProtocol`).
  - Request streaming limits (`readBody`, `readJsonBody`, `readTextBody`, `requestTimeout`, prototype pollution guards).
  - Rate limiting (`rateLimit`, `RateLimitStore` contract, `MemoryRateLimitStore` with auto-sweep, headers).
  - Unified security preset middleware (`securityPreset`).

---

## 3. Part A — Integration Points & Architecture Audit

### 3.1 HTTP Server & Application Lifecycle Integration

In `@rovixjs-internal/node`:

- `NodeHttpServerImplementation.#serve` catches all uncaught handler errors and calls `handleRequestError(cause, httpRequest)`.
- If `handleRequestError` is supplied, it converts the error into an `HttpResponse`.
- `createHttpErrorHandler` from `@rovixjs-internal/http` satisfies `NodeHttpErrorHandler` and `HttpErrorHandler`:
  ```ts
  const errorHandler = createHttpErrorHandler({
    environment: process.env.NODE_ENV === "production" ? "production" : "development",
    logger: coreLogger,
  });

  const app = createNodeHttpApplication({
    configuration: { input: {}, validate: (v) => v },
    handler: router.handle,
    http: {
      handleRequestError: errorHandler,
    },
  });
  ```

### 3.2 Router & Middleware Integration

In `@rovixjs-internal/router`:

- `RouteMiddleware<TRequest>` executes around `RouteContext<TRequest>`.
- Security headers, CORS, rate limiting, and validation middleware can be registered at three levels:
  1. **Global application middleware**: Registered via `registry.use(securityPreset())` or server handler composition.
  2. **Group-level middleware**: Registered via `routes.group('/api', { middleware: [apiLimiter, corsMiddleware] }, (api) => ...)`
  3. **Route-level middleware**: Registered via `routes.post('/users', { middleware: [validate({ body: userSchema })] }, handler)`

---

## 4. Part B — Input Validation Specification (`packages/validation`)

### 4.1 Validation Contracts

Validation in RovixJS is decoupled from specific schema libraries using the emerging `StandardSchemaV1` specification and Rovix native contracts.

```ts
export interface ValidationIssue {
  readonly message: string;
  readonly path?: readonly (string | number)[];
  readonly code?: string;
}

export type ValidationResult<T> =
  | { readonly success: true; readonly data: T }
  | { readonly success: false; readonly issues: readonly ValidationIssue[] };

/** Standard Schema v1 specification contract (duck-typed) */
export interface StandardSchemaV1<TInput = unknown, TOutput = TInput> {
  readonly "~standard": {
    readonly version: 1;
    readonly vendor: string;
    readonly validate: (
      value: unknown,
    ) => ValidationResult<TOutput> | Promise<ValidationResult<TOutput>>;
  };
}

export type SchemaValidator<TInput, TOutput> =
  | StandardSchemaV1<TInput, TOutput>
  | ((value: unknown) => TOutput | Promise<TOutput>)
  | { validate(value: unknown): ValidationResult<TOutput> | Promise<ValidationResult<TOutput>> };
```

### 4.2 Request Validation Spec

Developers declare validation for one or more request parts:

```ts
export interface RequestValidationOptions<
  TBody = unknown,
  TQuery = unknown,
  TParams = unknown,
  THeaders = unknown,
> {
  readonly body?: SchemaValidator<unknown, TBody>;
  readonly query?: SchemaValidator<unknown, TQuery>;
  readonly params?: SchemaValidator<unknown, TParams>;
  readonly headers?: SchemaValidator<unknown, THeaders>;
}

export interface ValidatedData<TBody, TQuery, TParams, THeaders> {
  readonly body: TBody;
  readonly query: TQuery;
  readonly params: TParams;
  readonly headers: THeaders;
}
```

### 4.3 Validation Error

When validation fails, `ValidationError` is thrown:

```ts
export class ValidationError extends HttpError {
  readonly issues: readonly ValidationIssue[];

  constructor(issues: readonly ValidationIssue[], message = "Validation failed") {
    super(400, message, {
      code: "ROVIX_VALIDATION_ERROR",
      expose: true,
      title: "Bad Request",
    });
    this.issues = Object.freeze([...issues]);
  }
}
```

When formatted into Problem Details, it populates `invalidParams`:

```json
{
  "type": "https://rovixjs.dev/errors/validation-error",
  "title": "Bad Request",
  "status": 400,
  "detail": "Request body failed validation: 'name' is required.",
  "code": "ROVIX_VALIDATION_ERROR",
  "invalidParams": [{ "path": ["body", "name"], "message": "Expected string, received undefined" }]
}
```

---

## 5. Part C — Security Foundation Specification (`packages/security`)

### 5.1 Security Headers

The `securityHeaders` middleware sets defensible HTTP response headers on outgoing responses:

| Header                              | Default Value                                      | Purpose                                      |
| ----------------------------------- | -------------------------------------------------- | -------------------------------------------- |
| `X-Content-Type-Options`            | `nosniff`                                          | Prevents MIME-sniffing attacks               |
| `X-Frame-Options`                   | `DENY`                                             | Prevents Clickjacking                        |
| `Referrer-Policy`                   | `no-referrer`                                      | Prevents leaking referral paths              |
| `Cross-Origin-Opener-Policy`        | `same-origin`                                      | Isolates browsing context                    |
| `Cross-Origin-Resource-Policy`      | `same-origin`                                      | Restricts cross-origin resource access       |
| `Origin-Agent-Cluster`              | `?1`                                               | Requests dedicated browser process           |
| `X-DNS-Prefetch-Control`            | `off`                                              | Disables DNS prefetching                     |
| `X-Download-Options`                | `noopen`                                           | Prevents direct file execution in IE         |
| `X-Permitted-Cross-Domain-Policies` | `none`                                             | Blocks Flash/Silverlight cross-domain policy |
| `Strict-Transport-Security`         | `max-age=15552000; includeSubDomains` (when HTTPS) | Enforces TLS                                 |
| `Content-Security-Policy`           | Configurable (optional report-only)                | Restricts resource execution sources         |

### 5.2 CORS (Cross-Origin Resource Sharing)

The `cors` middleware implements W3C CORS recommendations:

- **Explicit Origins**: Supported via `origin: string | readonly string[] | RegExp | ((origin: string) => boolean)`.
- **Credentials Invariant**: If `credentials: true`, wildcard origin (`*`) is **strictly forbidden**. When a request matches an allowed origin, `Access-Control-Allow-Origin` reflects the specific matching origin. If origin does not match, headers are omitted.
- **Preflight Interception**: Automatically handles `OPTIONS` requests matching `Access-Control-Request-Method`, returns `204 No Content` with `Access-Control-Allow-Methods`, `Access-Control-Allow-Headers`, `Access-Control-Max-Age`, and exits immediately without running downstream handlers.

### 5.3 CSRF Protection (Cross-Site Request Forgery)

- **Applicability**: CSRF applies strictly to cookie/session authenticated requests from browsers. Pure stateless API clients using `Authorization: Bearer <token>` or HMAC authentication do not use ambient credentials and do not require CSRF tokens.
- **Double Submit Cookie Pattern**:
  1. A cryptographically random token (32 bytes hex via `crypto.randomBytes`) is stored in a cookie (`__Host-rvx-csrf` or `rvx-csrf`).
  2. The cookie is configured with `SameSite: "lax"`, `Secure: true`, `Path: "/"`, `HttpOnly: false` (or masked HMAC cookie if HttpOnly is desired).
  3. Safe methods (`GET`, `HEAD`, `OPTIONS`) are exempted.
  4. State-changing methods (`POST`, `PUT`, `PATCH`, `DELETE`) require the token in header `X-CSRF-Token` or `X-XSRF-Token`.
  5. Tokens are compared using constant-time string comparison (`crypto.timingSafeEqual`) to prevent timing side-channel attacks.

### 5.4 Proxy Trust & Client Identity

Forwarded headers (`X-Forwarded-For`, `X-Forwarded-Proto`, `X-Forwarded-Host`) are vulnerable to spoofing if accepted unconditionally.

- **Configuration**:
  - `trustProxy: false` (Default): Strictly uses socket remote IP (`req.raw.socket.remoteAddress`). Ignores all forwarded headers.
  - `trustProxy: true`: Trusts first hop.
  - `trustProxy: number`: Trusts the last `n` hops from the end of the `X-Forwarded-For` list.
  - `trustProxy: readonly string[]`: Array of trusted IP addresses or CIDR blocks (e.g. `["10.0.0.0/8", "127.0.0.1"]`). Traverses hops from right to left until an untrusted IP is found, which is the real client IP.
- Resolves:
  - `clientIp`: The verified client IP string.
  - `protocol`: `"https"` or `"http"`.

### 5.5 Request Limits & Safe Body Parsing

- **Maximum Body Size**: Enforced chunk-by-chunk during streaming. Default: `1_048_576` bytes (1 MB).
- **Streaming Invariant**: As chunks arrive from `request.body` (`AsyncIterable<Uint8Array>`), a running byte counter is updated. If `bytes > maxBytes`, reading halts immediately, stream is destroyed, and `PayloadTooLargeError` (HTTP 413) is thrown.
- **Prototype Pollution Defense**: When parsing JSON bodies via `readJsonBody`, keys matching `__proto__`, `constructor`, or `prototype` are stripped or rejected.
- **Request Timeout**: `requestTimeout(timeoutMs)` initiates an `AbortSignal` / timer. If the downstream pipeline takes longer than `timeoutMs`, `RequestTimeoutError` (HTTP 408) is returned.

### 5.6 Rate Limiting

- **Architecture**:
  ```ts
  export interface RateLimitResult {
    readonly total: number;
    readonly remaining: number;
    readonly resetMs: number;
    readonly isLimited: boolean;
  }

  export interface RateLimitStore {
    increment(key: string, windowMs: number): Promise<RateLimitResult> | RateLimitResult;
    reset?(key: string): Promise<void> | void;
    dispose?(): Promise<void> | void;
  }
  ```
- **In-Memory Store (`MemoryRateLimitStore`)**:
  - Implements a sliding window counter using timestamped buckets.
  - Automatic unref'd timer periodically purges expired keys, preventing memory leaks under high IP cardinality.
- **Distributed Store Interface**: Production multi-process/cluster deployments can pass a custom `RateLimitStore` (e.g. Redis).
- **Headers & Response**:
  - Sets `RateLimit-Limit`, `RateLimit-Remaining`, and `RateLimit-Reset` on all responses.
  - On limit breach: Sets `Retry-After: <seconds>`, throws `TooManyRequestsError` (HTTP 429) with message `"Too many requests, please try again later."`.

### 5.7 Security Threat Model & Defense In Depth

| Threat                       | Framework-Level Mitigation                                | Application-Level Responsibility         | Infrastructure-Level Responsibility                    |
| ---------------------------- | --------------------------------------------------------- | ---------------------------------------- | ------------------------------------------------------ |
| **Network DDoS / SYN Flood** | Out of scope (Node runtime)                               | None                                     | Cloudflare, AWS Shield, edge firewalls, BGP anycast    |
| **Volumetric HTTP Flood**    | Rate limiting, connection drain                           | Cache layer, query optimization          | Edge CDN, WAF rate limiting, IP reputation             |
| **Slowloris / Slow POST**    | `requestTimeout`, streaming byte limits                   | Avoid unbounded async work               | Reverse proxy request timeout (nginx/Caddy/HAProxy)    |
| **Oversized Payloads (OOM)** | Stream byte counting, `readJsonBody(limit)`, 413          | Configure route-appropriate limits       | Web server / API gateway client_max_body_size          |
| **Header Injection / Abuse** | RFC-compliant header validation in Node adapter           | Validate dynamic headers                 | Reverse proxy header normalization & size limits       |
| **IP Spoofing**              | Strict Proxy Trust resolver, right-to-left hop validation | Never trust raw `X-Forwarded-For` string | Reverse proxy strips untrusted client-supplied headers |
| **Prototype Pollution**      | Recursive JSON guard, null-prototype objects              | Avoid `Object.assign` onto bare objects  | None                                                   |
| **Sensitive Error Leaks**    | RFC 7807 problem details, production stack redaction      | Avoid putting passwords/keys in errors   | None                                                   |

---

## 6. Part D — Centralized Error Handling Specification (`packages/http`)

### 6.1 Problem Details Model (RFC 7807)

```ts
export interface ProblemDetails {
  readonly type: string;
  readonly title: string;
  readonly status: number;
  readonly detail?: string;
  readonly instance?: string;
  readonly code?: string;
  readonly correlationId?: string;
  readonly invalidParams?: readonly unknown[];
  readonly [key: string]: unknown;
}
```

### 6.2 HTTP Error Hierarchy

```ts
export class HttpError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly expose: boolean;
  readonly title: string;
  readonly headers?: Readonly<Record<string, string>>;

  constructor(
    statusCode: number,
    message: string,
    options?: {
      readonly code?: string;
      readonly expose?: boolean;
      readonly title?: string;
      readonly headers?: Readonly<Record<string, string>>;
      readonly cause?: unknown;
    },
  ) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = new.target.name;
    this.statusCode = statusCode;
    this.code = options?.code ?? `ROVIX_HTTP_${statusCode}`;
    this.expose = options?.expose ?? statusCode < 500;
    this.title = options?.title ?? getStatusTitle(statusCode);
    this.headers = options?.headers;
  }
}
```

### 6.3 Centralized Error Handler (`createHttpErrorHandler`)

- **Signature**:
  ```ts
  export function createHttpErrorHandler(options?: {
    readonly environment?: "production" | "development" | "test";
    readonly logger?: (event: {
      level: string;
      message: string;
      error: unknown;
      correlationId?: string;
    }) => void;
    readonly defaultErrorMessage?: string;
  }): HttpErrorHandler;
  ```
- **Error Normalization**:
  1. If `cause` is an `HttpError`: Uses `statusCode`, `headers`, and respects `expose`.
  2. If `cause` is a `RovixError`: Maps `category` to status code (e.g. `validation` -> 400, `provider` -> 500).
  3. If `cause` is a native `SyntaxError` (e.g. invalid JSON): Treated as `BadRequestError` (400).
  4. Otherwise: Treated as `InternalServerError` (500).
- **Sanitization Invariant**:
  - In `production`: If `statusCode >= 500`, detail is masked to `"An unexpected error occurred."`, stack trace is stripped completely, secrets are redacted.
  - In `development` / `test`: Full stack trace, error name, cause chain, and diagnostic metadata are returned in the response body.
- **Correlation ID**: Extracts from `x-correlation-id` or `x-request-id` header or generates a random UUID. Attaches `x-correlation-id` header to response.

---

## 7. Performance & Memory Invariants

1. **No Request-Path Regex Compilation**: All CORS origin regexes and CIDR parsing are precompiled at setup time.
2. **Streaming Body Reader**: Uses chunk buffers and single-pass concatenation only up to `maxBytes`. Never reads entire unbounded stream into RAM.
3. **Timer Cleanup**: `MemoryRateLimitStore` sweeps expired entries on a 60s unref'd timer, bounding memory regardless of traffic spikes.
4. **Frozen Presets**: Header objects in `defaultSecurityHeaders` are pre-constructed and frozen; setting them does not allocate new dictionaries.
