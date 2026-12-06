import { execFile } from "node:child_process";
import { cp, mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { Writable } from "node:stream";
import { promisify } from "node:util";

import { extractSetCookies } from "@rovixjs/auth-testing";
import { createInMemoryRedisServer } from "@rovixjs/storage-redis";
import { createFakeClock, createLeakDetector, withTestServer } from "@rovixjs/testing";
import { describe, expect, it } from "vitest";

import { createDistributedNodeApp } from "./fixtures/phase15-distributed-integration/src/app.js";

const execFileAsync = promisify(execFile);
const FIXTURE_DIR = resolve(import.meta.dirname, "fixtures/phase15-distributed-integration");
const WORKSPACE_ROOT = resolve(import.meta.dirname, "..");

class MemoryLogStream extends Writable {
  readonly lines: Record<string, unknown>[] = [];

  override _write(
    chunk: Buffer | string,
    _encoding: BufferEncoding,
    callback: (error?: Error | null) => void,
  ): void {
    const text = chunk.toString("utf8");
    for (const line of text.split("\n")) {
      if (line.trim().length > 0) {
        try {
          this.lines.push(JSON.parse(line) as Record<string, unknown>);
        } catch {
          // ignore non-json
        }
      }
    }
    callback();
  }
}

async function runDistributedScenario(style: "class" | "functional") {
  const clock = createFakeClock(Date.UTC(2026, 8, 1, 12, 0, 0));
  const sharedRedis = createInMemoryRedisServer({ clock: () => clock.now() });
  const clientA = sharedRedis.createClient();
  const clientB = sharedRedis.createClient();
  const logsA = new MemoryLogStream();
  const logsB = new MemoryLogStream();

  const jwtSecret = "phase15-distributed-jwt-secret-key-minimum-32-bytes";

  const nodeA = createDistributedNodeApp({
    clock: () => clock.now(),
    environment: "test",
    instanceId: "instance-a",
    jwtSecret,
    logDestination: logsA,
    rateLimitMax: 100,
    redisClient: clientA,
    style,
  });

  const nodeB = createDistributedNodeApp({
    clock: () => clock.now(),
    environment: "test",
    instanceId: "instance-b",
    jwtSecret,
    logDestination: logsB,
    rateLimitMax: 100,
    redisClient: clientB,
    style,
  });

  await withTestServer(nodeA.app, async ({ client: httpA }) => {
    await withTestServer(nodeB.app, async ({ client: httpB }) => {
      // 1. Login through Instance A with incoming W3C traceparent
      const traceparent = "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01";
      const loginRes = await httpA.post("/api/login", {
        headers: { traceparent },
        json: { roles: ["member"], userId: "usr_42" },
      });
      expect(loginRes.statusCode).toBe(200);
      expect(loginRes.headers["traceparent"]).toContain("4bf92f3577b34da6a3ce929d0e0e4736");

      const loginData = loginRes.json<{
        accessToken: string;
        instanceId: string;
        refreshToken: string;
        sessionId: string;
        traceId: string;
      }>();
      expect(loginData.instanceId).toBe("instance-a");
      expect(loginData.traceId).toBe("4bf92f3577b34da6a3ce929d0e0e4736");
      const setCookies = extractSetCookies(loginRes.headers);
      const sessionCookie = setCookies["rvx_session"];
      expect(sessionCookie).toBeDefined();

      // 2. Access protected route through Instance B (both JWT and shared Redis Session!)
      const profileViaJwt = await httpB.get("/api/profile", {
        headers: { authorization: `Bearer ${loginData.accessToken}` },
      });
      expect(profileViaJwt.statusCode).toBe(200);
      expect(profileViaJwt.json()).toMatchObject({
        authMethod: "jwt",
        instanceId: "instance-b",
        subject: "usr_42",
      });

      const profileViaSession = await httpB.get("/api/profile", {
        headers: { cookie: `rvx_session=${sessionCookie?.value ?? ""}` },
      });
      expect(profileViaSession.statusCode).toBe(200);
      expect(profileViaSession.json()).toMatchObject({
        authMethod: "session",
        instanceId: "instance-b",
        subject: "usr_42",
      });

      // 3. Refresh token through Instance B
      const refreshRes = await httpB.post("/api/refresh", {
        json: { refreshToken: loginData.refreshToken },
      });
      expect(refreshRes.statusCode).toBe(200);
      const rotated = refreshRes.json<{
        accessToken: string;
        generation: number;
        instanceId: string;
        refreshToken: string;
      }>();
      expect(rotated.instanceId).toBe("instance-b");
      expect(rotated.generation).toBe(2);
      expect(rotated.refreshToken).not.toBe(loginData.refreshToken);

      // 4. Reuse detection across instances (replaying old refresh token on Instance A revokes family!)
      const replayRes = await httpA.post("/api/refresh", {
        json: { refreshToken: loginData.refreshToken },
      });
      expect(replayRes.statusCode).toBe(401);

      // Rotated descendant token is now rejected by Instance B too!
      const descendantRes = await httpB.post("/api/refresh", {
        json: { refreshToken: rotated.refreshToken },
      });
      expect(descendantRes.statusCode).toBe(401);

      // 5. Logout through Instance A (revokes JWT JTI + all user sessions)
      const logoutRes = await httpA.post("/api/logout", {
        headers: { authorization: `Bearer ${rotated.accessToken}` },
        json: { revokeAllUserSessions: true },
      });
      expect(logoutRes.statusCode).toBe(200);

      // 6. Revocation immediately observed by Instance B (both JWT & session fail)
      const revokedJwtRes = await httpB.get("/api/profile", {
        headers: { authorization: `Bearer ${rotated.accessToken}` },
      });
      expect(revokedJwtRes.statusCode).toBe(401);

      const revokedSessRes = await httpB.get("/api/profile", {
        headers: { cookie: `rvx_session=${sessionCookie?.value ?? ""}` },
      });
      expect(revokedSessRes.statusCode).toBe(401);

      // 7. Cache write on Instance A and read on Instance B + HTTP cache + invalidation
      const catA = await httpA.get("/api/catalog/item-9");
      expect(catA.statusCode).toBe(200);
      const catB = await httpB.get("/api/catalog/item-9");
      expect(catB.statusCode).toBe(200);
      expect(catB.json()).toEqual(catA.json());

      const sumA = await httpA.get("/api/public-summary");
      expect(sumA.headers["x-cache"]).toBe("MISS");
      const sumB = await httpB.get("/api/public-summary");
      expect(sumB.headers["x-cache"]).toBe("HIT");
      expect(sumB.json()).toEqual(sumA.json());

      // Invalidate from Instance B
      const invB = await httpB.post("/api/catalog/invalidate");
      expect(invB.statusCode).toBe(200);

      // 8. Trace correlation & metrics
      expect(logsA.lines.some((l) => l["traceId"] === "4bf92f3577b34da6a3ce929d0e0e4736")).toBe(
        true,
      );
      expect(nodeA.spanExporter.getFinishedSpans().length).toBeGreaterThan(0);

      const metricsRes = await httpA.get("/metrics");
      expect(metricsRes.statusCode).toBe(200);
      const metricsText = metricsRes.text();
      expect(metricsText).toContain("rovix_auth_refresh_reuse_count");
      expect(metricsText).toContain("rovix_cache_hit_count");
      expect(metricsText).toContain("rovix_redis_operation_duration");

      // 9. Health checks (healthy)
      expect((await httpA.get("/health/live")).statusCode).toBe(200);
      const readyHealthy = await httpA.get("/health/ready");
      expect(readyHealthy.statusCode).toBe(200);
      expect(readyHealthy.json<{ ready: boolean }>()).toMatchObject({ ready: true });

      // 10. Distributed failure handling: disconnect Instance B's Redis client
      clientB.simulateDisconnect("Redis link down");

      // Liveness stays 200, Readiness drops to 503
      expect((await httpB.get("/health/live")).statusCode).toBe(200);
      const readyDown = await httpB.get("/health/ready");
      expect(readyDown.statusCode).toBe(503);

      // Rate limiter fails closed -> 503
      const limitedWhenDown = await httpB.get("/api/limited", {
        headers: { "x-client-id": "tenant-fail" },
      });
      expect(limitedWhenDown.statusCode).toBe(503);

      // Cache read fails open -> catalog route still computes and serves 200
      const catalogFallback = await httpB.get("/api/catalog/item-9");
      expect(catalogFallback.statusCode).toBe(200);

      // Reconnect recovers Instance B
      clientB.simulateReconnect();
      expect((await httpB.get("/health/ready")).statusCode).toBe(200);
    });
  });

  expect(nodeA.app.state).toBe("stopped");
  expect(nodeB.app.state).toBe("stopped");
}

describe("Phase 15 — Distributed Storage, Cache & Observability Integration", () => {
  it("runs complete multi-instance distributed flow in functional style", async () => {
    const leakDetector = createLeakDetector();
    await runDistributedScenario("functional");
    leakDetector.assertNoLeaks();
  });

  it("runs complete multi-instance distributed flow in class-based DI style", async () => {
    const leakDetector = createLeakDetector();
    await runDistributedScenario("class");
    leakDetector.assertNoLeaks();
  });

  it("enforces shared distributed rate-limit counters across Instance A and Instance B", async () => {
    const sharedRedis = createInMemoryRedisServer();
    const nodeA = createDistributedNodeApp({
      instanceId: "rl-a",
      jwtSecret: "phase15-distributed-jwt-secret-key-minimum-32-bytes",
      rateLimitMax: 3,
      redisClient: sharedRedis.createClient(),
    });
    const nodeB = createDistributedNodeApp({
      instanceId: "rl-b",
      jwtSecret: "phase15-distributed-jwt-secret-key-minimum-32-bytes",
      rateLimitMax: 3,
      redisClient: sharedRedis.createClient(),
    });

    await withTestServer(nodeA.app, async ({ client: httpA }) => {
      await withTestServer(nodeB.app, async ({ client: httpB }) => {
        const headers = { "x-client-id": "shared-caller" };
        expect((await httpA.get("/api/limited", { headers })).statusCode).toBe(200);
        expect((await httpB.get("/api/limited", { headers })).statusCode).toBe(200);
        expect((await httpA.get("/api/limited", { headers })).statusCode).toBe(200);
        // 4th request across instances hits shared limit -> 429
        const fourth = await httpB.get("/api/limited", { headers });
        expect(fourth.statusCode).toBe(429);
      });
    });
  });

  it(
    "compiles the isolated phase15-distributed-integration fixture with strict NodeNext tsc",
    { timeout: 60_000 },
    async () => {
      const tempDir = await mkdtemp(join(tmpdir(), "rovixjs-phase15-fixture-"));
      try {
        await cp(FIXTURE_DIR, tempDir, {
          filter: (src) => {
            const name = basename(src);
            return name !== "node_modules" && name !== "dist";
          },
          recursive: true,
        });

        const nodeModulesDir = join(tempDir, "node_modules");
        const scopeDir = join(nodeModulesDir, "@rovixjs");
        await mkdir(scopeDir, { recursive: true });

        const pkgNames = [
          "auth",
          "auth-jwt",
          "auth-session",
          "cache",
          "core",
          "http",
          "logger-pino",
          "node",
          "observability",
          "router",
          "security",
          "storage-redis",
          "testing",
        ];

        for (const pkg of pkgNames) {
          await symlink(join(WORKSPACE_ROOT, "packages", pkg), join(scopeDir, pkg), "junction");
        }

        const typesDir = join(nodeModulesDir, "@types");
        await mkdir(typesDir, { recursive: true });
        const rootNm = join(WORKSPACE_ROOT, "node_modules");
        await symlink(join(rootNm, "@types", "node"), join(typesDir, "node"), "junction");
        await symlink(join(rootNm, "pino"), join(nodeModulesDir, "pino"), "junction");
        await symlink(join(rootNm, "jose"), join(nodeModulesDir, "jose"), "junction");

        const tscPath = join(WORKSPACE_ROOT, "node_modules", "typescript", "bin", "tsc");
        await execFileAsync(process.execPath, [tscPath, "-p", join(tempDir, "tsconfig.json")], {
          cwd: tempDir,
          timeout: 30_000,
          windowsHide: true,
        });
      } finally {
        await rm(tempDir, { force: true, recursive: true });
      }
    },
  );
});
