# Request Body & Data Parsing in RovixJS

This guide explains how request body parsing works in RovixJS, covering architectural concepts, supported content types, size limit enforcement, streaming resource management, security best practices, hands-on practice, and a complete mini-project.

---

## 1. What Are Request Bodies & Why Parsing Is Necessary

In HTTP, client requests using methods such as `POST`, `PUT`, `PATCH`, and `DELETE` often carry a payload known as the **request body**. In raw Node.js HTTP servers, incoming request bodies arrive as a continuous stream of binary chunks (`AsyncIterable<Uint8Array>`).

Before application business logic can process this data, it must be:

1. **Collected & Bounded**: Streamed with strict size limits to prevent out-of-memory denial-of-service (DoS).
2. **Decoded**: Converted from raw binary bytes into Unicode strings according to character encodings (e.g., UTF-8, ISO-8859-1).
3. **Structured & Validated**: Deserialized into strongly typed JavaScript data structures (such as JSON objects, URL-encoded dictionaries, or multipart form fields and files).

---

## 2. Core RovixJS Philosophy

RovixJS adopts a **zero-dependency, memory-bounded, lazy-by-default** approach to request bodies (`ADR-034`):

- **Zero Third-Party Runtime Dependencies**: All parsing algorithms (including JSON sanitization, URL decoding, and multipart parsing) use pure Node.js built-ins.
- **Lazy Evaluation**: Routes that do not access request bodies (such as `GET`, `HEAD`, and static routes) incur zero parsing overhead and zero allocations.
- **Single-Consumption Guarantee**: Raw streams in Node.js can only be read once. RovixJS coordinates stream reading through `WeakMap`-backed promise coalescing, allowing multiple handlers, middleware, or validation layers to access the parsed body safely.
- **Defensive Immutability & Prototype Safety**: All parsed dictionaries are built with null prototypes (`Object.create(null)`) and stripped of dangerous keys (`__proto__`, `constructor`, `prototype`).

---

## 3. Supported Content Types

RovixJS provides first-class support for the four primary HTTP body content types:

| Content-Type                        | Parser Method          | Returned Structure                                                   |
| :---------------------------------- | :--------------------- | :------------------------------------------------------------------- |
| `application/json`, `*/*+json`      | `ctx.readJson<T>()`    | Deserialized & sanitized JavaScript object / array / primitive       |
| `text/*` (plain, html, csv)         | `ctx.readText()`       | Decoded UTF-8 string (or charset specified in header)                |
| `application/x-www-form-urlencoded` | `ctx.readUrlEncoded()` | Form dictionary with repeated keys as arrays                         |
| `multipart/form-data`               | `ctx.readMultipart()`  | Object containing `{ fields, files }` with metadata and file buffers |

---

## 4. Accessing Parsed Data

RovixJS provides three complementary ways to access parsed request bodies:

### Style 1: Direct Async Context Methods (Recommended for Targeted Handlers)

**File:** `src/direct-readers.ts`

```ts
import { createApplication } from "@rovixjs-internal/node";

const app = createApplication();

// 1. JSON Body
app.post("/api/users", async (ctx) => {
  const user = await ctx.readJson<{ name: string; email: string }>();
  return ctx.json({ id: 1, ...user }, 201);
});

// 2. Text Body
app.post("/api/logs", async (ctx) => {
  const logMessage = await ctx.readText();
  return ctx.json({ bytes: Buffer.byteLength(logMessage, "utf8") });
});

// 3. URL-Encoded Form
app.post("/api/login", async (ctx) => {
  const form = await ctx.readUrlEncoded();
  const username = form["username"];
  const hasPassword = typeof form["password"] === "string" && form["password"].length > 0;
  return ctx.json({ status: hasPassword ? "authenticated" : "missing-password", username });
});

// 4. Multipart Uploads
app.post("/api/upload", async (ctx) => {
  const multipart = await ctx.readMultipart();
  const username = multipart.fields["username"];
  const avatar = multipart.files[0];

  return ctx.json({
    avatarFilename: avatar?.filename,
    avatarSize: avatar?.size,
    username,
  });
});

export { app };
```

### Style 2: Automatic Content-Type Negotiation (`ctx.parseBody()`)

If an endpoint accepts multiple content types, `ctx.parseBody()` automatically inspects the `Content-Type` header and delegates to the appropriate parser:

```ts
import { createApplication } from "@rovixjs-internal/node";

const app = createApplication();

app.post("/api/webhook", async (ctx) => {
  // Automatically parses JSON, Form, or Text based on Content-Type
  const payload = await ctx.parseBody();
  return ctx.json({ received: payload });
});

export { app };
```

