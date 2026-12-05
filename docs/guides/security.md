# Security and Defense in Depth

## 1. Introduction

**RovixJS** (`@rovixjs/security`) embeds defense-in-depth middleware directly at the framework layer without third-party dependencies. Rather than sprinkling ad-hoc header checks across handlers, you compose compiled security headers, strict CORS rules, timing-safe double-submit CSRF protection, CIDR-verified proxy trust, request timeouts, and rate limiters cleanly around your router or route groups (`ADR-019`, `ADR-030`).

---

## 2. Core Concepts

### 2.1 Explicit Trust Boundaries

- **All external input is untrusted**: URLs, query parameters, `X-Forwarded-For`, cookies, JSON payloads, and multipart filenames are sanitized before reaching business logic.
- **Proxies are untrusted by default**: `trustProxy` defaults to `false`. Client IP resolution ignores `X-Forwarded-For` unless upstream proxy IPs match explicit CIDR ranges or trusted hop counts (`resolveClientIp`).
- **Headers unwind through errors**: `securityHeaders` and `cors` attach headers even when downstream handlers throw `HttpError` (`cause.withHeaders(...)`), so `401`, `403`, `404`, and `429` responses remain browser-compliant.
- **Application limits complement—not replace—edge WAFs (`ADR-019`)**: In-process rate limiting and streaming payload bounds protect worker memory and event loops, while volumetric network DDoS mitigation belongs at your load balancer or CDN edge.

---

## 3. Quick Start

**File:** `src/security-quickstart.ts`

```ts
import { createApplication } from "@rovixjs/node";
import { securityPreset } from "@rovixjs/security";

const app = createApplication();

app.use(
  securityPreset({
    headers: {
      strictTransportSecurity: { maxAge: 31_536_000, includeSubDomains: true },
    },
    cors: {
      origin: ["https://app.example.com"],
      credentials: true,
    },
    rateLimit: {
      maxRequests: 5,
      windowMs: 60_000,
    },
  }),
);

app.get("/public/ping", (ctx) => ctx.json({ ok: true }));

const addr = await app.listen(0, "127.0.0.1");
const res = await fetch(`http://${addr.host}:${String(addr.port)}/public/ping`, {
  headers: { origin: "https://app.example.com" },
});

console.log("Status:", res.status);
console.log("x-frame-options:", res.headers.get("x-frame-options"));
console.log("allow-origin:", res.headers.get("access-control-allow-origin"));
console.log("ratelimit-remaining:", res.headers.get("ratelimit-remaining"));
await app.shutdown();
```

---

## 4. Function & Class Reference

### `securityHeaders` & `compileSecurityHeaders`

Precompiles response security headers once at startup and injects them on normal responses and `HttpError` unwinds.

```ts
export function securityHeaders<TContext>(
  options?: SecurityHeadersOptions,
): HttpMiddleware<TContext>;
```

- **Included in `defaultSecurityHeaders`**: `x-content-type-options: nosniff`, `x-frame-options: DENY`, `referrer-policy: no-referrer`, `cross-origin-opener-policy: same-origin`, `cross-origin-resource-policy: same-origin`, `origin-agent-cluster: ?1`, `x-dns-prefetch-control: off`, `x-download-options: noopen`, `x-permitted-cross-domain-policies: none`.
- **Opt-In Policies**: Set `strictTransportSecurity` (`StrictTransportSecurityOptions`) and `contentSecurityPolicy` (`ContentSecurityPolicyOptions`) explicitly when ready to enforce HSTS/CSP (pass `false` to disable any individual header).

### `cors`

Configures strict Cross-Origin Resource Sharing with `204` preflight negotiation and `Vary: Origin` management.

```ts
export function cors<TContext>(options?: CorsOptions): HttpMiddleware<TContext>;
```

- **Defaults**: `origin: "*"`, `credentials: false`, `methods: ["GET", "HEAD", "PUT", "PATCH", "POST", "DELETE"]`.
- **Safety Invariant**: Throws `TypeError` immediately at configuration time if `credentials: true` is paired with `origin: "*"`.

### `csrf` & `generateCsrfToken`

Enforces Double Submit Cookie CSRF protection using UTF-8 normalized `crypto.timingSafeEqual`.

```ts
export function csrf<TContext>(options?: CsrfOptions): HttpMiddleware<TContext>;
export function generateCsrfToken(): string; // 32 random bytes as hex
```

- **Defaults**: `cookie.name = "rvx-csrf"`, `cookie.path = "/"`, `cookie.sameSite = "lax"`, `cookie.secure = true`, `ignoredMethods = ["GET", "HEAD", "OPTIONS"]`.
- **Behavior**: Safe methods issue a token cookie if absent; mutating methods compare the token cookie against `x-csrf-token` / `x-xsrf-token` (or custom `getToken(context)`), throwing `ForbiddenError` (`403`) on missing or mismatched tokens.
- **Local HTTP Dev Note**: Set `cookie: { secure: false }` over plain `http://127.0.0.1` in local development tools so non-TLS clients return the cookie.

