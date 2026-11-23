# ADR-034: Phase 07 Request Body & Data Parsing Foundation

Status: Accepted  
Date: 2026-11-23  
Requirements: `HTTP-008`, `ARCH-001`, `ARCH-002`, `ARCH-005`, `ARCH-006`, `SEC-004`, `VISION-003`, `VISION-004`, `VISION-005`

## Context

RovixJS applications need a predictable, secure, and memory-efficient request body parsing foundation. The HTTP layer established in Phase 04 and the routing engine delivered in Phase 05 deliberately preserved raw streaming `AsyncIterable<Uint8Array>` request bodies to avoid unconditional buffering.

Developers building RESTful APIs, form endpoints, and file upload services require intuitive access to parsed request bodies without violating RovixJS's core architectural tenets:

- **Zero Third-Party Runtime Dependencies**: The core framework packages (`packages/http`, `packages/router`, `packages/node`, `packages/validation`, `packages/security`) must maintain zero third-party dependencies.
- **Single-Consumption Safety**: Incoming HTTP request streams in Node.js are single-use streams. Multiple middleware, validation layers, or route handlers attempting to read the body must not corrupt or exhaust the stream.
- **Bounded Memory & Stream Enforcement**: Body size limits must be enforced during stream reading rather than relying solely on client-supplied `Content-Length` headers, protecting worker threads from memory exhaustion attacks on chunked or missing-length requests.
- **Defensive Prototype-Pollution Hardening**: JSON and URL-encoded body parsers must strip or reject `__proto__`, `constructor`, and `prototype` keys and construct dictionaries with null prototypes (`Object.create(null)`).
- **Lazy Request-Time Evaluation**: Parsing must only execute when explicitly requested by route handlers, controllers, or body parser middleware, imposing zero allocation or CPU overhead on routes that do not inspect bodies.

## Decision

1. **Zero-Dependency Request Body Engine (`packages/http`):**
   - Implement the complete body parsing engine directly within `@rovixjs-internal/http` using standard Node.js primitives (`node:buffer`, `node:crypto`).
   - Deliver format-specific parsers:
     - `readJsonBody<T>(request, options)`: Parses JSON objects, arrays, numbers, booleans, strings, and null; supports structured JSON media types (`application/*+json`); detects malformed JSON with 400 Bad Request; strips prototype pollution.
     - `readTextBody(request, options)`: Decodes text payloads using content-type `charset` (e.g. `utf-8`, `iso-8859-1`/`latin1`, `ascii`, `utf-16le`); rejects unsupported encodings with 400 Bad Request.
     - `readUrlEncodedBody(request, options)`: Parses `application/x-www-form-urlencoded` forms; decodes spaces and percent-encoding; handles repeated keys as arrays; prevents prototype pollution.
     - `readMultipartBody(request, options)`: Parses `multipart/form-data`; validates RFC 2046 boundary syntax; extracts text fields and file parts with metadata (`name`, `filename`, `contentType`, `size`, `data`, `headers`); sanitizes filenames against directory traversal and Windows device path attacks.
     - `parseRequestBody<T>(request, options)`: Automatically negotiates content types, dispatching to the appropriate parser, and returning 415 Unsupported Media Type for unsupported types.

2. **Single-Consumption Guarantee & Promise Coalescing:**
   - Manage request body state via a `WeakMap<HttpRequest, RequestBodyCache>`.
   - Coalesce concurrent body reads on the same request context into a single in-flight `Promise<Buffer>`, preventing competing stream readers.
   - Cache resolved raw buffers and parsed bodies so subsequent reads return the cached result with zero duplicate stream consumption.

3. **Configurable Streaming Body Limits:**
   - Establish default limits: 1 MB (`DEFAULT_MAX_BODY_BYTES = 1_048_576`) for JSON/text/urlencoded payloads, and 10 MB (`DEFAULT_MAX_MULTIPART_BYTES = 10_485_760`) for multipart uploads.
   - Enforce fast-path rejection if incoming `Content-Length` exceeds the configured limit before reading stream chunks.
   - Enforce streaming chunk byte-length accumulation: immediately terminate stream iteration and throw `PayloadTooLargeError` (`ROVIX_BODY_TOO_LARGE`) upon exceeding the limit, preventing memory accumulation.

4. **Ergonomic HandlerContext & Application Integration:**
   - Expose first-class asynchronous methods on `HandlerContext` / `RouteContext`:
     - `ctx.readJson<T>(options?)`
     - `ctx.readText(options?)`
     - `ctx.readUrlEncoded(options?)`
     - `ctx.readMultipart(options?)`
     - `ctx.readBody(options?)`
     - `ctx.parseBody<T>(options?)`
     - `ctx.body`: Getter/setter providing access to the cached parsed body.
   - Provide `bodyParser(options?)` middleware for automatic pre-parsing.
   - Support `createApplication({ bodyParser: true | options })` to automatically attach body parsing globally.

5. **Validation Middleware Integration:**
   - Enhance `createValidationMiddleware`: if `context.body` is unparsed and a `body` schema is declared, automatically invoke `context.parseBody()` without requiring manual `getBody` boilerplate.

## Consequences

- The framework monorepo remains pure ESM and zero-dependency in all core packages.
- Developers have access to performant, secure, and intuitive request body parsing across functional handlers and class controllers.
- Applications are defended by default against memory exhaustion (DDoS), prototype pollution, malformed percent-encoding, and path traversal in file uploads.
- Full backward compatibility is preserved for all existing test suites and applications.
