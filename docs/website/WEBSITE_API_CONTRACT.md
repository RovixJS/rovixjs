# RovixJS Website API Contract

**Status:** Authoritative Architectural Specification  
**Applies to:** RovixJS Framework packages consumed by `rovixjs-website`  
**Date:** 2026-11-15  
**Related Audit:** [docs/audits/WEBSITE_COMPATIBILITY_AUDIT.md](../audits/WEBSITE_COMPATIBILITY_AUDIT.md)  
**Related Guide:** [WEBSITE_INTEGRATION_GUIDE.md](./WEBSITE_INTEGRATION_GUIDE.md)

---

## 1. Scope & Purpose

This document defines the formal API contract between the RovixJS backend framework packages (`@rovixjs-internal/core`, `@rovixjs-internal/http`, `@rovixjs-internal/router`, `@rovixjs-internal/node`, `@rovixjs-internal/security`) and the official RovixJS website application (`rovixjs-website`).

Any implementation inside `rovixjs-website` must adhere strictly to the contracts defined herein.

---

## 2. HTTP Engine Contracts (`@rovixjs-internal/http`)

RovixJS provides transport-neutral HTTP representations that decouple the request/response lifecycle from any specific runtime or socket interface.

### 2.1 `HttpRequest` Interface

```ts
export type HttpRequestHeaderValue = string | readonly string[] | undefined;

export interface HttpRequest {
  readonly body: AsyncIterable<Uint8Array>;
  readonly headers: Readonly<Record<string, HttpRequestHeaderValue>>;
  readonly method: string;
  readonly signal: AbortSignal;
  readonly url: string;
}
```

#### Key Invariants

- `url` always includes path and query string, never protocol or host.
- `headers` is frozen with a null prototype (`Object.create(null)`).
- `body` is a lazy single-consumption async byte stream (`AsyncIterable<Uint8Array>`).

### 2.2 `HttpResponse` Interface & Response Builders

```ts
export type HttpResponseHeaderValue = number | string | readonly string[];

export interface HttpResponse {
  readonly body?: string | Uint8Array;
  readonly headers?: Readonly<Record<string, HttpResponseHeaderValue>>;
  readonly statusCode: number;
}

export interface HttpResponseInit {
  readonly headers?:
    Readonly<Record<string, HttpResponseHeaderValue>> | Record<string, HttpResponseHeaderValue>;
  readonly statusCode?: number;
}
```

#### Response Helper Functions

```ts
// 1. HTML Response (Used for SSR pages and HTML error templates)
export function htmlResponse(data: string, init?: HttpResponseInit | number): HttpResponse;

// 2. JSON Response (Used for /api/search, /health, /api/benchmarks)
export function jsonResponse(data: unknown, init?: HttpResponseInit | number): HttpResponse;

// 3. Plain Text Response (Used for /robots.txt, /llms.txt)
export function textResponse(data: string, init?: HttpResponseInit | number): HttpResponse;

// 4. Empty Response (Used for HEAD requests and 204/304 status)
export function emptyResponse(init?: HttpResponseInit | number): HttpResponse;

// Also available on the frozen HttpResponse namespace object (and RouteContext methods):
// HttpResponse.html(data, init), HttpResponse.json(data, init), HttpResponse.text(data, init), HttpResponse.empty(init)
```

#### Response Contract Guarantees

- `htmlResponse` / `HttpResponse.html` automatically sets `content-type: text/html; charset=utf-8`.
- `jsonResponse` / `HttpResponse.json` automatically executes `JSON.stringify` and sets `content-type: application/json; charset=utf-8`.
- `textResponse` / `HttpResponse.text` automatically sets `content-type: text/plain; charset=utf-8`.
- Header names are normalized to lowercase and validated against CR/LF injection.

---

## 3. Node.js Server Adapter (`@rovixjs-internal/node`)

The Node adapter translates raw `node:http` incoming requests into `NodeHttpRequest` and writes `HttpResponse` back to the client socket.

### 3.1 Server Configuration (`NodeHttpServerOptions`)

```ts
export interface NodeHttpServerOptions {
  readonly host?: string; // Default: "127.0.0.1"
  readonly port?: number; // Default: 3000
  readonly handler: HttpHandler<NodeHttpRequest>;
  readonly handleRequestError?: HttpErrorHandler<NodeHttpRequest>;
  readonly onError?: (cause: unknown) => void;
}

export interface NodeHttpServerAdapter {
  listen(override?: HttpServerConfigurationInput): Promise<HttpServerAddress>;
  close(signal?: AbortSignal): Promise<void>;
  readonly address: HttpServerAddress | undefined;
  readonly state: HttpServerState;
}

export function createNodeHttpServer(options: NodeHttpServerOptions): NodeHttpServerAdapter;
```

