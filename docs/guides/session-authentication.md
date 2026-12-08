# Session Authentication

## 1. What It Does

`@rovixjs/auth-session` manages server-side sessions backed by a database-independent `SessionStore`, generating 256-bit cryptographic session IDs, hashing IDs at rest (`sha256`), enforcing idle and absolute timeouts, defending against session fixation via `regenerateSession`, and setting secure `HttpOnly` cookies.

## 2. When to Use It

Use session authentication when browser clients should rely on `HttpOnly` cookies with immediate server-side revocation, logout-all-devices, and per-session device metadata.

## 3. Installation

```bash
pnpm add @rovixjs/auth @rovixjs/auth-session @rovixjs/security
```

## 4. Required File Structure

```text
my-api/
└── src/
    ├── auth/session-store.ts   # Production Redis/DB SessionStore
    └── app.ts
```

## 5. Complete Working Example (Functional + Class Parity)

**File:** `src/session-auth-example.ts`

```ts
import { authenticate, getAuthPrincipal } from "@rovixjs/auth";
import {
  InMemorySessionStore,
  SessionService,
  createSessionAuthFeature,
  createSessionManager,
  getSessionContext,
} from "@rovixjs/auth-session";
import { extractSetCookies } from "@rovixjs/auth-testing";
import { createApp } from "@rovixjs/node";
import { withTestServer } from "@rovixjs/testing";

const store = new InMemorySessionStore<{ locale: string }>({ cleanupIntervalMs: 0 });
const sessions = createSessionManager({
  cookie: { httpOnly: true, sameSite: "lax", secure: false }, // secure: true in production
  maxLifetimeMs: 7 * 24 * 60 * 60 * 1000,
  sliding: true,
  store,
  ttlMs: 60 * 60 * 1000,
});

const app = createApp({
  features: [createSessionAuthFeature({ session: sessions })],
  observability: false,
  rateLimit: false,
});

app.post("/login", async (ctx) => {
  const sessionService = app.container?.get(SessionService) ?? sessions;
  const active = await sessionService.createSession({
    data: { locale: "en-US" },
    roles: ["member"],
    userId: "user-42",
  });
  return ctx.json({ ok: true }, { headers: { "set-cookie": active.setCookieHeader } });
});

app.get("/me", { middleware: [authenticate()] }, (ctx) => {
  const principal = getAuthPrincipal(ctx);
  const active = getSessionContext<{ locale: string }>(ctx);
  return ctx.json({ locale: active?.record.data?.locale, subject: principal.subject });
});

app.post("/elevate", { middleware: [authenticate()] }, async (ctx) => {
  const active = getSessionContext(ctx);
  if (active === undefined) {
    return ctx.empty(401);
  }
  const rotated = await sessions.regenerateSession(active.sessionId, {
    roles: ["member", "admin"],
  });
  return ctx.json({ rotated: true }, { headers: { "set-cookie": rotated.setCookieHeader } });
});

await withTestServer(app, async ({ client }) => {
  const loginRes = await client.post("/login");
  const sid = extractSetCookies(loginRes)["rvx_session"]?.value ?? "";
  const meRes = await client.get("/me", { headers: { cookie: `rvx_session=${sid}` } });
  const elevateRes = await client.post("/elevate", { headers: { cookie: `rvx_session=${sid}` } });
  const rotatedSid = extractSetCookies(elevateRes)["rvx_session"]?.value ?? "";
  const oldStillValid = await client.get("/me", { headers: { cookie: `rvx_session=${sid}` } });
  const newValid = await client.get("/me", { headers: { cookie: `rvx_session=${rotatedSid}` } });
  console.log(
    "Initial /me:",
    meRes.statusCode,
    "Old after rotate:",
    oldStillValid.statusCode,
    "New:",
    newValid.statusCode,
  );
});

store.dispose();
```

## 6. Security Notes & Production Considerations

- Always call `regenerateSession` when authenticating an existing anonymous session or elevating privileges to prevent session fixation.
- Pair cookie-based session routes with `@rovixjs/security`'s `csrf()` middleware on mutating endpoints (`POST`, `PUT`, `PATCH`, `DELETE`). `SameSite=Lax` alone does not protect all cross-site or subdomain requests.
- `InMemorySessionStore` is for development/testing only; implement `SessionStore` on Redis or SQL in production.
