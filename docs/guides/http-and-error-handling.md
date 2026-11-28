# HTTP Contracts and Error Handling

## 1. Introduction

**RovixJS** separates transport-neutral HTTP semantics (`@rovixjs-internal/http`) from the Node.js socket server (`@rovixjs-internal/node`) and radix-trie router (`@rovixjs-internal/router`). Route handlers never mutate Node's raw `ServerResponse` directly; instead, they read an immutable `HttpRequest` and return a frozen `HttpResponse`. When anything throws—whether a `BadRequestError`, a `SyntaxError`, or an unexpected runtime exception—a centralized RFC 7807 error boundary serializes clean `application/problem+json` responses while redacting internal details in production (`ADR-010`, `ADR-026`, `ADR-030`).

---

## 2. Core Concepts

### 2.1 Transport Neutrality & Frozen Responses

- Every response builder (`jsonResponse`, `textResponse`, `htmlResponse`, `emptyResponse`, `redirectResponse`, or `HttpResponse.*`) creates a frozen `HttpResponse` object with lowercase, prototype-safe headers.
- Header values containing `\r` or `\n` immediately throw `HttpResponseError` to prevent HTTP response splitting.

### 2.2 Error Exposure Boundary

- Client errors (`statusCode < 500`) default to `expose: true`, surfacing their error `message` in the Problem Details `detail` field.
- Server errors (`InternalServerError`, `ServiceUnavailableError`, or unhandled exceptions) default to `expose: false` in production (`NODE_ENV === "production"` or `environment: "production"`), replacing `detail` with `"An unexpected error occurred."` and stripping `stack` and `diagnostics`.
- All error classes preserve causal chains via `{ cause }`, which `createHttpErrorHandler` passes to its optional `logger` callback before filtering client output.

---

## 3. Quick Start

**File:** `src/http-errors-quickstart.ts`

```ts
import { ConflictError, HttpResponse, createApplication } from "@rovixjs-internal/node";

const usedEmails = new Set(["ada@rovixjs.dev"]);
const app = createApplication({ bodyParser: true });

app.post("/accounts", async (ctx) => {
  const body = await ctx.readJson<{ email?: string }>();
  const email = body?.email?.trim().toLowerCase() ?? "";

  if (usedEmails.has(email)) {
    throw new ConflictError(`Email "${email}" is already registered.`, {
      headers: { "retry-after": "0" },
    });
  }

  usedEmails.add(email);
  return HttpResponse.json({ created: true, email }, 201);
});

const addr = await app.listen(0, "127.0.0.1");
const baseUrl = `http://${addr.host}:${String(addr.port)}`;

const ok = await fetch(`${baseUrl}/accounts`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ email: "grace@rovixjs.dev" }),
});
const dup = await fetch(`${baseUrl}/accounts`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ email: "ada@rovixjs.dev" }),
});

console.log("Created:", ok.status, await ok.json());
console.log("Conflict:", dup.status, dup.headers.get("content-type"), await dup.json());
await app.shutdown();
```

---

## 4. Function Reference

### Response Builders (`@rovixjs-internal/http` / re-exported by `@rovixjs-internal/node`)

All response builders accept either a numeric status code or `{ statusCode?, headers? }`:

```ts
export function jsonResponse(data: unknown, init?: HttpResponseInit | number): HttpResponse;
export function textResponse(data: string, init?: HttpResponseInit | number): HttpResponse;
export function htmlResponse(data: string, init?: HttpResponseInit | number): HttpResponse;
export function emptyResponse(init?: HttpResponseInit | number): HttpResponse;
export function redirectResponse(location: string, init?: HttpResponseInit | number): HttpResponse;
```

Short aliases `json`, `text`, `html`, `empty`, `redirect` and namespace `HttpResponse.{json, text, html, empty, redirect}` are exported as well.

- **Defaults**:
  - `jsonResponse`, `textResponse`, `htmlResponse`: `statusCode = 200`
  - `emptyResponse`: `statusCode = 204`
  - `redirectResponse`: `statusCode = 302` (rejects any code other than `301`, `302`, `303`, `307`, `308` or empty/CRLF `location` with `HttpResponseError`)

### `parseQueryString` (`@rovixjs-internal/http` / `@rovixjs-internal/node`)

Safely parses a query string into a frozen null-prototype dictionary, stripping dangerous keys (`__proto__`, `constructor`, `prototype`).

```ts
export function parseQueryString(
  queryString: string,
): Readonly<Record<string, string | readonly string[]>>;
```

**File:** `src/query-helper.ts`

```ts
import { parseQueryString } from "@rovixjs-internal/http";