### 3.2 Socket Draining & Graceful Teardown Contract

- On `SIGTERM` / `SIGINT`, `close()` stops accepting new connections immediately.
- Existing in-flight requests are granted up to `shutdownTimeoutMs` (10s default) to complete before hard termination.
- Zero socket leaks on process restart or hot reload.

---

## 4. Radix-Tree Routing Contracts (`@rovixjs-internal/router`)

### 4.1 Route Definition

```ts
export interface RouteRegistry<TRequest extends HttpRequest = HttpRequest> {
  use(...middleware: readonly RouteMiddleware<TRequest>[]): RouteRegistry<TRequest>;
  get(path: string, handler: RouteHandler<TRequest>): RouteRegistry<TRequest>;
  post(path: string, handler: RouteHandler<TRequest>): RouteRegistry<TRequest>;
  put(path: string, handler: RouteHandler<TRequest>): RouteRegistry<TRequest>;
  delete(path: string, handler: RouteHandler<TRequest>): RouteRegistry<TRequest>;
  patch(path: string, handler: RouteHandler<TRequest>): RouteRegistry<TRequest>;
}

export function createRouter<TRequest extends HttpRequest = HttpRequest>(
  configure: (r: RouteRegistry<TRequest>) => void,
  options?: RouterOptions<TRequest>,
): HttpRouter<TRequest>;
```

### 4.2 Pattern Matching & Precedence Rules

| Pattern Type           | Syntax Example            | Matching Precedence | Resolution Context                      |
| :--------------------- | :------------------------ | :------------------ | :-------------------------------------- |
| **Exact Static**       | `/health`, `/docs`        | 1 (Highest)         | Exact path match                        |
| **Named Param**        | `/docs/:section/:topic`   | 2 (Intermediate)    | Injected into `ctx.params` (`getParam`) |
| **Catch-All Wildcard** | `/*path`, `/assets/*path` | 3 (Lowest Fallback) | Matched remaining tail path             |

### 4.3 Trailing Slash & Canonical Normalization

- `/docs/routing` and `/docs/routing/` are normalized to avoid duplicate content penalties.
- Wildcard `/*path` catches root `/` when configured alongside `"/"`.

---

## 5. Security & Protection Contracts (`@rovixjs-internal/security`)

### 5.1 Security Headers

```ts
export interface SecurityHeadersOptions {
  readonly contentSecurityPolicy?: ContentSecurityPolicyOptions | false;
  readonly frameOptions?: "DENY" | "SAMEORIGIN" | false;
  readonly xContentTypeOptions?: "nosniff" | false;
  readonly referrerPolicy?: string | false;
  readonly strictTransportSecurity?: StrictTransportSecurityOptions | false;
}

export function securityHeaders<TContext = unknown>(
  options?: SecurityHeadersOptions,
): HttpMiddleware<TContext, HttpResponse>;
```

#### Approved Production CSP for `rovixjs.com`

```ts
export const APPROVED_PRODUCTION_CSP_DIRECTIVES = {
  "default-src": ["'self'"],
  "script-src": ["'self'", "'unsafe-inline'"], // Or per-request CSP nonce
  "style-src": ["'self'", "'unsafe-inline'"],
  "img-src": ["'self'", "data:", "https:"],
  "font-src": ["'self'"],
  "connect-src": ["'self'"],
  "object-src": ["'none'"],
  "base-uri": ["'self'"],
  "form-action": ["'self'"],
  "frame-ancestors": ["'none'"],
} as const;
```

### 5.2 Rate Limiting Contract

```ts
export interface RateLimitOptions<TContext = unknown> {
  readonly windowMs?: number; // Default: 60_000 (1 minute)
  readonly maxRequests?: number; // Maximum allowed requests within window
  readonly keyGenerator?: (context: TContext) => string; // Default: resolved client IP
  readonly store?: RateLimitStore;
}

export function rateLimit<TContext = unknown>(
  options?: RateLimitOptions<TContext>,
): HttpMiddleware<TContext, HttpResponse>;
```

When rate limit is exceeded:

- Status: `429 Too Many Requests`.
- Headers: `retry-after: <seconds>`, `ratelimit-limit: <max>`, `ratelimit-remaining: 0`, `ratelimit-reset: <seconds>`.

---

## 6. Official Website Endpoints Specification

### 6.1 Route Inventory

