import { AuthConfigurationError, authenticate, getAuthPrincipal } from "@rovixjs/auth";
import {
  InMemorySessionStore,
  SessionError,
  SessionService,
  createSessionAuthFeature,
  createSessionManager,
  createSessionStrategy,
  getSessionContext,
  hashSessionId,
  sessionMiddleware,
} from "@rovixjs/auth-session";
import { createTestSessionHarness, extractSetCookies } from "@rovixjs/auth-testing";
import { createApp } from "@rovixjs/node";
import { createFakeClock, withTestServer } from "@rovixjs/testing";
import { describe, expect, it } from "vitest";

describe("Session Authentication & Lifecycle (@rovixjs/auth-session)", () => {
  it("generates high-entropy session IDs, stores hashed keys, and enforces idle + absolute expiration", async () => {
    const clock = createFakeClock(Date.UTC(2026, 5, 1, 12, 0, 0));
    const store = new InMemorySessionStore<{ theme: string }>({
      cleanupIntervalMs: 0,
      clock: () => clock.now(),
    });
    const sessions = createSessionManager({
      clock: () => clock.now(),
      cookie: { secure: false },
      maxLifetimeMs: 10_000,
      sliding: true,
      store,
      ttlMs: 4_000,
    });

    const created = await sessions.createSession({
      data: { theme: "dark" },
      metadata: { ip: "127.0.0.1" },
      roles: ["member"],
      userId: "user-1",
    });

    // Session ID has >= 32 bytes base64url (43 chars) and is hashed in store
    expect(created.sessionId.length).toBeGreaterThanOrEqual(43);
    expect(created.record.id).toBe(hashSessionId(created.sessionId));
    expect(store.get(created.sessionId)).toBeUndefined();
    expect(store.get(created.record.id)?.userId).toBe("user-1");

    // Advance 3s (within 4s idle TTL), sliding renewal extends idle expiration up to absolute cap
    clock.advanceBy(3_000);
    const loaded1 = await sessions.getSession(created.sessionId);
    expect(loaded1?.refreshed).toBe(true);
    expect(loaded1?.session.record.data).toEqual({ theme: "dark" });

    // Advance another 3s (total 6s < 10s absolute) -> still valid due to sliding
    clock.advanceBy(3_000);
    const loaded2 = await sessions.getSession(created.sessionId);
    expect(loaded2?.session.record.userId).toBe("user-1");

    // Advance past 10s absolute cap -> expired even with sliding!
    clock.advanceBy(4_500);
    expect(await sessions.getSession(created.sessionId)).toBeUndefined();

    store.dispose();
  });

  it("regenerates session IDs (session fixation defense) and supports logout + logout-all-devices", async () => {
    const harness = createTestSessionHarness<{ cartCount: number }>();
    try {
      const s1 = await harness.sessions.createSession({
        data: { cartCount: 2 },
        roles: ["user"],
        userId: "user-a",
      });
      const s2 = await harness.sessions.createSession({
        data: { cartCount: 0 },
        roles: ["user"],
        userId: "user-a",
      });
      const otherUser = await harness.sessions.createSession({
        roles: ["user"],
        userId: "user-b",
      });

      // Regenerate s1 -> old sessionId invalidated, new sessionId preserves user & data
      const rotated = await harness.sessions.regenerateSession(s1.sessionId, {
        roles: ["user", "admin"],
      });
      expect(rotated.sessionId).not.toBe(s1.sessionId);
      expect(await harness.sessions.getSession(s1.sessionId)).toBeUndefined();
      expect((await harness.sessions.requireSession(rotated.sessionId)).record.roles).toEqual([
        "user",
        "admin",
      ]);

      // Logout single session
      const clearHeader = await harness.sessions.destroySession(s2.sessionId);
      expect(clearHeader).toContain("Max-Age=0");
      expect(await harness.sessions.getSession(s2.sessionId)).toBeUndefined();

      // List + Logout all devices for user-a (does NOT touch user-b)
      expect(await harness.sessions.listUserSessions("user-a")).toHaveLength(1);
      const destroyedCount = await harness.sessions.destroyAllUserSessions("user-a");
      expect(destroyedCount).toBe(1);
      expect(await harness.sessions.getSession(rotated.sessionId)).toBeUndefined();
      expect(await harness.sessions.getSession(otherUser.sessionId)).toBeDefined();
    } finally {
      harness.dispose();
    }
  });

  it("rejects insecure cookie configuration in production and invalid TTL bounds", () => {
    const store = new InMemorySessionStore({ cleanupIntervalMs: 0 });
    expect(
      () =>
        new SessionService({
          cookie: { environment: "production", secure: false },
          store,
        }),
    ).toThrow(AuthConfigurationError);

    expect(
      () =>
        new SessionService({
          maxLifetimeMs: 1_000,
          store,
          ttlMs: 5_000,
        }),
    ).toThrow(AuthConfigurationError);

    store.dispose();
  });

  it("integrates with RovixJS HTTP pipeline via sessionMiddleware, createSessionStrategy, and DI feature", async () => {
    const harness = createTestSessionHarness<{ org: string }>({
      sliding: true,
      ttlMs: 10_000,
    });

    try {
      const app = createApp({
        features: [
          createSessionAuthFeature({
            session: harness.sessions,
          }),
        ],
        observability: false,
        rateLimit: false,
      });

      app.post("/login", async (ctx) => {
        const body = await ctx.readJson<{ userId: string }>();
        const active = await harness.sessions.createSession({
          data: { org: "acme" },
          roles: ["member"],
          userId: body.userId,
        });
        return ctx.json(
          { loggedIn: true },
          {
            headers: { "set-cookie": active.setCookieHeader },
            statusCode: 200,
          },
        );
      });

      app.get(
        "/profile",
        {
          middleware: [
            sessionMiddleware(harness.sessions),
            authenticate(createSessionStrategy(harness.sessions)),
          ],
        },
        (ctx) => {
          const principal = getAuthPrincipal(ctx);
          const session = getSessionContext<{ org: string }>(ctx);
          return ctx.json({
            org: session?.record.data?.org,
            subject: principal.subject,
          });
        },
      );

      app.post("/logout", { middleware: [authenticate()] }, async (ctx) => {
        const session = getSessionContext(ctx);
        const clearCookie =
          session !== undefined
            ? await harness.sessions.destroySession(session.sessionId)
            : harness.sessions.serializeLogoutCookie();
        return ctx.json(
          { loggedOut: true },
          { headers: { "set-cookie": clearCookie }, statusCode: 200 },
        );
      });

      await withTestServer(app, async ({ client }) => {
        // Unauthenticated -> 401
        expect((await client.get("/profile")).statusCode).toBe(401);

        // Login issues HttpOnly cookie
        const loginRes = await client.post("/login", { json: { userId: "ada" } });
        expect(loginRes.statusCode).toBe(200);
        const setCookies = extractSetCookies(loginRes);
        const sessionCookie = setCookies["rvx_session"];
        expect(sessionCookie).toBeDefined();
        expect(sessionCookie?.attributes["httponly"]).toBe(true);
        expect(sessionCookie?.attributes["samesite"]).toBe("Lax");

        // Authenticated request with session cookie
        const cookieHdr = { cookie: `rvx_session=${sessionCookie?.value ?? ""}` };
        harness.advanceClockBy(2_000);
        const profileRes = await client.get("/profile", { headers: cookieHdr });
        expect(profileRes.statusCode).toBe(200);
        expect(profileRes.json()).toEqual({ org: "acme", subject: "ada" });

        // Sliding renewal refreshed Set-Cookie
        const renewedCookies = extractSetCookies(profileRes);
        expect(renewedCookies["rvx_session"]?.value).toBe(sessionCookie?.value);

        // Logout invalidates session
        const logoutRes = await client.post("/logout", { headers: cookieHdr });
        expect(logoutRes.statusCode).toBe(200);
        expect((await client.get("/profile", { headers: cookieHdr })).statusCode).toBe(401);
      });
    } finally {
      harness.dispose();
    }
  });

  it("throws SessionError when requiring non-existent session", async () => {
    const store = new InMemorySessionStore({ cleanupIntervalMs: 0 });
    const sessions = createSessionManager({ cookie: { secure: false }, store });
    await expect(sessions.requireSession("non-existent-session-id")).rejects.toThrow(SessionError);
    store.dispose();
  });
});
