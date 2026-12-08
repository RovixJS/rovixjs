# Testing Authentication

## 1. What It Does

`@rovixjs/auth-testing` pairs with `@rovixjs/testing` to let you test JWTs, expiration windows, revocation, refresh-token rotation, session cookies, RBAC, and permission policies deterministically without live production secrets or external databases.

## 2. Installation

```bash
pnpm add -D @rovixjs/auth-testing @rovixjs/testing vitest
```

## 3. Complete Testing Example

**File:** `src/auth-testing-example.ts`

```ts
import { authenticate, getAuthPrincipal, requireRole } from "@rovixjs/auth";
import {
  createFakeAuthStrategy,
  createTestJwtHarness,
  createTestPrincipal,
  createTestSessionHarness,
  extractSetCookies,
} from "@rovixjs/auth-testing";
import { createApp } from "@rovixjs/node";
import { withTestServer } from "@rovixjs/testing";

// 1. Deterministic JWT + FakeClock expiration testing
const jwtHarness = createTestJwtHarness({ expiresIn: "5m" });
const jwtApp = createApp({ observability: false, rateLimit: false });
jwtApp.get(
  "/admin",
  { middleware: [authenticate(jwtHarness.strategy), requireRole("admin")] },
  (ctx) => ctx.json({ subject: getAuthPrincipal(ctx).subject }),
);

await withTestServer(jwtApp, async ({ client }) => {
  const memberHeaders = await jwtHarness.bearerHeader({ roles: ["member"], subject: "u-1" });
  const adminHeaders = await jwtHarness.bearerHeader({ roles: ["admin"], subject: "u-2" });

  console.log("Member 403:", (await client.get("/admin", { headers: memberHeaders })).statusCode);
  console.log("Admin 200:", (await client.get("/admin", { headers: adminHeaders })).statusCode);

  // Advance FakeClock past 5m TTL
  jwtHarness.advanceClockBy(6 * 60 * 1000);
  console.log("Expired 401:", (await client.get("/admin", { headers: adminHeaders })).statusCode);
});
jwtHarness.dispose();

// 2. Deterministic Session Harness + cookie extraction
const sessionHarness = createTestSessionHarness({ ttlMs: 10_000 });
const sessionApp = createApp({ observability: false, rateLimit: false });
sessionApp.post("/login", async (ctx) => {
  const s = await sessionHarness.sessions.createSession({ roles: ["member"], userId: "u-9" });
  return ctx.json({ ok: true }, { headers: { "set-cookie": s.setCookieHeader } });
});
sessionApp.get("/me", { middleware: [authenticate(sessionHarness.strategy)] }, (ctx) => {
  return ctx.json({ subject: getAuthPrincipal(ctx).subject });
});

await withTestServer(sessionApp, async ({ client }) => {
  const login = await client.post("/login");
  const sid = extractSetCookies(login)["rvx_session"]?.value ?? "";
  const me = await client.get("/me", { headers: { cookie: `rvx_session=${sid}` } });
  console.log("Session /me:", me.statusCode, me.json());
});
sessionHarness.dispose();

// 3. Fake strategy for pure authorization policy unit tests
const fake = createFakeAuthStrategy({
  principal: createTestPrincipal({ roles: ["auditor"], subject: "audit-1" }),
});
console.log("Fake auth:", await fake.authenticate({}));
```

## 4. Best Practices

- Always call `.dispose()` on `createTestJwtHarness()` and `createTestSessionHarness()` after tests (or register inside `initialize`/`dispose`).
- Use `createFakeClock()` via `createTestJwtHarness` and `createTestSessionHarness` to test expiration, `nbf`, and sliding session timeouts instantaneously without `setTimeout`.