const parsed = parseQueryString("?tag=ts&tag=node&page=2");
console.log(parsed["tag"]); // ["ts", "node"]
console.log(parsed["page"]); // "2"
```

### `resolveHttpServerConfiguration` & `getStatusTitle`

- `resolveHttpServerConfiguration(input?)`: Validates and freezes `{ host, port }` against defaults (`host: "127.0.0.1"`, `port: 3000`), throwing `HttpServerConfigurationError` on invalid ports or control characters in `host`.
- `getStatusTitle(statusCode)`: Maps HTTP status numbers (e.g., `404 -> "Not Found"`, `422 -> "Unprocessable Entity"`) with fallback to `"Internal Server Error"` (`>= 500`) or `"Bad Request"`.

### `createHttpErrorHandler`

Builds an `HttpErrorHandler<TRequest>` converting errors into RFC 7807 `ProblemDetails` JSON with correlation IDs and environment-aware redaction.

```ts
export function createHttpErrorHandler<TRequest extends HttpRequest = HttpRequest>(
  options?: CreateHttpErrorHandlerOptions,
): HttpErrorHandler<TRequest>;
```

- **Options (`CreateHttpErrorHandlerOptions`)**:
  - `environment`: `"development" | "production" | "test"` (defaults to `process.env["NODE_ENV"] === "production" ? "production" : non-prod`).
  - `defaultErrorMessage`: Fallback detail for unexposed 5xx errors (default: `"An unexpected error occurred."`).
  - `correlationIdHeader`: Response header name and primary lookup header (default: `"x-correlation-id"`, falling back to `"x-request-id"` or `randomUUID()`).
  - `defaultHeaders`: Extra headers merged onto every Problem Details response.
  - `logger`: Callback receiving `{ correlationId, error, level, message, request }` (exceptions inside `logger` are safely swallowed).
- **Behavior**: Handles `HttpError` (reads `.statusCode`, `.title`, `.code`, `.headers`, `.expose`, and optional `.issues` mapped to `invalidParams`), `SyntaxError` (400), numeric status objects, and circular-reference fallbacks safely.

**File:** `src/custom-error-handler.ts`

```ts
import { BadRequestError, createHttpErrorHandler, type HttpRequest } from "@rovixjs-internal/http";

const handler = createHttpErrorHandler({
  environment: "production",
  logger: (event) => {
    console.log(`[${event.level}] ${event.correlationId}: ${event.message}`);
  },
});

const mockReq: HttpRequest = {
  body: (async function* () {})(),
  headers: { "x-correlation-id": "corr-101" },
  method: "POST",
  signal: new AbortController().signal,
  url: "/orders",
};

const problemRes = await handler(new BadRequestError("Quantity must be positive."), mockReq);
console.log(problemRes.statusCode, problemRes.headers?.["x-correlation-id"], problemRes.body);
```

---

## 5. Class Reference: `HttpError` Hierarchy

### `HttpError`

Base HTTP exception carrying RFC 7807 metadata and fluent header enrichment.

```ts
export class HttpError extends Error {
  readonly code: string;
  readonly expose: boolean;
  headers?: Readonly<Record<string, HttpResponseHeaderValue>> | undefined;
  readonly statusCode: number;
  readonly title: string;

  constructor(statusCode: number, message?: string, options?: HttpErrorOptions);
  withHeaders(newHeaders: Readonly<Record<string, HttpResponseHeaderValue>>): this;
}
```

- **Built-in Subclasses** (`@rovixjs-internal/http` & `@rovixjs-internal/node`):
  - `BadRequestError` (`400`, `ROVIX_HTTP_BAD_REQUEST`)
  - `UnauthorizedError` (`401`, `ROVIX_HTTP_UNAUTHORIZED`)
  - `ForbiddenError` (`403`, `ROVIX_HTTP_FORBIDDEN`)
  - `NotFoundError` (`404`, `ROVIX_HTTP_NOT_FOUND`)
  - `MethodNotAllowedError` (`405`, `ROVIX_HTTP_METHOD_NOT_ALLOWED`)
  - `RequestTimeoutError` (`408`, `ROVIX_HTTP_REQUEST_TIMEOUT`)
  - `ConflictError` (`409`, `ROVIX_HTTP_CONFLICT`)
  - `PayloadTooLargeError` (`413`, `ROVIX_HTTP_PAYLOAD_TOO_LARGE`)
  - `UnsupportedMediaTypeError` (`415`, `ROVIX_HTTP_UNSUPPORTED_MEDIA_TYPE`)
  - `UnprocessableEntityError` (`422`, `ROVIX_HTTP_UNPROCESSABLE_ENTITY`)
  - `TooManyRequestsError` (`429`, `ROVIX_HTTP_TOO_MANY_REQUESTS`)
  - `InternalServerError` (`500`, `ROVIX_HTTP_INTERNAL_SERVER_ERROR`, `expose: false`)
  - `ServiceUnavailableError` (`503`, `ROVIX_HTTP_SERVICE_UNAVAILABLE`, `expose: false`)

### Independent Error Class Extension Example

**File:** `src/domain/payment-error.ts`

```ts
import { HttpError } from "@rovixjs-internal/http";