### `compileProxyTrust`, `resolveClientIp`, `resolveClientProtocol`

Safely parses `X-Forwarded-For` and `X-Forwarded-Proto` headers only when the immediate TCP socket peer matches your trust policy (`boolean | number | readonly string[] | ((ip: string) => boolean)`). Normalizes IPv4-mapped IPv6 addresses (`::ffff:10.0.0.1`) and CIDR subnets (e.g. `10.0.0.0/8`).

**File:** `src/proxy-check.ts`

```ts
import { resolveClientIp, resolveClientProtocol } from "@rovixjs/security";
import type { HttpRequest } from "@rovixjs/http";

const proxiedRequest: HttpRequest = {
  body: (async function* () {})(),
  headers: {
    "x-forwarded-for": "198.51.100.24, 10.0.1.5",
    "x-forwarded-proto": "https",
  },
  method: "GET",
  signal: new AbortController().signal,
  url: "/",
};

// With default trustConfig = false, spoofed headers are ignored.
console.log("Untrusted:", resolveClientIp(proxiedRequest, false));
console.log("1 trusted hop:", resolveClientIp(proxiedRequest, 1));
console.log("Trusted subnet:", resolveClientIp(proxiedRequest, ["10.0.0.0/8", "127.0.0.1"]));
console.log("Proto (subnet):", resolveClientProtocol(proxiedRequest, ["10.0.0.0/8", "127.0.0.1"]));
```

### `rateLimit` & Class `MemoryRateLimitStore`

Sliding-bucket rate limiter setting `ratelimit-limit`, `ratelimit-remaining`, and `ratelimit-reset` headers, and throwing `TooManyRequestsError` (`429`, `ROVIX_RATE_LIMITED`, `retry-after >= 1`) when `maxRequests` is exceeded.

```ts
export class MemoryRateLimitStore implements RateLimitStore {
  constructor(cleanupIntervalMs?: number); // default: 60_000 (unref'd timer)
  increment(key: string, windowMs: number, maxRequests: number): RateLimitResult;
  reset(key: string): void;
  dispose(): void;
}
```

- **`rateLimit` Defaults**: `windowMs: 60_000`, `maxRequests: 100`, `trustProxy: false`, `message: "Too many requests, please try again later."`.
- **Scaling Note**: For multi-instance deployments, pass `RedisRateLimitStore` (compatible with both `ioredis` and `node-redis` via `RedisClientLike` with zero runtime dependency) and configure `failureMode: "fail-closed"` (default `503`) or `"fail-open"` plus optional `onStoreError`. `MemoryRateLimitStore` also enforces a configurable `maxKeys` bound (default `10_000`) to prevent unbounded memory growth.

### `requestTimeout`, Streaming Body Helpers & `securityPreset`

