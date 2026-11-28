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
export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "OPTIONS" | "HEAD";

export interface HttpRequest {
  readonly id: string; // Unique correlation ID (UUIDv4)
  readonly method: HttpMethod;
  readonly url: string; // Full relative path including query (e.g., "/docs/routing?search=wildcard")
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
  readonly body?: ReadableStream<Uint8Array> | AsyncIterable<Uint8Array> | Uint8Array | string;
  readonly context: Map<string | symbol, unknown>; // Scoped request metadata
}
```

#### Key Invariants

- `url` always includes path and query string, but never protocol or host.
- Header lookups are case-insensitive via internal getter helpers.
- `context` is preserved throughout middleware and route handler execution.

### 2.2 `HttpResponse` Class & Factories

```ts
export interface HttpResponseOptions {
  status?: number;
  headers?: Record<string, string>;
  body?: string | Uint8Array;
}

export class HttpResponse {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body?: string | Uint8Array;

  constructor(options?: HttpResponseOptions);
}
```

#### Response Helper Functions

```ts
// 1. HTML Response (Used for SSR pages and HTML error templates)
export function createHtmlResponse(
  html: string,
  status: number = 200,
  headers: Record<string, string> = {},
): HttpResponse;

// 2. JSON Response (Used for /api/search, /health, /api/benchmarks)
export function createJsonResponse(
  data: unknown,
  status: number = 200,
  headers: Record<string, string> = {},
): HttpResponse;

// 3. Plain Text Response (Used for /robots.txt, /llms.txt)
export function createTextResponse(
  text: string,
  status: number = 200,
  headers: Record<string, string> = {},
): HttpResponse;

// 4. Empty Response (Used for HEAD requests and 204/304 status)
export function createEmptyResponse(
  status: number = 204,
  headers: Record<string, string> = {},
): HttpResponse;
```

#### Response Contract Guarantees

- `createHtmlResponse` automatically sets `content-type: text/html; charset=utf-8`.
- `createJsonResponse` automatically executes safe serialization and sets `content-type: application/json; charset=utf-8`.
- `createTextResponse` automatically sets `content-type: text/plain; charset=utf-8`.
- Header names are normalized to lowercase.

---

## 3. Node.js Server Adapter (`@rovixjs-internal/node`)

The Node adapter translates raw `node:http` incoming requests into `HttpRequest` and streams `HttpResponse` back to the client socket.

### 3.1 Server Configuration (`NodeHttpServerOptions`)

```ts
export interface NodeHttpServerOptions {
  host?: string; // Default: "0.0.0.0"
  port: number; // e.g., 3000
  handler: (req: HttpRequest) => Promise<HttpResponse>;
  drainTimeoutMs?: number; // Default: 10000ms
  keepAliveTimeoutMs?: number; // Default: 5000ms
}

export interface NodeHttpServer {
  start(): Promise<void>;
  stop(): Promise<void>;
  address(): { address: string; family: string; port: number } | null;
}

export function createNodeHttpServer(options: NodeHttpServerOptions): NodeHttpServer;
```

### 3.2 Socket Draining & Graceful Teardown Contract

- On `SIGTERM` / `SIGINT`, `stop()` stops accepting new connections immediately.
- Existing in-flight requests are granted up to `drainTimeoutMs` (10s default) to complete before hard termination.
- Zero socket leaks on process restart or hot reload.

---

## 4. Radix-Tree Routing Contracts (`@rovixjs-internal/router`)

### 4.1 Route Definition

```ts
export interface RouterBuilder {
  use(middleware: MiddlewareHandler): void;
  get(path: string, handler: RouteHandler): void;
  post(path: string, handler: RouteHandler): void;
  put(path: string, handler: RouteHandler): void;
  delete(path: string, handler: RouteHandler): void;
  patch(path: string, handler: RouteHandler): void;
}

export function createRouter(configure: (r: RouterBuilder) => void): {
  handler: (req: HttpRequest) => Promise<HttpResponse>;
};
```

### 4.2 Pattern Matching & Precedence Rules

| Pattern Type           | Syntax Example            | Matching Precedence | Resolution Context                      |
| :--------------------- | :------------------------ | :------------------ | :-------------------------------------- |
| **Exact Static**       | `/health`, `/docs`        | 1 (Highest)         | Exact path match                        |
| **Named Param**        | `/docs/:section/:topic`   | 2 (Intermediate)    | Injected into `req.context` as `params` |
| **Catch-All Wildcard** | `/*path`, `/assets/*path` | 3 (Lowest Fallback) | Matched remaining tail path             |

### 4.3 Trailing Slash & Canonical Normalization

- `/docs/routing` and `/docs/routing/` are normalized to avoid duplicate content penalties.
- Wildcard `/*path` catches root `/` when configured as fallback.

---

## 5. Security & Protection Contracts (`@rovixjs-internal/security`)

### 5.1 Security Headers

```ts
export interface SecurityHeadersOptions {
  contentSecurityPolicy?: {
    directives: Record<string, string[]>;
  };
  frameOptions?: "DENY" | "SAMEORIGIN";
  contentTypeOptions?: "nosniff";
  referrerPolicy?: string;
  xssProtection?: string;
  strictTransportSecurity?: {
    maxAge: number;
    includeSubDomains?: boolean;
    preload?: boolean;
  };
}

export function createSecurityHeadersMiddleware(
  options?: SecurityHeadersOptions,
): MiddlewareHandler;
```

#### Approved Production CSP for `rovixjs.com`

```ts
{
  'default-src': ["'self'"],
  'script-src': ["'self'", "'unsafe-inline'"], // unsafe-inline required for React hydration state
  'style-src': ["'self'", "'unsafe-inline'"],  // Tailwind CSS styling
  'img-src': ["'self'", "data:", "https:"],
  'font-src': ["'self'"],
  'connect-src': ["'self'"],
  'object-src': ["'none'"],
  'base-uri': ["'self'"],
  'form-action': ["'self'"],
  'frame-ancestors': ["'none'"]
}
```

### 5.2 Rate Limiting Contract

```ts
export interface RateLimiterOptions {
  windowMs: number; // e.g., 60_000 (1 minute)
  max: number; // Maximum allowed requests within window
  keyGenerator?: (req: HttpRequest) => string; // Default: client IP
  message?: string; // RFC 7807 response on 429
}

export function createRateLimiterMiddleware(options: RateLimiterOptions): MiddlewareHandler;
```

When rate limit is exceeded:

- Status: `429 Too Many Requests`.
- Headers: `retry-after: <seconds>`, `ratelimit-limit: <max>`, `ratelimit-remaining: 0`, `ratelimit-reset: <seconds>`.

---

## 6. Official Website Endpoints Specification

### 6.1 Route Inventory

```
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

```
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