```text
+-----------------------------------------------------------------------------------------------+
| Route Catalog                                                                                 |
+----------------------+--------+------------------------+-------------------+------------------+
| Path                 | Method | Response Type          | Cache Policy      | Purpose          |
+----------------------+--------+------------------------+-------------------+------------------+
| /                    | GET    | text/html              | public, max-age=60| Landing page     |
| /docs                | GET    | text/html              | public, max-age=60| Docs overview    |
| /docs/:section/:topic| GET    | text/html              | public, max-age=60| Topic docs       |
| /compare/:target     | GET    | text/html              | public, max-age=60| Comparison matrix|
| /api/search          | GET    | application/json       | public, max-age=30| Search API       |
| /health              | GET    | application/json       | no-cache          | Health / uptime  |
| /sitemap.xml         | GET    | application/xml        | public, 86400s    | Search crawler   |
| /robots.txt          | GET    | text/plain             | public, 86400s    | Crawler policy   |
| /llms.txt            | GET    | text/plain             | public, 86400s    | AI agents        |
| /llms-full.txt       | GET    | text/plain             | public, 86400s    | AI agents full   |
| /assets/*path        | GET    | application/javascript,| public, 1 year    | Static client    |
|                      |        | text/css, etc.         | (if hashed)       | assets           |
+----------------------+--------+------------------------+-------------------+------------------+
```

### 6.2 Search API Contract (`GET /api/search?q={query}`)

#### Request

```http
GET /api/search?q=constructor%20injection HTTP/1.1
Host: rovixjs.com
Accept: application/json
```

#### Successful Response (`200 OK`)

```json
{
  "query": "constructor injection",
  "total": 3,
  "results": [
    {
      "id": "di-constructor-injection",
      "title": "Constructor-Based Dependency Injection",
      "section": "Core Architecture",
      "url": "/docs/core/dependency-injection#constructor-injection",
      "snippet": "RovixJS uses zero-decorator constructor injection via <code>static readonly inject = [...] as const</code>...",
      "score": 0.95
    }
  ]
}
```

### 6.3 Health Endpoint Contract (`GET /health`)

#### Successful Response (`200 OK`)

```json
{
  "status": "ok",
  "framework": "RovixJS",
  "version": "1.0.0",
  "timestamp": "2026-11-15T12:00:00.000Z",
  "uptime": 14205.2,
  "memory": {
    "rss": 48234496,
    "heapTotal": 29360128,
    "heapUsed": 19482112,
    "external": 1823901
  }
}
```

---

## 7. Dual Error Handling Contract

The website employs a split error handling strategy based on request intent:

```text
                                  +-------------------+
                                  |   Error Occurred  |
                                  +---------+---------+
                                            |
                      +---------------------+---------------------+
                      |                                           |
                      v                                           v
           Path starts with /api/                   Browser Navigation Request
                      |                                           |
                      v                                           v
       RFC 7807 Problem Details                      Branded HTML Error Page
       Content-Type: application/problem+json         Content-Type: text/html
```

### 7.1 RFC 7807 Problem Details (API Routes)

```json
{
  "type": "https://rovixjs.com/errors/not-found",
  "title": "Not Found",
  "status": 404,
  "detail": "The requested API endpoint does not exist.",
  "instance": "/api/unknown",
  "correlationId": "c39b2e04-7a91-4c10-b98a-11d2938a90e1"
}
```

### 7.2 Branded HTML Error Pages (SSR Routes)

- Return clean, responsive HTML containing the RovixJS brand header, friendly error explanation, helpful navigation links to documentation, and status code.
- Status 404: "Page Not Found".
- Status 500: "Internal Server Error" (internal stack traces strictly omitted from client responses; logged server-side with correlation ID).

---

## 8. Capability Boundary & Non-Goals

| Feature                                      | Support in Phase 11 Website | Rationale / Architectural Boundary                                             |
| :------------------------------------------- | :-------------------------- | :----------------------------------------------------------------------------- |
| **Synchronous SSR (`renderToString`)**       | Supported                   | Fully compatible with `HttpResponse.body: string`                              |
| **Streaming SSR (`renderToPipeableStream`)** | Not Supported in Phase 11   | `HttpResponse.body` does not currently support streaming pipe to Node response |
| **Server-Sent Events (SSE)**                 | Not Supported in Phase 11   | Streaming responses not required for static documentation & SSR                |
| **WebSocket / WebTransport**                 | Not Supported in Phase 11   | Real-time sockets outside website scope                                        |
| **Standard Fetch Request/Response**          | Internal adaptation only    | Handled transparently by `createStaticHandler` bridge                          |

---

## 9. Verification & Conformance Checklist

- [ ] All HTTP headers follow lowercase RFC standard naming.
- [ ] No server execution secrets (env variables, paths) leak in error responses.
- [ ] All HTML responses validate against HTML5 specifications.
- [ ] CSP policy strictly forbids third-party untrusted scripts.
- [ ] Radix tree correctly prioritizes static documentation paths over catch-all SSR routes.
