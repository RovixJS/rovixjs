# Phase 07: Request Body & Data Parsing Foundation — Delivery Report

Date: 2026-11-23  
Status: Verified & Completed  
Author: RovixJS Core Team

---

## 1. Executive Summary

Phase 07 delivers the official **Request Body & Data Parsing Foundation** for RovixJS. It builds a secure, memory-efficient, content-type aware data parsing engine integrated naturally into `@rovixjs-internal/http`, `@rovixjs-internal/router`, `@rovixjs-internal/node`, and `@rovixjs-internal/validation`.

The implementation strictly satisfies all core project invariants:

- **Zero Third-Party Runtime Dependencies**: Implemented entirely with pure ESM Node.js standards (`node:buffer`, `node:crypto`).
- **Single-Consumption Guarantee**: Request body streams are read safely with in-flight Promise coalescing and WeakMap-backed caching, eliminating stream exhaustion errors across middleware and handlers.
- **Bounded Memory & Stream Enforcement**: Stream limits are enforced dynamically per chunk to defend against unbounded memory allocation, protecting against chunked requests, misleading Content-Length headers, and slow-loris style accumulation.
- **Defensive Prototype-Pollution Hardening**: JSON and URL-encoded bodies are sanitized recursively, stripping `__proto__`, `constructor`, and `prototype` keys and constructing dictionaries with null prototypes (`Object.create(null)`).
- **Multipart/Form-Data Support**: Zero-dependency multipart parsing supporting form fields, repeated keys, file uploads with metadata, and path-traversal sanitization.

---

## 2. Delivered Capabilities & Architecture

### A. JSON Body Parsing (`readJsonBody`)

- **Comprehensive Value Support**: Parses valid JSON objects, arrays, numbers, booleans, strings, and `null`.
- **Structured Media Types**: Supports `application/json` and any structured syntax matching `application/*+json` (e.g. `application/problem+json`, `application/vnd.api+json`, `application/merge-patch+json`). Case-insensitive header inspection.
- **Malformed JSON Detection**: Catches syntax errors and truncated payloads, propagating HTTP `400 Bad Request` with RFC 7807 Problem Details (`ROVIX_INVALID_JSON`).
- **Empty Body Behavior**: Configurable via `allowEmpty: boolean`. Defaults to throwing `400 Bad Request` (`ROVIX_BODY_EMPTY`); when `allowEmpty: true`, returns `undefined`.
- **Deep Prototype Pollution Defense**: Strips `__proto__`, `constructor`, and `prototype` keys; reconstructs dictionaries with null prototypes.

### B. Text Body Parsing (`readTextBody`)

- **Encoding Negotiation**: Extracts `charset` from `Content-Type` headers (e.g. `charset=utf-8`, `charset=iso-8859-1`, `charset=ascii`, `charset=utf-16le`).
- **Unsupported Encoding Rejection**: Validates encodings against supported Node.js buffer encodings; unknown encodings throw `400 Bad Request` (`ROVIX_UNSUPPORTED_ENCODING`).
- **Empty Payload Predictability**: Empty text bodies return `""`.

### C. URL-Encoded Body Parsing (`readUrlEncodedBody`)

- **Standard Form Decoding**: Decodes `application/x-www-form-urlencoded` payloads, handling `+` as space and percent-encoded characters.
- **Repeated Form Keys**: Repeated keys are converted into frozen arrays (`tag=news&tag=sports` -> `{ tag: ["news", "sports"] }`).
- **Empty Form Values**: Predictably returns empty strings (`foo=&bar` -> `{ foo: "", bar: "" }`).
- **Malformed Percent-Encoding Protection**: Catches invalid URI sequences (e.g. `%ZZ`), throwing `400 Bad Request` (`ROVIX_MALFORMED_URLENCODED`).
- **Key Bounds & Prototype Safety**: Caps total keys via `maxKeys` (default 1000) and ignores prototype pollution keys on null-prototype objects.

### D. Multipart/Form-Data Foundation (`readMultipartBody`)

- **RFC 2046 Boundary Validation**: Validates boundary presence and format (1 to 70 valid characters from the RFC 2046 `bchars` set). Missing or invalid boundaries return `400 Bad Request` (`ROVIX_MULTIPART_MISSING_BOUNDARY` or `ROVIX_MULTIPART_INVALID_BOUNDARY`).
- **Field & File Extraction**:
  - Text fields extracted as UTF-8 strings, with repeated fields stored as arrays.
  - File parts extracted with metadata: `name`, `filename`, `contentType`, `size`, `data` (Buffer), and `headers`.
