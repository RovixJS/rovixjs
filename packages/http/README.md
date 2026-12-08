# `@rovixjs/http`

Transport-neutral HTTP contracts, response builders, guarded async middleware composition, RFC 7807 `HttpError` hierarchy, and streaming zero-dependency body parsers for **RovixJS**.

- **Runtime dependencies**: Zero.
- **Architectural boundary**: Free of `node:http` types (`@rovixjs/node` adapts these contracts to Node.js streams).

---

## Quick Start

**File:** `src/http-quickstart.ts`

```ts
import {
  BadRequestError,
  HttpResponse,
  composeMiddleware,
  createHttpErrorHandler,
  type HttpRequest,
} from "@rovixjs/http";

const errorHandler = createHttpErrorHandler({ environment: "development" });

const pipeline = composeMiddleware<HttpRequest>(
  [
    async (_req, next) => {
      const res = await next();
      return { ...res, headers: { ...(res.headers ?? {}), "x-powered-by": "rovixjs-http" } };
    },
  ],
  (req) => {
    if (req.url === "/boom") {
      throw new BadRequestError("Invalid item parameter.");
    }
    return HttpResponse.json({ url: req.url, ok: true });
  },
);

const req: HttpRequest = {
  body: (async function* () {})(),
  headers: {},
  method: "GET",
  signal: new AbortController().signal,
  url: "/boom",
};

try {
  console.log(await pipeline(req));
} catch (cause) {
  const errRes = await errorHandler(cause, req);
  console.log(errRes.statusCode, errRes.headers?.["content-type"], errRes.body);
}
```

---

## Exported API Summary

- **Response Builders**: `HttpResponse` (`json`, `text`, `html`, `empty`, `redirect`), `jsonResponse`, `textResponse`, `htmlResponse`, `emptyResponse`, `redirectResponse`.
- **Middleware, Pagination, Redaction & Server Utilities**: `composeMiddleware`, `parseQueryString`, `normalizePagination`, `parsePaginationQuery`, `createPaginationMeta`, `paginate`, `redactSecrets`, `resolveHttpServerConfiguration`, `defaultHttpServerConfiguration`, `MiddlewareContinuationError`.
- **Errors & RFC 7807**: `createHttpErrorHandler`, `getStatusTitle`, `HttpError` (`.withHeaders()`), `BadRequestError` (`400`), `UnauthorizedError` (`401`), `ForbiddenError` (`403`), `NotFoundError` (`404`), `MethodNotAllowedError` (`405`), `RequestTimeoutError` (`408`), `ConflictError` (`409`), `PayloadTooLargeError` (`413`), `UnsupportedMediaTypeError` (`415`), `UnprocessableEntityError` (`422`), `TooManyRequestsError` (`429`), `InternalServerError` (`500`), `ServiceUnavailableError` (`503`).
- **Body & Multipart Parsing**: `bodyParser`, `createBodyParserMiddleware`, `parseRequestBody`, `readBodyBuffer`, `readJsonBody`, `readTextBody`, `readUrlEncodedBody`, `readMultipartBody`, `parseMultipartBuffer`, `sanitizeFilename`, `parseMediaType`, `DEFAULT_MAX_BODY_BYTES`, `DEFAULT_MAX_MULTIPART_BYTES`.
- **Secure Cookie Utilities**: `serializeCookie`, `serializeDeletedCookie`, `parseCookies`, `parseRequestCookies`, `resolveAuthCookieOptions`, `appendSetCookie`, `withCookie`, `withoutCookie`.

---

## Independent Examples

### Safe Query Parsing & Redirect Validation

**File:** `src/http-utils.ts`

```ts
import { HttpResponse, HttpResponseError, parseQueryString } from "@rovixjs/http";

const query = parseQueryString("?tag=core&tag=http&__proto__=ignored");
console.log(query["tag"]); // ["core", "http"]

try {
  HttpResponse.redirect("/home\r\nInjected: bad", 302);
} catch (err) {
  console.log("Rejected CRLF redirect:", err instanceof HttpResponseError);
}
```

---

## Hands-on Practice

1. **Beginner**: Call `HttpResponse.redirect("/v2", 301)` and assert `headers?.["location"] === "/v2"`.
2. **Intermediate**: Wrap a handler throwing `new Error("raw")` with `createHttpErrorHandler({ environment: "production" })` and confirm `detail` equals `"An unexpected error occurred."` with zero stack trace leak.

<details>
<summary>Practice Solutions</summary>

```ts
import { HttpResponse, createHttpErrorHandler, type HttpRequest } from "@rovixjs/http";

console.log(HttpResponse.redirect("/v2", 301).headers?.["location"]);

const req: HttpRequest = {
  body: (async function* () {})(),
  headers: {},
  method: "GET",
  signal: new AbortController().signal,
  url: "/test",
};

const handler = createHttpErrorHandler({ environment: "production" });
console.log((await handler(new Error("Internal password=123"), req)).body);
```

</details>

---

## Troubleshooting

| Symptom                                     | Cause                              | Solution                                                         |
| :------------------------------------------ | :--------------------------------- | :--------------------------------------------------------------- |
| `MiddlewareContinuationError("repeated")`   | Middleware invoked `next()` twice  | Store `await next()` in a variable instead of calling twice.     |
| `HttpResponseError` setting response header | Header value contains `\r` or `\n` | Sanitize user strings before placing values in response headers. |

---

## Full Guides

- [HTTP and Error Handling Guide](../../docs/guides/http-and-error-handling.md)
- [Request Body & Data Parsing Guide](../../docs/architecture/body-parsing.md)