### Style 3: Pre-Parsing Middleware (`bodyParser`)

You can enable automatic body pre-parsing globally or per route:

```ts
import { bodyParser, createApplication } from "@rovixjs-internal/node";

// Globally via application options:
const globalApp = createApplication({
  bodyParser: true, // or { limit: 2 * 1024 * 1024 }
});

// Or via middleware:
const customApp = createApplication();
customApp.use(bodyParser());

customApp.post("/api/items", (ctx) => {
  // Synchronously available on ctx.body after middleware executes
  const item = ctx.body as { name: string; price: number };
  return ctx.json({ saved: item });
});

export { customApp, globalApp };
```

---

## 5. Request Body Size Limits

To prevent memory exhaustion and denial-of-service attacks, RovixJS enforces strict size limits:

- **Default Limits**:
  - `DEFAULT_MAX_BODY_BYTES = 1_048_576` (1 MB) for JSON, Text, and URL-encoded payloads.
  - `DEFAULT_MAX_MULTIPART_BYTES = 10_485_760` (10 MB) for Multipart file uploads.
  - `DEFAULT_MAX_FILE_SIZE = 10_485_760` (10 MB), `DEFAULT_MAX_FIELDS_SIZE = 1_048_576` (1 MB), `DEFAULT_MAX_FIELDS = 1000`, `DEFAULT_MAX_FILES = 10`.

### How Size Limits Are Enforced

1. **Fast-Fail on Content-Length**: If the client provides a `Content-Length` header exceeding the configured limit, RovixJS rejects the request immediately with `413 Payload Too Large` without reading any stream chunks.
2. **Chunk-Level Streaming Bounds**: For chunked transfer encoding (where `Content-Length` is absent) or deceitful headers (where the client claims a small size but sends more bytes), RovixJS tracks total bytes chunk-by-chunk. As soon as the byte limit is exceeded, stream iteration aborts immediately, throwing `PayloadTooLargeError` (`ROVIX_BODY_TOO_LARGE`).

### Customizing Limits

```ts
import { bodyParser, createApplication } from "@rovixjs-internal/node";

const app = createApplication();

// Per-request options
app.post("/api/large-import", async (ctx) => {
  const data = await ctx.readJson<readonly unknown[]>({ maxBytes: 5 * 1024 * 1024 }); // 5 MB
  return ctx.json({ count: data.length });
});

// In middleware
app.post("/api/uploads", { middleware: [bodyParser({ limit: 20 * 1024 * 1024 })] }, (ctx) =>
  ctx.json({ ok: true }),
);

export { app };
```

---

## 6. Multipart & File Uploads

RovixJS includes a zero-dependency multipart parser compliant with RFC 7578 and RFC 2046 (`@rovixjs-internal/http`, re-exported by `@rovixjs-internal/router` and `@rovixjs-internal/node`):

```ts
export interface MultipartFile {
  readonly contentType: string;
  readonly data: Buffer;
  readonly filename: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly name: string;
  readonly size: number;
}

export interface MultipartData {
  readonly fields: Readonly<Record<string, string | readonly string[]>>;
  readonly files: readonly MultipartFile[];
}
```

### Path Traversal Defense (`sanitizeFilename`)

File parts automatically sanitize filenames using `sanitizeFilename(rawName)`:

- Strips directory traversal (`../../etc/passwd` becomes `passwd`).
- Strips Windows absolute device paths (`C:\Windows\calc.exe` becomes `calc.exe`).
- Strips control characters and null bytes (`\0`).

---

## 7. Function Reference (`@rovixjs-internal/http` / `@rovixjs-internal/node`)

