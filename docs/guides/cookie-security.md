# Cookie Security

## 1. What It Does

`@rovixjs/http` (re-exported by `@rovixjs/node`) provides hardened RFC 6265 cookie parsing, serialization, deletion, response mutation helpers, and production authentication cookie defaults (`resolveAuthCookieOptions`, `serializeCookie`, `serializeDeletedCookie`, `parseCookies`, `parseRequestCookies`, `withCookie`, `withoutCookie`).

## 2. Security Guarantees & Production Rules

- **Safe Auth Defaults**: `resolveAuthCookieOptions` sets `httpOnly: true`, `secure: true`, `sameSite: "lax"`, `path: "/"`.
- **No Silent Production Downgrade**: Passing `secure: false` when `NODE_ENV === "production"` (or `environment: "production"`) throws `HttpResponseError` unless `allowInsecureInProduction: true` is explicitly provided.
- **Injection Protection**: Rejects CR/LF/NUL characters, invalid cookie names, unsafe `Path`/`Domain` attributes, `SameSite=None` without `Secure`, and `__Host-` / `__Secure-` prefix violations.
- **Prototype-Pollution Safe Parsing**: `parseCookies` returns a frozen `Object.create(null)` record and ignores `__proto__`, `constructor`, and `prototype`.

## 3. Complete Working Example

**File:** `src/cookie-security-example.ts`

```ts
import {
  HttpResponse,
  parseRequestCookies,
  resolveAuthCookieOptions,
  serializeCookie,
  serializeDeletedCookie,
  withCookie,
  withoutCookie,
} from "@rovixjs/http";
import { createApp } from "@rovixjs/node";
import { csrf, generateCsrfToken } from "@rovixjs/security";
import { withTestServer } from "@rovixjs/testing";

const prodCookieOpts = resolveAuthCookieOptions({
  environment: "production",
  maxAge: 3600,
});
console.log("Production defaults:", prodCookieOpts);

const serialized = serializeCookie("__Host-sid", "opaque-token-123", prodCookieOpts);
const deleted = serializeDeletedCookie("__Host-sid", prodCookieOpts);
console.log("Set-Cookie:", serialized);
console.log("Delete-Cookie:", deleted);

// Cookie-based auth + CSRF Double Submit Cookie integration
const app = createApp({ observability: false, rateLimit: false });
app.get("/csrf", (ctx) => {
  const token = generateCsrfToken();
  return withCookie(ctx.json({ csrfToken: token }), "rvx-csrf", token, {
    httpOnly: false,
    path: "/",
    sameSite: "lax",
    secure: false, // test HTTP only
  });
});

app.post("/settings", { middleware: [csrf({ cookie: { secure: false } })] }, (ctx) => {
  const cookies = parseRequestCookies(ctx);
  return withoutCookie(ctx.json({ receivedCookies: Object.keys(cookies) }), "temp_flag", {
    path: "/",
  });
});

await withTestServer(app, async ({ client }) => {
  const csrfRes = await client.get("/csrf");
  const { csrfToken } = csrfRes.json<{ csrfToken: string }>();
  const postRes = await client.post("/settings", {
    headers: { cookie: `rvx-csrf=${csrfToken}`, "x-csrf-token": csrfToken },
  });
  console.log("CSRF-protected POST:", postRes.statusCode, postRes.json());
});

void HttpResponse;
```

## 4. HTTPS & SameSite Limitations

- Production cookie authentication **requires HTTPS** so `Secure` cookies are transmitted over TLS only.
- `SameSite=Lax` mitigates many third-party POST CSRF vectors, **but does not protect** sibling-subdomain attacks, top-level GET side effects, or certain browser redirects. Always pair cookie authentication with `@rovixjs/security`'s `csrf()` middleware on mutating endpoints.
