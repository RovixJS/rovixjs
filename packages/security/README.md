# `@rovixjs/security`

Zero-dependency security hardening middleware for **RovixJS**: precompiled security headers, strict CORS, `timingSafeEqual` double-submit CSRF protection, CIDR-verified proxy trust, sliding-window rate limiting, and request timeouts (`ADR-019`, `ADR-030`).

---

## Quick Start

**File:** `src/security-quickstart.ts`

```ts
import { createApplication } from "@rovixjs/node";
import { MemoryRateLimitStore, requestTimeout, securityPreset } from "@rovixjs/security";

const store = new MemoryRateLimitStore();

const app = createApplication({
  initialize(ctx) {
    ctx.registerResource({ name: "rate-limit-store", dispose: () => store.dispose() });
  },
});

app.use(requestTimeout(5_000));
app.use(
  securityPreset({
    headers: { strictTransportSecurity: { maxAge: 31_536_000 } },
    cors: { origin: ["https://app.rovixjs.dev"], credentials: true },
    rateLimit: { maxRequests: 60, store, windowMs: 60_000 },
  }),
);

app.get("/ping", (ctx) => ctx.json({ ok: true }));

const addr = await app.listen(0, "127.0.0.1");
const res = await fetch(`http://${addr.host}:${String(addr.port)}/ping`);
console.log(res.status, res.headers.get("x-frame-options"), res.headers.get("ratelimit-limit"));
await app.shutdown();
```

---

## Exported API Summary

- **Headers**: `securityHeaders`, `compileSecurityHeaders`, `defaultSecurityHeaders` (HSTS and CSP are opt-in objects). Unwinds onto `HttpError` via `.withHeaders()`.
- **CORS**: `cors` (rejects `origin: "*"` + `credentials: true` with `TypeError`; unwinds onto `HttpError`).
- **CSRF**: `csrf`, `generateCsrfToken` (32 random bytes hex, double-submit cookie `"rvx-csrf"`, `timingSafeEqual` UTF-8 checks).
- **Proxy Trust**: `compileProxyTrust`, `resolveClientIp`, `resolveClientProtocol` (defaults to `false`; normalizes `::ffff:` IPv4-mapped IPv6 and CIDR ranges).
- **Rate Limiting**: `rateLimit` (`failureMode?: "fail-closed" | "fail-open"`, `onStoreError?`), `MemoryRateLimitStore` (bounded `maxKeys`, `unref()`'d sweep timer, `.reset()`, `.dispose()`), and distributed atomic `RedisRateLimitStore` (`RedisClientLike` structural contract compatible with `ioredis` and `node-redis` with zero runtime dependency).
- **Timeouts & Body Bounds**: `requestTimeout`, `readBody`, `readTextBody`, `readJsonBody`, `defaultMaxBodyBytes` (`1_048_576`).
- **Preset Composer**: `securityPreset({ headers?, cors?, rateLimit? })`.

---

## Hands-on Practice

1. **Beginner**: Verify `resolveClientIp(req, false)` returns socket IP instead of spoofed `X-Forwarded-For`, whereas `resolveClientIp(req, ["127.0.0.1"])` resolves the client hop.
2. **Intermediate**: Configure `csrf({ cookie: { secure: false } })` on `POST /update` and test both rejected (`403`) and double-submitted requests (`200`).

<details>
<summary>Practice Solution</summary>

```ts
import { resolveClientIp } from "@rovixjs/security";
import type { HttpRequest } from "@rovixjs/http";

const req: HttpRequest = {
  body: (async function* () {})(),
  headers: { "x-forwarded-for": "203.0.113.5, 127.0.0.1" },
  method: "GET",
  signal: new AbortController().signal,
  url: "/",
};

console.log("Untrusted:", resolveClientIp(req, false));
console.log("Trusted loopback:", resolveClientIp(req, ["127.0.0.1"]));
```

</details>

---

## Troubleshooting

| Symptom                                                        | Cause                                         | Solution                                                            |
| :------------------------------------------------------------- | :-------------------------------------------- | :------------------------------------------------------------------ |
| `TypeError` calling `cors({ origin: "*", credentials: true })` | Spec prohibits wildcard CORS with credentials | Specify an explicit origin allowlist array, string, or predicate.   |
| `403` on local HTTP POST using `csrf()`                        | `cookie.secure` defaults `true` (HTTPS only)  | Pass `csrf({ cookie: { secure: false } })` in local HTTP dev/tests. |

---

## Full Guides

- [Security and Defense in Depth Guide](../../docs/guides/security.md)
- [Production Deployment Guide](../../docs/guides/deployment.md)
