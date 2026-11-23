# Request Body & Data Parsing in RovixJS

This guide explains how request body parsing works in RovixJS, covering architectural concepts, supported content types, size limit enforcement, streaming resource management, security best practices, and practical TypeScript examples.

---

## 1. What Are Request Bodies & Why Parsing Is Necessary

In HTTP, client requests using methods such as `POST`, `PUT`, `PATCH`, and `DELETE` often carry a payload known as the **request body**. In raw Node.js HTTP servers, incoming request bodies arrive as a continuous stream of binary chunks (`AsyncIterable<Uint8Array>`).

Before application business logic can process this data, it must be:

1. **Collected & Bounded**: Streamed with strict size limits to prevent out-of-memory denial-of-service (DoS).
2. **Decoded**: Converted from raw binary bytes into Unicode strings according to character encodings (e.g., UTF-8, ISO-8859-1).
3. **Structured & Validated**: Deserialized into strongly typed JavaScript data structures (such as JSON objects, URL-encoded dictionaries, or multipart form fields and files).

---

## 2. Core RovixJS Philosophy

RovixJS adopts a **zero-dependency, memory-bounded, lazy-by-default** approach to request bodies:

- **Zero Third-Party Runtime Dependencies**: All parsing algorithms (including JSON sanitization, URL decoding, and multipart multipart parsing) use pure Node.js built-ins.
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
  return ctx.empty(204);
});

// 3. URL-Encoded Form
app.post("/api/login", async (ctx) => {
  const form = await ctx.readUrlEncoded();
  const username = form["username"];
  const password = form["password"];
  return ctx.json({ status: "authenticated" });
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
```

### Style 2: Automatic Content-Type Negotiation (`ctx.parseBody()`)

If an endpoint accepts multiple content types, `ctx.parseBody()` automatically inspects the `Content-Type` header and delegates to the appropriate parser:

```ts
app.post("/api/webhook", async (ctx) => {
  // Automatically parses JSON, Form, or Text based on Content-Type
  const payload = await ctx.parseBody();
  return ctx.json({ received: payload });
});
```

### Style 3: Pre-Parsing Middleware (`bodyParser`)

You can enable automatic body pre-parsing globally or per route:

```ts
// Globally via application options:
const app = createApplication({
  bodyParser: true, // or { limit: 2 * 1024 * 1024 }
});

// Or via middleware:
import { bodyParser } from "@rovixjs-internal/node";
app.use(bodyParser());

app.post("/api/items", (ctx) => {
  // Synchronously available on ctx.body after middleware executes
  const item = ctx.body as { name: string; price: number };
  return ctx.json({ saved: item });
});
```

---

## 5. Request Body Size Limits

To prevent memory exhaustion and denial-of-service attacks, RovixJS enforces strict size limits:

- **Default Limits**:
  - `DEFAULT_MAX_BODY_BYTES = 1_048_576` (1 MB) for JSON, Text, and URL-encoded payloads.
  - `DEFAULT_MAX_MULTIPART_BYTES = 10_485_760` (10 MB) for Multipart file uploads.

### How Size Limits Are Enforced

1. **Fast-Fail on Content-Length**: If the client provides a `Content-Length` header exceeding the configured limit, RovixJS rejects the request immediately with `413 Payload Too Large` without reading any stream chunks.
2. **Chunk-Level Streaming Bounds**: For chunked transfer encoding (where `Content-Length` is absent) or deceitful headers (where the client claims a small size but sends more bytes), RovixJS tracks total bytes chunk-by-chunk. As soon as the byte limit is exceeded, stream iteration aborts immediately, throwing `PayloadTooLargeError` (`ROVIX_BODY_TOO_LARGE`).

### Customizing Limits

```ts
// Per-request options
app.post("/api/large-import", async (ctx) => {
  const data = await ctx.readJson({ maxBytes: 5 * 1024 * 1024 }); // 5 MB
  return ctx.json({ count: data.length });
});

// In middleware
app.post("/api/uploads", { middleware: [bodyParser({ limit: 20 * 1024 * 1024 })] }, (ctx) =>
  ctx.json({ ok: true }),
);
```

---

## 6. Multipart & File Uploads

RovixJS includes a zero-dependency multipart parser compliant with RFC 7578 and RFC 2046:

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

### Path Traversal Defense

File parts automatically sanitize filenames using `sanitizeFilename`:

- Strips directory traversal (`../../etc/passwd` becomes `passwd`).
- Strips Windows absolute device paths (`C:\Windows\calc.exe` becomes `calc.exe`).
- Strips control characters and null bytes (`\0`).

### Multipart Limits

```ts
const data = await ctx.readMultipart({
  maxFields: 100, // Maximum number of non-file fields (default 1000)
  maxFieldsSize: 512 * 1024, // Total size of all text fields (default 1MB)
  maxFileSize: 5 * 1024 * 1024, // Max size per file (default 10MB)
  maxFiles: 5, // Maximum number of files (default 10)
  maxTotalBytes: 15 * 1024 * 1024, // Overall multipart request limit (default 10MB)
});
```

---

## 7. Schema Validation Integration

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
    // Access validated, strongly typed body
    const validated = getValidatedData<{ body: { price: number; title: string } }>(ctx);
    return ctx.json({ created: true, product: validated.body }, 201);
  },
);
```

---

## 8. Error Handling & Status Codes

All parsing failures generate RFC 7807 Problem Details (`application/problem+json`):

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

---

## 9. Security Recommendations

1. **Always Set Explicit Limits on Sensitive Endpoints**: For public endpoints, constrain `maxBytes` to the smallest acceptable payload (e.g., 64 KB for login/auth endpoints).
2. **Never Trust File Extensions or Content-Type from Clients**: Always inspect magic bytes or validate MIME types independently when handling file uploads.
3. **Use Sanitized Filenames**: Never concatenate raw `file.filename` directly into filesystem paths. Always use `sanitizeFilename` or generate random UUID storage keys.
4. **Validate Schemas Immediately After Parsing**: Combine body reading with schema validation (`createValidationMiddleware`) to enforce structure and field constraints before domain execution.