- **Path Traversal Defense**: Filenames are sanitized via `sanitizeFilename`: directory traversal sequences (`../../`, `..\..\`) and Windows absolute drive paths (`C:\`) are stripped, keeping only clean base filenames. Null bytes and control characters are stripped.
- **Bounded Allocations**:
  - `maxFileSize`: default 10 MB.
  - `maxFieldsSize`: default 1 MB.
  - `maxTotalBytes`: default 10 MB.
  - `maxFields`: default 1000.
  - `maxFiles`: default 10.
- **Malformed Payload Detection**: Truncated payloads or missing boundary terminators reject with `400 Bad Request` (`ROVIX_MALFORMED_MULTIPART`).

### E. Request Body Size Limits & Stream Enforcement

- **Safe Defaults**: 1 MB (`DEFAULT_MAX_BODY_BYTES = 1_048_576`) default limit for JSON, text, and URL-encoded bodies; 10 MB (`DEFAULT_MAX_MULTIPART_BYTES = 10_485_760`) for multipart.
- **Fast-Path Rejection**: If `Content-Length` header exceeds `maxBytes`, immediate rejection with `413 Payload Too Large` occurs before reading stream chunks.
- **Streaming Enforcement**: Iterates `request.body` chunk by chunk; as soon as accumulated bytes exceed `maxBytes`, stream iteration aborts immediately, throwing `PayloadTooLargeError` (`ROVIX_BODY_TOO_LARGE`). Protects against chunked requests and misleading `Content-Length` headers without unbounded memory accumulation.

### F. Content-Type Handling & Negotiation (`parseRequestBody`)

- **Safe Media Type Parser**: `parseMediaType` extracts essence and token/quoted parameters while trimming whitespace.
- **Automatic Content-Type Dispatch**:
  - `application/json` / `*/*+json` -> `readJsonBody`
  - `application/x-www-form-urlencoded` -> `readUrlEncodedBody`
  - `text/*` -> `readTextBody`
  - `multipart/form-data` -> `readMultipartBody`
- **Missing Content-Type**: Throws `415 Unsupported Media Type` (`ROVIX_MISSING_CONTENT_TYPE`) when a body is present. If `Content-Length: 0` or request method is `GET`/`HEAD`, returns `undefined`.
- **Unsupported Media Types**: Throws `415 Unsupported Media Type` (`ROVIX_UNSUPPORTED_MEDIA_TYPE`).

### G. Streaming, Single-Consumption & Resource Management

- **Single-Consumption Guarantee**: Body reading is coordinated through a `WeakMap<HttpRequest, RequestBodyCache>`.
- **Concurrent Request Coalescing**: Concurrent calls on the same request context share the active in-flight `Promise`, preventing race conditions and competing stream readers.
- **Cached Results**: Once read, raw buffers and parsed representations are cached on the context. Calling `ctx.readJson()` multiple times returns the cached result instantaneously.
- **Abort & Timeout Handling**: Aborted requests clean up resources and throw `RequestTimeoutError` (`ROVIX_REQUEST_ABORTED`).

### H. Developer API & Middleware Integration

- **HandlerContext Methods**:
  - `ctx.readJson<T>(options?)`: Asynchronously reads and parses JSON.
  - `ctx.readText(options?)`: Asynchronously reads decoded text.
  - `ctx.readUrlEncoded(options?)`: Asynchronously reads URL-encoded form data.
  - `ctx.readMultipart(options?)`: Asynchronously reads multipart fields and files.
  - `ctx.readBody(options?)`: Asynchronously reads the raw Buffer.
  - `ctx.parseBody<T>(options?)`: Asynchronously negotiates Content-Type and parses body.
  - `ctx.body`: Getter/setter accessing pre-parsed or cached body data.
- **Body Parser Middleware**:
  - `bodyParser(options?)`: Middleware pre-parsing bodies and populating `ctx.body`.
  - Application option: `createApplication({ bodyParser: true | options })` automatically mounts body parsing globally.
- **Validation Integration**:
  - `createValidationMiddleware({ body: schema })` automatically invokes `ctx.parseBody()` if `ctx.body` is not yet populated, providing seamless schema validation without manual `getBody` callbacks.

---

## 3. Public API Summary

| Export                             | Source Package                                                                 | Purpose                                |
| :--------------------------------- | :----------------------------------------------------------------------------- | :------------------------------------- |
| `readJsonBody<T>(req, opts)`       | `@rovixjs-internal/http`, `@rovixjs-internal/node`                             | Parse JSON request body                |
| `readTextBody(req, opts)`          | `@rovixjs-internal/http`, `@rovixjs-internal/node`                             | Parse text request body                |
| `readUrlEncodedBody(req, opts)`    | `@rovixjs-internal/http`, `@rovixjs-internal/node`                             | Parse URL-encoded form data            |
| `readMultipartBody(req, opts)`     | `@rovixjs-internal/http`, `@rovixjs-internal/node`                             | Parse multipart/form-data              |
| `readBodyBuffer(req, opts)`        | `@rovixjs-internal/http`, `@rovixjs-internal/node`                             | Read bounded raw Buffer                |
| `parseRequestBody<T>(req, opts)`   | `@rovixjs-internal/http`, `@rovixjs-internal/node`                             | Content-type negotiated auto parser    |
| `bodyParser(opts)`                 | `@rovixjs-internal/http`, `@rovixjs-internal/node`, `@rovixjs-internal/router` | Middleware for pre-parsing bodies      |
| `createBodyParserMiddleware(opts)` | `@rovixjs-internal/http`, `@rovixjs-internal/node`                             | Factory for body parser middleware     |
| `parseMediaType(header)`           | `@rovixjs-internal/http`, `@rovixjs-internal/node`                             | RFC 7231 / RFC 2045 media type parser  |
| `validateMultipartBoundary(b)`     | `@rovixjs-internal/http`, `@rovixjs-internal/node`                             | RFC 2046 boundary validator            |
| `sanitizeFilename(name)`           | `@rovixjs-internal/http`, `@rovixjs-internal/node`                             | File upload filename path sanitization |
| `DEFAULT_MAX_BODY_BYTES`           | `@rovixjs-internal/http`, `@rovixjs-internal/node`                             | 1 MB default limit constant            |
| `DEFAULT_MAX_MULTIPART_BYTES`      | `@rovixjs-internal/http`, `@rovixjs-internal/node`                             | 10 MB default multipart limit constant |

---

## 4. Verification & Test Evidence

A dedicated, comprehensive test suite was authored in `tests/body-parser.test.ts` (29 automated scenarios across 8 distinct suites).

Full workspace verification:

- **38 test files passed** (100%).
- **523 automated tests passed** (100%).
- **Lint check**: 0 errors, 0 warnings (`eslint . --max-warnings 0`).
- **Prettier check**: 100% matched formatting (`prettier --check .`).
- **Typecheck**: 0 errors (`tsc -b --pretty false`).
- **Package validation**: 13 packages validated for explicit exports and boundaries.
- **Consumer smoke test**: 13 packed packages verified in a clean ESM and TypeScript consumer.

---

## 5. Security & Performance Hardening

1. **Denial of Service (DoS) Protections**:
   - Immediate fast-path rejection on `Content-Length`.
   - Streaming accumulation with early break prevents unbounded memory buffers.
2. **Prototype Pollution**:
   - Keys `__proto__`, `constructor`, and `prototype` are stripped.
   - Objects are constructed using `Object.create(null)`.
3. **Directory Traversal**:
   - Uploaded filenames are stripped of all relative and absolute path segments.
4. **Information Leakage**:
   - RFC 7807 Problem Details return clean status codes, titles, and diagnostic codes without revealing internal parser stack traces.

---

## 6. Known Limitations & Deferred Work

- **Streaming File Disk Storage**: Multipart uploads are processed in bounded memory buffers (`maxFileSize`, `maxTotalBytes`). Streaming directly to external filesystem sinks or object storage is intentionally deferred to dedicated cloud/storage adapter phases in compliance with the Master Spec.
- **Compressed Bodies (`decompress`)**: Automatic `gzip` / `deflate` / `brotli` decompression of incoming bodies is deferred to a future content-encoding middleware phase to maintain zero-overhead streaming boundaries.