export class PaymentGatewayError extends HttpError {
  constructor(providerMessage: string, cause?: unknown) {
    super(502, providerMessage, {
      cause,
      code: "PAYMENT_UPSTREAM_FAILURE",
      expose: false,
      title: "Bad Gateway",
    });
  }
}
```

When thrown in a development handler, developers inspect the full cause; in production, `createHttpErrorHandler` preserves `status: 502` and `code: "PAYMENT_UPSTREAM_FAILURE"` while normalizing `title` to `"Internal Server Error"`, replacing `detail` with `"An unexpected error occurred."`, and omitting `stack`/`diagnostics`.

---

## 6. Hands-on Practice

### Exercise 1 (Beginner): Redirect & Empty Responses

- **Objective**: Use `HttpResponse.redirect` and `HttpResponse.empty` in real handlers.
- **Requirements**:
  1. Register `GET /legacy` returning `301` redirect to `/v2/docs`.
  2. Register `DELETE /session` returning `204` empty response with custom header `x-session-cleared: true`.
  3. Trigger `HttpResponse.redirect("/bad\r\n", 302)` in a `try/catch` block to verify `HttpResponseError` protection against header injection.

### Exercise 2 (Intermediate): Production vs. Development Error Redaction

- **Objective**: Compare RFC 7807 JSON emitted by `createHttpErrorHandler` across environments.
- **Requirements**:
  1. Construct two handlers: `devHandler` (`environment: "development"`) and `prodHandler` (`environment: "production"`).
  2. Invoke both with `new InternalServerError("SQL connection string secret", { cause: new Error("timeout") })`.
  3. Assert `devHandler` includes `stack` and `diagnostics`, whereas `prodHandler` redacts `detail` to `"An unexpected error occurred."` and omits `stack` and `diagnostics`.

<details>
<summary>Solutions for Exercises 1 and 2</summary>

**Solution 1 (`src/exercises/ex1-responses.ts`):**

```ts
import { HttpResponse, HttpResponseError } from "@rovixjs-internal/http";

const redir = HttpResponse.redirect("/v2/docs", 301);
const cleared = HttpResponse.empty({ statusCode: 204, headers: { "x-session-cleared": "true" } });
console.log("Redirect:", redir.statusCode, redir.headers?.["location"]);
console.log("Cleared:", cleared.statusCode, cleared.headers?.["x-session-cleared"]);

try {
  HttpResponse.redirect("/bad\r\n");
} catch (error) {
  console.log("Blocked CRLF injection:", error instanceof HttpResponseError);
}
```

**Solution 2 (`src/exercises/ex2-error-redaction.ts`):**

```ts
import {
  InternalServerError,
  createHttpErrorHandler,
  type HttpRequest,
} from "@rovixjs-internal/http";

const req: HttpRequest = {
  body: (async function* () {})(),
  headers: {},
  method: "GET",
  signal: new AbortController().signal,
  url: "/secret",
};

const err = new InternalServerError("postgres://user:pass@localhost/db", {
  cause: new Error("socket closed"),
});

const devRes = await createHttpErrorHandler({ environment: "development" })(err, req);
const prodRes = await createHttpErrorHandler({ environment: "production" })(err, req);

console.log("DEV:", devRes.body);
console.log("PROD:", prodRes.body);
```

</details>

---

## 7. Mini Project Tutorial: Centralized Account Problem-Details API

### 1. Project Objective

Build a mini account lookup and transfer endpoint suite with custom domain errors (`AccountNotFoundError`, `InsufficientFundsError`), correlation ID logging via `http.handleRequestError`, and production-safe RFC 7807 formatting.

### 2. Directory Structure

```text
account-errors-api/
└── src/
    ├── account.errors.ts
    └── server.ts
```

### 3. Complete Source Code

**File:** `src/account.errors.ts`

```ts
import { ConflictError, NotFoundError } from "@rovixjs-internal/node";

