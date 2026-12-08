import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { cp, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";

import { PASSWORD_HASHER_TOKEN, authenticate, getAuthPrincipal } from "@rovixjs/auth";
import { createJwtStrategy } from "@rovixjs/auth-jwt";
import { extractSetCookies } from "@rovixjs/auth-testing";
import { createApp } from "@rovixjs/node";
import { csrf, generateCsrfToken } from "@rovixjs/security";
import { createFakeClock, createLeakDetector, withTestServer } from "@rovixjs/testing";
import { describe, expect, it } from "vitest";

import { createAuthDemoApp } from "./fixtures/phase14-auth-integration/src/app.js";
import { InMemoryUserRepository } from "./fixtures/phase14-auth-integration/src/storage/user-store.js";

const execFileAsync = promisify(execFile);
const FIXTURE_DIR = resolve(import.meta.dirname, "fixtures/phase14-auth-integration");
const WORKSPACE_ROOT = resolve(import.meta.dirname, "..");

async function runFullAuthFlow(style: "class" | "functional") {
  const clock = createFakeClock(Date.UTC(2026, 6, 1, 10, 0, 0));
  const users = new InMemoryUserRepository();
  const demo = createAuthDemoApp({
    clock: () => clock.now(),
    environment: "test",
    style,
    users,
  });

  await withTestServer(demo.app, async ({ client }) => {
    // 1. Register regular member
    const regRes = await client.post("/api/auth/register", {
      json: {
        email: "alice@example.com",
        name: "Alice Member",
        password: "AliceStrongPassword!123",
      },
    });
    expect(regRes.statusCode).toBe(201);
    const regBody = regRes.json<{
      accessToken: string;
      refreshToken: string;
      user: { email: string; id: string; roles: string[] };
    }>();
    expect(regBody.user.email).toBe("alice@example.com");
    expect(regBody.user.roles).toEqual(["member"]);
    expect("passwordHash" in regBody.user).toBe(false);

    // Duplicate registration -> 409 Conflict
    const dupRes = await client.post("/api/auth/register", {
      json: {
        email: "alice@example.com",
        name: "Alice Dup",
        password: "AliceStrongPassword!123",
      },
    });
    expect(dupRes.statusCode).toBe(409);

    // 2. Login error parity (unknown email vs wrong password -> identical 401 message to avoid user enumeration)
    const unknownLogin = await client.post("/api/auth/login", {
      json: { email: "nobody@example.com", password: "WrongPassword!123" },
    });
    const wrongPassLogin = await client.post("/api/auth/login", {
      json: { email: "alice@example.com", password: "WrongPassword!123" },
    });
    expect(unknownLogin.statusCode).toBe(401);
    expect(wrongPassLogin.statusCode).toBe(401);
    expect(unknownLogin.problem().detail).toBe(wrongPassLogin.problem().detail);

    // 3. Valid Login + /me
    const loginRes = await client.post("/api/auth/login", {
      json: { email: "alice@example.com", password: "AliceStrongPassword!123" },
    });
    expect(loginRes.statusCode).toBe(200);
    const loginData = loginRes.json<{ accessToken: string; refreshToken: string }>();

    const meRes = await client.get("/api/auth/me", {
      headers: { authorization: `Bearer ${loginData.accessToken}` },
    });
    expect(meRes.statusCode).toBe(200);
    expect(meRes.json<{ authMethod: string; user: { email: string } }>()).toMatchObject({
      authMethod: "jwt",
      user: { email: "alice@example.com" },
    });

    // 4. Refresh-token rotation + reuse detection
    const refreshRes = await client.post("/api/auth/refresh", {
      json: { refreshToken: loginData.refreshToken },
    });
    expect(refreshRes.statusCode).toBe(200);
    const rotatedData = refreshRes.json<{ accessToken: string; refreshToken: string }>();
    expect(rotatedData.refreshToken).not.toBe(loginData.refreshToken);

    // Replaying old refresh token triggers reuse detection & revokes family!
    const replayRes = await client.post("/api/auth/refresh", {
      json: { refreshToken: loginData.refreshToken },
    });
    expect(replayRes.statusCode).toBe(401);

    // Subsequent attempt with rotated token is now also revoked
    const revokedDescendantRes = await client.post("/api/auth/refresh", {
      json: { refreshToken: rotatedData.refreshToken },
    });
    expect(revokedDescendantRes.statusCode).toBe(401);

    // 5. Role & Permission checks (member -> 403 Forbidden)
    expect(
      (
        await client.get("/api/admin/users", {
          headers: { authorization: `Bearer ${rotatedData.accessToken}` },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await client.get("/api/reports", {
          headers: { authorization: `Bearer ${rotatedData.accessToken}` },
        })
      ).statusCode,
    ).toBe(403);

    // 6. Seed analyst (reports.read) and admin (admin inherits analyst -> reports.read + reports.export + users.manage)
    const hasher = demo.app.container.get(PASSWORD_HASHER_TOKEN);
    const analystHash = await hasher.hash("AnalystPass!123");
    const adminHash = await hasher.hash("AdminPass!12345");

    await users.create({
      email: "analyst@example.com",
      name: "Analyst User",
      passwordHash: analystHash,
      roles: ["analyst"],
    });
    await users.create({
      email: "admin@example.com",
      name: "Admin User",
      passwordHash: adminHash,
      roles: ["admin"],
    });

    const analystLogin = (
      await client.post("/api/auth/login", {
        json: { email: "analyst@example.com", password: "AnalystPass!123" },
      })
    ).json<{ accessToken: string }>();

    const adminLogin = (
      await client.post("/api/auth/login", {
        json: { email: "admin@example.com", password: "AdminPass!12345" },
      })
    ).json<{ accessToken: string }>();

    // Analyst can read reports, cannot export or access admin users
    expect(
      (
        await client.get("/api/reports", {
          headers: { authorization: `Bearer ${analystLogin.accessToken}` },
        })
      ).statusCode,
    ).toBe(200);
    expect(
      (
        await client.post("/api/reports/export", {
          headers: { authorization: `Bearer ${analystLogin.accessToken}` },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await client.get("/api/admin/users", {
          headers: { authorization: `Bearer ${analystLogin.accessToken}` },
        })
      ).statusCode,
    ).toBe(403);

    // Admin can access admin users, read reports, and export reports
    const adminUsersRes = await client.get("/api/admin/users", {
      headers: { authorization: `Bearer ${adminLogin.accessToken}` },
    });
    expect(adminUsersRes.statusCode).toBe(200);
    expect(adminUsersRes.json<{ users: unknown[] }>().users).toHaveLength(3);
    expect(
      (
        await client.post("/api/reports/export", {
          headers: { authorization: `Bearer ${adminLogin.accessToken}` },
        })
      ).statusCode,
    ).toBe(200);

    // 7. Logout revokes active access token jti
    const logoutRes = await client.post("/api/auth/logout", {
      headers: { authorization: `Bearer ${analystLogin.accessToken}` },
      json: {},
    });
    expect(logoutRes.statusCode).toBe(200);
    expect(
      (
        await client.get("/api/reports", {
          headers: { authorization: `Bearer ${analystLogin.accessToken}` },
        })
      ).statusCode,
    ).toBe(401);

    // 8. Session-based authentication flow + logout
    const sessLogin = await client.post("/api/session/login", {
      json: { email: "alice@example.com", password: "AliceStrongPassword!123" },
    });
    expect(sessLogin.statusCode).toBe(200);
    const cookies = extractSetCookies(sessLogin);
    const sidCookie = cookies["rvx_demo_session"];
    expect(sidCookie).toBeDefined();
    expect(sidCookie?.attributes["httponly"]).toBe(true);

    const sessMe = await client.get("/api/session/me", {
      headers: { cookie: `rvx_demo_session=${sidCookie?.value ?? ""}` },
    });
    expect(sessMe.statusCode).toBe(200);
    expect(sessMe.json<{ authMethod: string }>().authMethod).toBe("session");

    const sessLogout = await client.post("/api/session/logout", {
      headers: { cookie: `rvx_demo_session=${sidCookie?.value ?? ""}` },
    });
    expect(sessLogout.statusCode).toBe(200);
    expect(
      (
        await client.get("/api/session/me", {
          headers: { cookie: `rvx_demo_session=${sidCookie?.value ?? ""}` },
        })
      ).statusCode,
    ).toBe(401);
  });
}

describe("Phase 14 — Authentication & Authorization Real-World Integration", () => {
  it("executes complete auth & authz flow in functional mode", async () => {
    await runFullAuthFlow("functional");
  });

  it("executes complete auth & authz flow in class-based controller mode", async () => {
    await runFullAuthFlow("class");
  });

  it("isolates multiple application instances and integrates CSRF with cookie-based session auth without leaks", async () => {
    const leakDetector = createLeakDetector();
    const demoA = createAuthDemoApp({ jwtSecret: "app-a-secret-key-at-least-32-bytes-long!" });
    const demoB = createAuthDemoApp({ jwtSecret: "app-b-secret-key-at-least-32-bytes-long!" });

    const tokenFromA = await demoA.jwt.signAccessToken({ subject: "user-in-a" });
    await expect(demoB.jwt.verifyAccessToken(tokenFromA)).rejects.toThrow();

    // CSRF + Session cookie integration
    const csrfApp = createApp({ observability: false, rateLimit: false });
    csrfApp.get("/csrf", (ctx) => {
      const token = generateCsrfToken();
      return ctx.json(
        { csrfToken: token },
        {
          headers: { "set-cookie": `rvx-csrf=${token}; Path=/; SameSite=Lax` },
          statusCode: 200,
        },
      );
    });
    csrfApp.post(
      "/account/update",
      {
        middleware: [
          csrf({ cookie: { secure: false } }),
          authenticate(createJwtStrategy(demoA.jwt)),
        ],
      },
      (ctx) => ctx.json({ updatedBy: getAuthPrincipal(ctx).subject }),
    );

    await withTestServer(csrfApp, async ({ client }) => {
      // Missing CSRF token -> 403
      const blocked = await client.post("/account/update", {
        headers: { authorization: `Bearer ${tokenFromA}` },
      });
      expect(blocked.statusCode).toBe(403);

      const csrfRes = await client.get("/csrf");
      const { csrfToken } = csrfRes.json<{ csrfToken: string }>();

      const allowed = await client.post("/account/update", {
        headers: {
          authorization: `Bearer ${tokenFromA}`,
          cookie: `rvx-csrf=${csrfToken}`,
          "x-csrf-token": csrfToken,
        },
      });
      expect(allowed.statusCode).toBe(200);
      expect(allowed.json()).toEqual({ updatedBy: "user-in-a" });
    });

    demoA.refreshStore.dispose();
    demoA.sessionStore.dispose();
    demoA.revocationStore.dispose();
    demoB.refreshStore.dispose();
    demoB.sessionStore.dispose();
    demoB.revocationStore.dispose();

    leakDetector.assertNoLeaks();
  });

  it(
    "compiles the isolated Phase 14 fixture under strict NodeNext against built dist/ exports",
    { timeout: 60_000 },
    async () => {
      const sandboxDir = await mkdtemp(join(tmpdir(), "rovixjs-phase14-consumer-"));
      try {
        await cp(FIXTURE_DIR, sandboxDir, { recursive: true });
        await rm(join(sandboxDir, "dist"), { force: true, recursive: true });

        const nmDir = join(sandboxDir, "node_modules");
        const scopeDir = join(nmDir, "@rovixjs");
        await mkdir(scopeDir, { recursive: true });

        const packagesDir = join(WORKSPACE_ROOT, "packages");
        for (const pkgName of [
          "auth",
          "auth-jwt",
          "auth-session",
          "auth-testing",
          "core",
          "http",
          "node",
          "observability",
          "router",
          "security",
          "testing",
          "validation",
        ]) {
          await symlink(join(packagesDir, pkgName), join(scopeDir, pkgName), "junction");
        }

        const typesDir = join(nmDir, "@types");
        await mkdir(typesDir, { recursive: true });
        await symlink(
          join(WORKSPACE_ROOT, "node_modules", "@types", "node"),
          join(typesDir, "node"),
          "junction",
        );
        await symlink(
          join(WORKSPACE_ROOT, "node_modules", "jose"),
          join(nmDir, "jose"),
          "junction",
        );

        const tscBin = join(WORKSPACE_ROOT, "node_modules", "typescript", "bin", "tsc");
        await execFileAsync(process.execPath, [tscBin, "-p", join(sandboxDir, "tsconfig.json")], {
          cwd: sandboxDir,
          timeout: 30_000,
          windowsHide: true,
        });

        expect(existsSync(join(sandboxDir, "dist", "src", "app.js"))).toBe(true);

        const smokeScript = join(sandboxDir, "verify-prod-build.mjs");
        await writeFile(
          smokeScript,
          [
            'import { createAuthDemoApp } from "./dist/src/app.js";',
            'import { withTestServer } from "@rovixjs/testing";',
            'const demo = createAuthDemoApp({ style: "class" });',
            "await withTestServer(demo.app, async ({ client }) => {",
            '  const reg = await client.post("/api/auth/register", { json: { email: "prod@example.com", name: "Prod User", password: "ProdPassword!123" } });',
            "  if (reg.statusCode !== 201) throw new Error('Expected 201 on register');",
            "  const { accessToken } = reg.json();",
            '  const me = await client.get("/api/auth/me", { headers: { authorization: `Bearer ${accessToken}` } });',
            "  if (me.statusCode !== 200) throw new Error('Expected 200 on /me');",
            "});",
          ].join("\n"),
        );

        await execFileAsync(process.execPath, [smokeScript], {
          cwd: sandboxDir,
          timeout: 20_000,
          windowsHide: true,
        });
      } finally {
        await rm(sandboxDir, { force: true, recursive: true });
      }
    },
  );
});
