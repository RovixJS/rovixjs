# `@rovixjs/auth-session`

Database-independent session authentication with 256-bit cryptographic session IDs, hashed store keys, idle + absolute lifetime bounds, fixation-safe session regeneration, and secure cookie defaults for **RovixJS**.

- **Runtime dependencies**: Zero third-party runtime dependencies (`@rovixjs/auth`, `@rovixjs/core`, `@rovixjs/http`).

---

## Quick Start

**File:** `src/auth-session-quickstart.ts`

```ts
import { authenticate, getAuthPrincipal } from "@rovixjs/auth";
import {
  InMemorySessionStore,
  createSessionManager,
  createSessionStrategy,
} from "@rovixjs/auth-session";
import { createApp } from "@rovixjs/node";
import { withTestServer } from "@rovixjs/testing";

const store = new InMemorySessionStore({ cleanupIntervalMs: 0 });
const sessions = createSessionManager({
  cookie: { secure: false }, // local HTTP test only; use secure: true in production
  store,
});

const app = createApp({ observability: false, rateLimit: false });

app.post("/login", async (ctx) => {
  const active = await sessions.createSession({ roles: ["member"], userId: "user-1" });
  return ctx.json({ ok: true }, { headers: { "set-cookie": active.setCookieHeader } });
});

app.get("/me", { middleware: [authenticate(createSessionStrategy(sessions))] }, (ctx) => {
  return ctx.json({ subject: getAuthPrincipal(ctx).subject });
});

await withTestServer(app, async ({ client }) => {
  const login = await client.post("/login");
  const setCookie = String(login.header("set-cookie"));
  const cookiePair = setCookie.split(";")[0] ?? "";
  const me = await client.get("/me", { headers: { cookie: cookiePair } });
  console.log("Session /me:", me.statusCode, me.json());
});

store.dispose();
```

---

## Exported API Summary

- **Session Lifecycle**: `SessionService`, `createSessionManager`, `createSessionAuthFeature`, `hashSessionId`, `SESSION_SERVICE_TOKEN`, `SESSION_STORE_TOKEN`.
- **Stores**: `SessionStore`, `SessionRecord`, `InMemorySessionStore`.
- **Middleware & Strategy**: `createSessionStrategy`, `sessionMiddleware`, `getSessionContext`, `setSessionContext`, `clearSessionContext`, `SessionError`.

---

## Full Guides

- [Session Authentication](../../docs/guides/session-authentication.md)
- [Cookie Security](../../docs/guides/cookie-security.md)
- [Custom Storage Adapters](../../docs/guides/auth-storage-adapters.md)
