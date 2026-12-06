# `@rovixjs/auth-testing`

Deterministic authentication test harnesses, fake-clock JWT and session helpers, fake strategies, test principals, and `Set-Cookie` inspection helpers for **RovixJS**.

---

## Quick Start

**File:** `src/auth-testing-quickstart.ts`

```ts
import { authenticate, getAuthPrincipal } from "@rovixjs/auth";
import { createTestJwtHarness } from "@rovixjs/auth-testing";
import { createApp } from "@rovixjs/node";
import { withTestServer } from "@rovixjs/testing";

const harness = createTestJwtHarness();
const app = createApp({ observability: false, rateLimit: false });

app.get("/profile", { middleware: [authenticate(harness.strategy)] }, (ctx) => {
  return ctx.json({ subject: getAuthPrincipal(ctx).subject });
});

await withTestServer(app, async ({ client }) => {
  const headers = await harness.bearerHeader({ subject: "ada-lovelace" });
  const res = await client.get("/profile", { headers });
  console.log("Profile:", res.statusCode, res.json());
});

harness.dispose();
```

---

## Exported API Summary

- **Principals & Fakes**: `createTestPrincipal`, `createFakeAuthStrategy`, `createTestAuthContext`.
- **JWT Harness & Key Helpers**: `createTestJwtHarness`, `createTestRsaKeyPair`, `createTestEcKeyPair`, `createTestEd25519KeyPair`, `DEFAULT_TEST_JWT_SECRET`.
- **Session Harness**: `createTestSessionHarness`.
- **Cookie Helpers**: `extractSetCookies`, `buildCookieHeader`.

---

## Full Guide

- [Testing Authentication](../../docs/guides/testing-authentication.md)