- `requestTimeout(timeoutMs)`: Throws `TypeError` for `<= 0` or non-finite values; rejects with `RequestTimeoutError` (`408`) if downstream execution exceeds `timeoutMs`.
- `readBody`, `readTextBody`, `readJsonBody`, `defaultMaxBodyBytes` (`1_048_576`): Streaming payload limit helpers enforcing `413 Payload Too Large` without full buffering.
- `securityPreset({ headers, cors, rateLimit })`: Convenience composer running `securityHeaders` -> optional `cors` -> optional `rateLimit`. Compose `csrf`, `requestTimeout`, and body limits separately where needed.

---

## 5. Hands-on Practice

### Exercise 1 (Beginner): Reject Unsafe CORS Credentials + Wildcard

- **Objective**: Verify `cors()` prevents insecure wildcard credential configuration at startup.
- **Requirements**: Call `cors({ origin: "*", credentials: true })` inside `try/catch` and verify it throws `TypeError`. Then configure a working allowlist `origin: ["https://studio.rovixjs.dev"]`.

### Exercise 2 (Intermediate): Rate-Limit Enforcement & Custom `RateLimitStore` Cleanup

- **Objective**: Enforce a `maxRequests: 2` limit, observe `429` + `retry-after`, and clean up the store cleanly at shutdown.
- **Requirements**:
  1. Instantiate `const store = new MemoryRateLimitStore()`.
  2. Mount `rateLimit({ maxRequests: 2, windowMs: 10_000, store })`.
  3. Register `store.dispose()` in `initialize(ctx) { ctx.registerResource({ name: "rate-limit-store", dispose: () => store.dispose() }); }`.
  4. Send 3 requests and confirm the 3rd returns HTTP `429` with `retry-after >= "1"`.

<details>
<summary>Solutions for Exercises 1 and 2</summary>

**Solution 1 (`src/exercises/ex1-cors-guard.ts`):**

```ts
import { cors } from "@rovixjs/security";

try {
  cors({ origin: "*", credentials: true });
} catch (error) {
  console.log("Misconfiguration rejected:", error instanceof TypeError, (error as Error).message);
}

const safeCors = cors({ origin: ["https://studio.rovixjs.dev"], credentials: true });
console.log("Safe CORS middleware ready:", typeof safeCors === "function");
```

**Solution 2 (`src/exercises/ex2-rate-limit.ts`):**

```ts
import { createApplication } from "@rovixjs/node";
import { MemoryRateLimitStore, rateLimit } from "@rovixjs/security";

const store = new MemoryRateLimitStore(5_000);

const app = createApplication({
  initialize(ctx) {
    ctx.registerResource({
      name: "rate-limit-store",
      dispose() {
        store.dispose();
      },
    });
  },
});

app.use(rateLimit({ maxRequests: 2, windowMs: 10_000, store }));
app.get("/api/data", (ctx) => ctx.json({ ok: true }));

const addr = await app.listen(0, "127.0.0.1");
const baseUrl = `http://${addr.host}:${String(addr.port)}`;

for (const idx of [1, 2, 3]) {
  const res = await fetch(`${baseUrl}/api/data`);
  console.log(`Req #${String(idx)}:`, res.status, "retry-after:", res.headers.get("retry-after"));
}

await app.shutdown();
```

</details>

---

## 6. Mini Project Tutorial: Hardened Public Gateway API

### 1. Project Objective

Build a hardened HTTP API combining `securityPreset` (strict CSP, CORS allowlist, per-IP rate limiting via `MemoryRateLimitStore`), `requestTimeout`, and Double Submit Cookie `csrf` protection on state-changing routes.

### 2. Directory Structure

```text
hardened-gateway/
└── src/
    └── server.ts
```

### 3. Complete Source Code

**File:** `src/server.ts`

```ts
import { createApplication } from "@rovixjs/node";
import {
  MemoryRateLimitStore,
  csrf,
  generateCsrfToken,
  requestTimeout,
  resolveClientIp,
  securityPreset,
} from "@rovixjs/security";

const limitStore = new MemoryRateLimitStore();

const app = createApplication({
  bodyParser: { maxBytes: 16_384 },
  initialize(ctx) {
    ctx.registerResource({
      name: "security-rate-limit-store",
      dispose() {
        limitStore.dispose();
      },
    });
  },
});