| Function                                              | Purpose                                                                      | Key Options / Returns                                                  |
| :---------------------------------------------------- | :--------------------------------------------------------------------------- | :--------------------------------------------------------------------- |
| `readBodyBuffer(request, options?)`                   | Collects raw `Buffer` enforcing `maxBytes` during streaming                  | Throws `PayloadTooLargeError` (`413`) or `RequestTimeoutError` (`408`) |
| `readJsonBody<T>(request, options?)`                  | Reads & parses JSON safely stripping `__proto__`/`constructor`/`prototype`   | `{ maxBytes?, allowEmpty?, strictMediaType? }`                         |
| `readTextBody(request, options?)`                     | Decodes UTF-8 or header charset text payloads safely                         | `{ maxBytes?, encoding? }`                                             |
| `readUrlEncodedBody<T>(request, options?)`            | Parses form payloads with prototype-safe keys & array accumulation           | `{ maxBytes?, maxKeys? }`                                              |
| `readMultipartBody(request, options?)`                | Streams & splits multipart boundary parts into `{ fields, files }`           | `{ maxBytes?, maxTotalBytes?, maxFiles?, maxFileSize?, maxFields? }`   |
| `parseRequestBody<T>(request, options?)`              | Content-Type dispatcher backed by `WeakMap` promise coalescing               | Returns cached/parsed value across repeated middleware calls           |
| `bodyParser(options?)` / `createBodyParserMiddleware` | Pre-populates `ctx.body` before route handlers run                           | `{ limit?, maxBytes?, ...ParseBodyOptions }`                           |
| `sanitizeFilename(filename)`                          | Strips paths, Windows prefixes, and control characters from upload filenames | Returns safe single basename string                                    |
| `parseMediaType(headerValue)`                         | Extracts normalized type, charset, and boundary parameters                   | Returns `ParsedMediaType` (`type`, `parameters`, etc.)                 |

---

## 8. Schema Validation Integration

RovixJS's `createValidationMiddleware` automatically integrates with request body parsing. If a `body` schema validator is configured and `ctx.body` has not been pre-parsed, the middleware automatically calls `ctx.parseBody()`:

```ts
import { createApplication } from "@rovixjs-internal/node";
import { createValidationMiddleware, getValidatedData } from "@rovixjs-internal/validation";

const app = createApplication();

app.post(
  "/api/products",
  {
    middleware: [
      createValidationMiddleware({
        body: (data) => {
          const rec = data as { title?: unknown; price?: unknown };
          if (typeof rec.title !== "string" || rec.title.length === 0) {
            throw new Error("Title is required");
          }
          const price = Number(rec.price);
          if (Number.isNaN(price) || price <= 0) {
            throw new Error("Price must be a positive number");
          }
          return { price, title: rec.title };
        },
      }),
    ],
  },
  (ctx) => {
    const validated = getValidatedData<{ body: { price: number; title: string } }>(ctx);
    return ctx.json({ created: true, product: validated.body }, 201);
  },
);

export { app };
```

---

## 9. Hands-on Practice

### Exercise 1 (Beginner): Prototype-Pollution Defense Verification

- **Objective**: Confirm `readJsonBody` strips `__proto__` and `constructor` keys from untrusted JSON.
- **Requirements**: Send a JSON string `{"name":"Ada","__proto__":{"isAdmin":true}}` through `app.post("/safe", ...)` and verify `Object.prototype` remains unpolluted (`({} as { isAdmin?: unknown }).isAdmin === undefined`).

### Exercise 2 (Intermediate): Strict Tight Payload Bounds (`413 Payload Too Large`)

- **Objective**: Protect a webhook endpoint with a 128-byte cap.
- **Requirements**: Configure `ctx.readText({ maxBytes: 128 })`, post a 50-byte body (`200 OK`) and a 300-byte body (`413` with code `"ROVIX_BODY_TOO_LARGE"`).

<details>
<summary>Solutions for Exercises 1 and 2</summary>

**Solution 1 (`src/exercises/ex1-proto-safe.ts`):**

```ts
import { createApplication } from "@rovixjs-internal/node";

const app = createApplication();
app.post("/safe", async (ctx) => {
  const payload = await ctx.readJson<Record<string, unknown>>();
  return ctx.json({
    keys: Object.keys(payload),
    polluted: ({} as { isAdmin?: unknown }).isAdmin ?? false,
  });
});

const addr = await app.listen(0, "127.0.0.1");
const res = await fetch(`http://${addr.host}:${String(addr.port)}/safe`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: '{"name":"Ada","__proto__":{"isAdmin":true}}',
});
console.log(res.status, await res.json());
await app.shutdown();
```

**Solution 2 (`src/exercises/ex2-body-limit.ts`):**

```ts
import { createApplication } from "@rovixjs-internal/node";

const app = createApplication();
app.post("/hook", async (ctx) => {
  const text = await ctx.readText({ maxBytes: 128 });
  return ctx.json({ length: text.length });
});

const addr = await app.listen(0, "127.0.0.1");
const baseUrl = `http://${addr.host}:${String(addr.port)}`;

const small = await fetch(`${baseUrl}/hook`, { method: "POST", body: "hello" });
const large = await fetch(`${baseUrl}/hook`, { method: "POST", body: "x".repeat(300) });