export class AccountNotFoundError extends NotFoundError {
  constructor(accountId: string) {
    super(`Account "${accountId}" does not exist.`, {
      code: "ACCOUNT_NOT_FOUND",
    });
  }
}

export class InsufficientFundsError extends ConflictError {
  constructor(accountId: string, balance: number, requested: number) {
    super(
      `Account "${accountId}" balance (${String(balance)}) is below requested amount (${String(requested)}).`,
      { code: "INSUFFICIENT_FUNDS" },
    );
  }
}
```

**File:** `src/server.ts`

```ts
import {
  BadRequestError,
  createApplication,
  createHttpErrorHandler,
  type NodeHttpRequest,
} from "@rovixjs-internal/node";

import { AccountNotFoundError, InsufficientFundsError } from "./account.errors.js";

const balances = new Map<string, number>([
  ["acct-1", 100],
  ["acct-2", 25],
]);

const loggedErrors: string[] = [];

const app = createApplication({
  bodyParser: true,
  http: {
    handleRequestError: createHttpErrorHandler<NodeHttpRequest>({
      environment: "production",
      logger(event) {
        loggedErrors.push(`${event.level}:${event.correlationId}:${event.message}`);
      },
    }),
  },
});

app.get("/accounts/:id", (ctx) => {
  const id = ctx.getParam("id") ?? "";
  const balance = balances.get(id);
  if (balance === undefined) {
    throw new AccountNotFoundError(id);
  }
  return ctx.json({ id, balance });
});

app.post("/accounts/:id/withdraw", async (ctx) => {
  const id = ctx.getParam("id") ?? "";
  const balance = balances.get(id);
  if (balance === undefined) {
    throw new AccountNotFoundError(id);
  }

  const body = await ctx.readJson<{ amount?: unknown }>();
  if (typeof body?.amount !== "number" || !Number.isFinite(body.amount) || body.amount <= 0) {
    throw new BadRequestError("Field 'amount' must be a positive number.");
  }

  if (balance < body.amount) {
    throw new InsufficientFundsError(id, balance, body.amount);
  }

  const nextBalance = balance - body.amount;
  balances.set(id, nextBalance);
  return ctx.json({ id, balance: nextBalance });
});

const addr = await app.listen(0, "127.0.0.1");
const baseUrl = `http://${addr.host}:${String(addr.port)}`;

try {
  const missing = await fetch(`${baseUrl}/accounts/acct-999`, {
    headers: { "x-correlation-id": "req-missing-1" },
  });
  const overdraft = await fetch(`${baseUrl}/accounts/acct-2/withdraw`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-correlation-id": "req-overdraft-2",
    },
    body: JSON.stringify({ amount: 500 }),
  });

  console.log("404:", missing.status, await missing.json());
  console.log("409:", overdraft.status, await overdraft.json());
  console.log("Logged events:", loggedErrors);
} finally {
  await app.shutdown();
}
```

### 4. Expected Results

- `GET /accounts/acct-999` responds `404` with `code: "ACCOUNT_NOT_FOUND"` and `correlationId: "req-missing-1"`.
- `POST /accounts/acct-2/withdraw` with `{ amount: 500 }` responds `409` with `code: "INSUFFICIENT_FUNDS"` and `correlationId: "req-overdraft-2"`.
- Both errors redact stack traces cleanly because `environment: "production"` is configured.

---

## 8. Common Mistakes and Troubleshooting

| Symptom                                              | Likely Cause                                                         | Solution                                                                     |
| :--------------------------------------------------- | :------------------------------------------------------------------- | :--------------------------------------------------------------------------- |
| 500 response hides your custom message in production | `InternalServerError` defaults `expose: false`; prod redacts 5xx     | Keep sensitive text out of client details; inspect logs via `cause`.         |
| Returning `null` from a handler throws type errors   | Handlers must return `HttpResponse` (`empty()` for empty 204 bodies) | Return `ctx.empty(204)` or `HttpResponse.empty(204)` instead.                |
| Custom headers lost when throwing inside middleware  | Middleware caught nothing and let error bypass header attachment     | On error unwind inside middleware, call `err.withHeaders(...)` and re-throw. |

---

## 9. Related Documentation

- **Routing & Context Methods**: [Routing and Middleware](./routing-and-middleware.md)
- **Request Body Parsers**: [Request Body Parsing](../architecture/body-parsing.md)
- **Validation Errors**: [Validation](./validation.md)
- **HTTP Package Reference**: [`@rovixjs-internal/http` README](../../packages/http/README.md)