app.use(requestTimeout(5_000));
app.use(
  securityPreset({
    headers: {
      contentSecurityPolicy: {
        directives: { "default-src": ["'self'"] },
      },
    },
    cors: {
      origin: "https://trusted.example.com",
      credentials: true,
    },
    rateLimit: {
      maxRequests: 10,
      store: limitStore,
      windowMs: 60_000,
    },
  }),
);

// Public read route + CSRF bootstrap endpoint
app.get("/csrf-token", (ctx) => {
  const token = generateCsrfToken();
  return ctx.json(
    { csrfToken: token, clientIp: resolveClientIp(ctx.request, ["127.0.0.1"]) },
    {
      statusCode: 200,
      headers: {
        "set-cookie": `rvx-csrf=${token}; Path=/; SameSite=Lax`,
      },
    },
  );
});

// Mutating route group protected by Double Submit Cookie CSRF
app.group(
  "/account",
  {
    middleware: [csrf({ cookie: { secure: false } })],
  },
  (account) => {
    account.post("/profile", async (ctx) => {
      const payload = await ctx.readJson<{ displayName?: string }>();
      return ctx.json({ updated: true, displayName: payload?.displayName ?? "Anonymous" });
    });
  },
);

const addr = await app.listen(0, "127.0.0.1");
const baseUrl = `http://${addr.host}:${String(addr.port)}`;

try {
  const blockedPost = await fetch(`${baseUrl}/account/profile`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://trusted.example.com" },
    body: JSON.stringify({ displayName: "Ada" }),
  });

  const tokenRes = await fetch(`${baseUrl}/csrf-token`);
  const { csrfToken } = (await tokenRes.json()) as { csrfToken: string };

  const validPost = await fetch(`${baseUrl}/account/profile`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      cookie: `rvx-csrf=${csrfToken}`,
      origin: "https://trusted.example.com",
      "x-csrf-token": csrfToken,
    },
    body: JSON.stringify({ displayName: "Ada" }),
  });

  console.log(
    "Missing CSRF:",
    blockedPost.status,
    blockedPost.headers.get("access-control-allow-origin"),
  );
  console.log("Valid CSRF:", validPost.status, await validPost.json());
} finally {
  await app.shutdown();
}
```

### 4. Expected Results

- `POST /account/profile` without token returns `403 Forbidden` while STILL carrying `access-control-allow-origin: https://trusted.example.com` and security headers because headers unwind across `HttpError`.
- After fetching `/csrf-token` and passing matching cookie + `x-csrf-token`, `POST /account/profile` succeeds with `200 OK`.

---

## 7. Common Mistakes and Troubleshooting

| Symptom                                             | Likely Cause                                                           | Solution                                                                                               |
| :-------------------------------------------------- | :--------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------- |
| `TypeError` when configuring `cors()`               | Combined `origin: "*"` with `credentials: true`                        | Specify explicit origin string/array/RegExp/function with `credentials`.                               |
| `403 ROVIX_CSRF_INVALID` over local `http://` tests | Default `cookie.secure: true` kept cookie off HTTP or token mismatched | Set `cookie: { secure: false }` in local non-TLS tests; send identical cookie & `x-csrf-token` header. |
| `resolveClientIp` ignores `X-Forwarded-For`         | Default `trustProxy` is `false`                                        | Pass explicit trusted proxy CIDR ranges (e.g., `["10.0.0.0/8"]`) or hop count.                         |
| `Content-Security-Policy` missing by default        | CSP and HSTS are opt-in in `SecurityHeadersOptions`                    | Pass explicit `contentSecurityPolicy` / `strictTransportSecurity` objects.                             |

---

## 8. Related Documentation

- **Request Body Limits & Multipart**: [Request Body Parsing](../architecture/body-parsing.md)
- **RFC 7807 Errors**: [HTTP and Error Handling](./http-and-error-handling.md)
- **Production Operations**: [Deployment Guide](./deployment.md)
- **Security Package Reference**: [`@rovixjs/security` README](../../packages/security/README.md)