console.log("Small:", small.status, await small.json());
console.log("Large:", large.status, await large.json());
await app.shutdown();
```

</details>

---

## 10. Mini Project Tutorial: Streaming Upload and Webhook Intake Endpoint

### 1. Project Objective

Build a mini service supporting both strict JSON webhook ingestion (`maxBytes: 4096`) and multipart document uploads (`readMultipart({ maxFiles: 2, maxFileSize: 65536 })`) returning sanitized filenames and byte sizes without touching disk.

**File:** `src/upload-intake.ts`

```ts
import { createApplication, sanitizeFilename } from "@rovixjs-internal/node";

const app = createApplication();

app.post("/intake/webhook", async (ctx) => {
  const event = await ctx.readJson<{ eventType?: string; id?: string }>({ maxBytes: 4096 });
  return ctx.json({
    accepted: true,
    eventType: event.eventType ?? "unknown",
    id: event.id ?? null,
  });
});

app.post("/intake/documents", async (ctx) => {
  const form = await ctx.readMultipart({ maxFiles: 2, maxFileSize: 65_536 });
  const files = form.files.map((file) => ({
    field: file.name,
    safeName: sanitizeFilename(file.filename),
    size: file.size,
    contentType: file.contentType,
  }));

  return ctx.json({ fields: form.fields, files }, 201);
});

const addr = await app.listen(0, "127.0.0.1");
const baseUrl = `http://${addr.host}:${String(addr.port)}`;

try {
  const formData = new FormData();
  formData.append("category", "invoice");
  formData.append(
    "doc",
    new Blob(["invoice-contents"], { type: "text/plain" }),
    "../../etc/invoice.txt",
  );

  const uploadRes = await fetch(`${baseUrl}/intake/documents`, {
    method: "POST",
    body: formData,
  });
  console.log("Upload result:", uploadRes.status, await uploadRes.json());
} finally {
  await app.shutdown();
}
```

### Expected Result

`"safeName"` evaluates cleanly to `"invoice.txt"` with `"size": 16` (`201 Created`), completely stripping `../../etc/`.

---

## 11. Error Handling, Troubleshooting & Security Recommendations

| Condition              | Status Code                  | Error Code                         | Description                                 |
| :--------------------- | :--------------------------- | :--------------------------------- | :------------------------------------------ |
| Malformed JSON syntax  | `400 Bad Request`            | `ROVIX_INVALID_JSON`               | SyntaxError during JSON parsing             |
| Empty JSON body        | `400 Bad Request`            | `ROVIX_BODY_EMPTY`                 | Empty payload when `allowEmpty: false`      |
| Malformed URL-encoding | `400 Bad Request`            | `ROVIX_MALFORMED_URLENCODED`       | Invalid percent-encoding (`%ZZ`)            |
| Unsupported encoding   | `400 Bad Request`            | `ROVIX_UNSUPPORTED_ENCODING`       | Charset not supported by Node.js Buffer     |
| Missing boundary       | `400 Bad Request`            | `ROVIX_MULTIPART_MISSING_BOUNDARY` | Multipart header missing boundary parameter |
| Malformed multipart    | `400 Bad Request`            | `ROVIX_MALFORMED_MULTIPART`        | Truncated boundary or missing delimiters    |
| Payload too large      | `413 Payload Too Large`      | `ROVIX_BODY_TOO_LARGE`             | Stream exceeds configured byte limit        |
| Unsupported media type | `415 Unsupported Media Type` | `ROVIX_UNSUPPORTED_MEDIA_TYPE`     | Body media type unsupported by parser       |
| Missing Content-Type   | `415 Unsupported Media Type` | `ROVIX_MISSING_CONTENT_TYPE`       | Non-empty request body without Content-Type |
| Client abort / timeout | `408 Request Timeout`        | `ROVIX_REQUEST_ABORTED`            | Socket closed or aborted during streaming   |

### Security Recommendations

1. **Always Set Explicit Limits on Sensitive Endpoints**: Constrain `maxBytes` on auth/login/webhook routes.
2. **Inspect Magic Bytes**: Do not trust client `Content-Type` headers alone for binary file validation.
3. **Sanitize Filenames**: Always use `sanitizeFilename` or UUID storage keys.
4. **Combine with Validation**: Pair body parsing with `createValidationMiddleware`.

---

## 12. Related Documentation

- **Schema Validation**: [Validation Guide](../guides/validation.md)
- **HTTP & RFC 7807 Errors**: [HTTP and Error Handling](../guides/http-and-error-handling.md)
- **Security Hardening**: [Security Guide](../guides/security.md)
