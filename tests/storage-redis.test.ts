import { RefreshTokenReuseError, RefreshTokenService } from "@rovixjs/auth-jwt";
import { SessionService } from "@rovixjs/auth-session";
import { CacheManager } from "@rovixjs/cache";
import { rateLimit } from "@rovixjs/security";
import {
  REDIS_CACHE_STORE_TOKEN,
  REDIS_HEALTH_CHECK_TOKEN,
  REDIS_KV_STORE_TOKEN,
  REDIS_LOCK_MANAGER_TOKEN,
  REDIS_MANAGER_TOKEN,
  REDIS_RATE_LIMIT_STORE_TOKEN,
  REDIS_REFRESH_TOKEN_STORE_TOKEN,
  REDIS_REVOCATION_STORE_TOKEN,
  REDIS_SESSION_STORE_TOKEN,
  RedisCacheStore,
  RedisConfigurationError,
  RedisDistributedLock,
  RedisDistributedRateLimitStore,
  RedisKeyValueStore,
  RedisLockError,
  RedisRefreshTokenStore,
  RedisRevocationStore,
  RedisSessionStore,
  adaptNodeRedisClient,
  createInMemoryRedisServer,
  createRedisClient,
  createRedisFeature,
  redactRedisSecrets,
  type NodeRedisClientLike,
  type RedisManager,
} from "@rovixjs/storage-redis";
import { createFakeClock, withTestApplication } from "@rovixjs/testing";
import { afterEach, describe, expect, it, vi } from "vitest";

const liveRedisUrl = process.env["ROVIX_REDIS_TEST_URL"] ?? process.env["REDIS_URL"];
const requireInfraTests =
  process.env["ROVIX_REQUIRE_INFRA_TESTS"] === "1" ||
  process.env["ROVIX_REQUIRE_INFRA_TESTS"] === "true";

describe("@rovixjs/storage-redis", () => {
  const managers: RedisManager[] = [];

  afterEach(async () => {
    while (managers.length > 0) {
      await managers.pop()?.close();
    }
  });

  describe("RedisManager, URL Validation, Redaction & Health Checks", () => {
    it("redacts Redis credentials and validates URL/prefix configuration", () => {
      const masked = redactRedisSecrets(
        "Error connecting to redis://:superSecret@redis.prod:6379/0",
      );
      expect(masked).not.toContain("superSecret");
      expect(masked).toContain("redis://:***@redis.prod:6379");

      expect(() => createRedisClient({ url: "http://localhost:6379" })).toThrow(
        RedisConfigurationError,
      );
      expect(() => createRedisClient({ keyPrefix: "bad prefix\n" })).toThrow(
        RedisConfigurationError,
      );
    });

    it("reports healthy, degraded, and unavailable states accurately on ping()", async () => {
      const server = createInMemoryRedisServer();
      const client = server.createClient();
      const manager = createRedisClient({
        client,
        commandTimeoutMs: 200,
        keyPrefix: "app:",
        manageClient: true,
        name: "primary",
        pingDegradedLatencyMs: 20,
      });
      managers.push(manager);

      const healthy = await manager.ping();
      expect(healthy.status).toBe("healthy");
      expect(healthy.name).toBe("redis:primary");

      // Degraded on elevated latency
      client.setArtificialDelay(35);
      const degradedLatency = await manager.ping();
      expect(degradedLatency.status).toBe("degraded");
      client.setArtificialDelay(0);

      // Unavailable on disconnect (with credentials never exposed)
      client.simulateDisconnect("ECONNREFUSED redis://:topsecret@10.0.0.5:6379");
      const unavailable = await manager.ping();
      expect(unavailable.status).toBe("unavailable");
      expect(unavailable.error).not.toContain("topsecret");
      expect(unavailable.error).toContain("***@10.0.0.5:6379");

      // Recover on reconnect
      client.simulateReconnect();
      const recovered = await manager.ping();
      expect(recovered.status).toBe("healthy");

      // Closed state reports unavailable
      await manager.close();
      const afterClose = await manager.ping();
      expect(afterClose.status).toBe("unavailable");
    });

    it("adapts node-redis style clients via adaptNodeRedisClient", async () => {
      const store = new Map<string, string>();
      const fakeNodeRedis: NodeRedisClientLike = {
        del: (keys) => {
          const list = Array.isArray(keys) ? keys : [keys];
          let n = 0;
          for (const k of list) {
            if (store.delete(k)) n += 1;
          }
          return Promise.resolve(n);
        },
        eval: () => Promise.resolve([1, 1000]),
        exists: (keys) => {
          const list = Array.isArray(keys) ? keys : [keys];
          return Promise.resolve(list.filter((k) => store.has(k)).length);
        },
        get: (k) => Promise.resolve(store.get(k) ?? null),
        incr: (k) => {
          const v = Number(store.get(k) ?? "0") + 1;
          store.set(k, String(v));
          return Promise.resolve(v);
        },
        isOpen: true,
        isReady: true,
        pExpire: () => Promise.resolve(1),
        pTTL: () => Promise.resolve(1000),
        ping: () => Promise.resolve("PONG"),
        quit: () => Promise.resolve("OK"),
        sAdd: () => Promise.resolve(1),
        sMembers: () => Promise.resolve([]),
        sRem: () => Promise.resolve(0),
        scan: () => Promise.resolve({ cursor: "0", keys: [] }),
        set: (k, v) => {
          store.set(k, v);
          return Promise.resolve("OK");
        },
      };

      const adapted = adaptNodeRedisClient(fakeNodeRedis);
      const manager = createRedisClient({ client: adapted, keyPrefix: "nr:" });
      managers.push(manager);

      const kv = new RedisKeyValueStore({ manager });
      await kv.set("greeting", { msg: "hi" });
      expect(await kv.get<{ msg: string }>("greeting")).toEqual({ msg: "hi" });
      expect((await manager.ping()).status).toBe("healthy");
    });
  });

  describe("RedisKeyValueStore & RedisDistributedLock", () => {
    it("supports TTL, atomic compareAndSet, deleteIfEquals, and mutual-exclusion locks", async () => {
      const clock = createFakeClock(50_000);
      const server = createInMemoryRedisServer({ clock: () => clock.now() });
      const manager = createRedisClient({ client: server.createClient(), keyPrefix: "kvtest:" });
      managers.push(manager);

      const kv = new RedisKeyValueStore({ manager });
      expect(await kv.set("counter", { n: 1 }, { nx: true, ttlMs: 1000 })).toBe(true);
      expect(await kv.set("counter", { n: 2 }, { nx: true })).toBe(false);

      // Concurrent compareAndSet: only one caller succeeds
      const casResults = await Promise.all([
        kv.compareAndSet("counter", { n: 1 }, { n: 2 }),
        kv.compareAndSet("counter", { n: 1 }, { n: 3 }),
      ]);
      expect(casResults.filter(Boolean).length).toBe(1);

      expect(await kv.deleteIfEquals("counter", { n: 999 })).toBe(false);
      clock.advanceBy(1100);
      expect(await kv.get("counter")).toBeUndefined();

      // Distributed lock mutual exclusion + token-verified release/extend
      const lockMgr = new RedisDistributedLock({ manager });
      const lock1 = await lockMgr.acquire("job:sync", 500);
      expect(lock1).toBeDefined();
      const lock2 = await lockMgr.acquire("job:sync", 500, { retryCount: 1, retryDelayMs: 10 });
      expect(lock2).toBeUndefined();

      expect(await lock1?.extend(1000)).toBe(true);
      expect(await lock1?.release()).toBe(true);
      expect(await lock1?.release()).toBe(false);

      await expect(lockMgr.withLock("job:sync", 500, () => "locked-ok")).resolves.toBe("locked-ok");

      // After TTL expiry, lock is gone and another holder can acquire it; old holder cannot release new lock
      const holderA = await lockMgr.acquire("job:expire", 100);
      clock.advanceBy(150);
      const holderB = await lockMgr.acquire("job:expire", 500);
      expect(holderB).toBeDefined();
      expect(await holderA?.release()).toBe(false);
      expect(await holderB?.release()).toBe(true);

      // Lock acquisition error throws RedisLockError in withLock
      const held = await lockMgr.acquire("job:busy", 500);
      await expect(lockMgr.withLock("job:busy", 500, () => "nope")).rejects.toThrow(RedisLockError);
      await held?.release();
    });
  });

  describe("RedisCacheStore & RedisDistributedRateLimitStore", () => {
    it("shares cache entries and tag/prefix invalidation across instances via SCAN", async () => {
      const clock = createFakeClock(100_000);
      const server = createInMemoryRedisServer({ clock: () => clock.now() });

      const managerA = createRedisClient({ client: server.createClient(), keyPrefix: "app:" });
      const managerB = createRedisClient({ client: server.createClient(), keyPrefix: "app:" });
      managers.push(managerA, managerB);

      const cacheA = new CacheManager({
        store: new RedisCacheStore({ manager: managerA }),
      });
      const cacheB = new CacheManager({
        store: new RedisCacheStore({ manager: managerB }),
      });

      await cacheA.set("item:1", { title: "First" }, { tags: ["items"], ttlSeconds: 10 });
      await cacheA.set("item:2", { title: "Second" }, { tags: ["items"], ttlSeconds: 10 });
      expect(await cacheB.get("item:1")).toEqual({ title: "First" });

      // Tag invalidation from B removes entries written by A
      expect(await cacheB.invalidateByTag("items")).toBe(2);
      expect(await cacheA.get("item:1")).toBeUndefined();
      expect(await cacheA.get("item:2")).toBeUndefined();

      // Prefix invalidation
      await cacheA.set("cat:a", 1, { ttlSeconds: 10 });
      await cacheA.set("cat:b", 2, { ttlSeconds: 10 });
      await cacheA.set("other:c", 3, { ttlSeconds: 10 });
      expect(await cacheB.invalidateByPrefix("cat:")).toBe(2);
      expect(await cacheA.get("cat:a")).toBeUndefined();
      expect(await cacheA.get("other:c")).toBe(3);

      // Expiration
      clock.advanceBy(11_000);
      expect(await cacheB.get("other:c")).toBeUndefined();
    });

    it("enforces shared rate limits across instances and fails closed when Redis disconnects", async () => {
      const server = createInMemoryRedisServer();
      const clientA = server.createClient();
      const clientB = server.createClient();
      const managerA = createRedisClient({ client: clientA, keyPrefix: "app:" });
      const managerB = createRedisClient({ client: clientB, keyPrefix: "app:" });
      managers.push(managerA, managerB);

      const onRejected = vi.fn();
      const storeA = new RedisDistributedRateLimitStore({ manager: managerA, onRejected });
      const storeB = new RedisDistributedRateLimitStore({ manager: managerB, onRejected });

      const r1 = await storeA.increment("ip:1.2.3.4", 60_000, 3);
      const r2 = await storeB.increment("ip:1.2.3.4", 60_000, 3);
      const r3 = await storeA.increment("ip:1.2.3.4", 60_000, 3);
      const r4 = await storeB.increment("ip:1.2.3.4", 60_000, 3);

      expect(r1.isLimited).toBe(false);
      expect(r2.remaining).toBe(1);
      expect(r3.remaining).toBe(0);
      expect(r4.isLimited).toBe(true);
      expect(onRejected).toHaveBeenCalledTimes(1);

      // Fail-closed middleware returns 503 when Redis is disconnected
      const mw = rateLimit({ failureMode: "fail-closed", maxRequests: 10, store: storeA });
      clientA.simulateDisconnect();
      await expect(
        mw(
          {
            request: {
              body: (async function* () {})(),
              headers: {},
              method: "GET",
              signal: new AbortController().signal,
              url: "/",
            },
          },
          () => Promise.resolve({ statusCode: 200 }),
        ),
      ).rejects.toMatchObject({ statusCode: 503 });
    });
  });

  describe("Redis Auth Adapters (RefreshTokenStore, SessionStore, RevocationStore)", () => {
    it("atomically rotates refresh tokens and detects concurrent replay across instances", async () => {
      const clock = createFakeClock(1_000_000);
      const server = createInMemoryRedisServer({ clock: () => clock.now() });

      const mgrA = createRedisClient({ client: server.createClient(), keyPrefix: "auth:" });
      const mgrB = createRedisClient({ client: server.createClient(), keyPrefix: "auth:" });
      managers.push(mgrA, mgrB);

      const storeA = new RedisRefreshTokenStore({ clock: () => clock.now(), manager: mgrA });
      const storeB = new RedisRefreshTokenStore({ clock: () => clock.now(), manager: mgrB });
      const serviceA = new RefreshTokenService({ clock: () => clock.now(), store: storeA });
      const serviceB = new RefreshTokenService({ clock: () => clock.now(), store: storeB });

      const issued = await serviceA.issue({ userId: "user-1" });
      expect((await storeB.listUserFamilies("user-1")).length).toBe(1);

      // Concurrent rotation race across A and B: exactly one succeeds, the other detects reuse and revokes family
      const race = await Promise.allSettled([
        serviceA.rotate(issued.refreshToken),
        serviceB.rotate(issued.refreshToken),
      ]);

      const fulfilled = race.filter((r) => r.status === "fulfilled");
      const rejected = race.filter((r) => r.status === "rejected");
      expect(fulfilled.length).toBe(1);
      expect(rejected.length).toBe(1);
      expect(rejected[0]?.reason).toBeInstanceOf(RefreshTokenReuseError);

      // Even the newly rotated token is now revoked because family was compromised!
      const winnerToken =
        fulfilled[0]?.status === "fulfilled" ? fulfilled[0].value.refreshToken : "";
      await expect(serviceA.verify(winnerToken)).rejects.toMatchObject({
        code: "ROVIX_AUTH_REFRESH_REVOKED",
      });
    });

    it("supports multi-instance SessionStore lifecycle (set, get, touch, atomic rotate, deleteByUserId)", async () => {
      const clock = createFakeClock(2_000_000);
      const server = createInMemoryRedisServer({ clock: () => clock.now() });
      const mgrA = createRedisClient({ client: server.createClient(), keyPrefix: "auth:" });
      const mgrB = createRedisClient({ client: server.createClient(), keyPrefix: "auth:" });
      managers.push(mgrA, mgrB);

      const storeA = new RedisSessionStore({ clock: () => clock.now(), manager: mgrA });
      const storeB = new RedisSessionStore({ clock: () => clock.now(), manager: mgrB });
      const svcA = new SessionService({
        clock: () => clock.now(),
        cookie: { allowInsecureInProduction: true, secure: false },
        maxLifetimeMs: 60_000,
        sliding: true,
        store: storeA,
        ttlMs: 10_000,
      });
      const svcB = new SessionService({
        clock: () => clock.now(),
        cookie: { allowInsecureInProduction: true, secure: false },
        maxLifetimeMs: 60_000,
        sliding: true,
        store: storeB,
        ttlMs: 10_000,
      });

      const created = await svcA.createSession({ roles: ["member"], userId: "u-99" });
      clock.advanceBy(5_000);

      // Read & sliding touch from instance B
      const loaded = await svcB.getSession(created.sessionId);
      expect(loaded?.refreshed).toBe(true);
      expect(loaded?.session.record.userId).toBe("u-99");

      // Fixation-safe rotation on B invalidates old session ID on A
      const rotated = await svcB.regenerateSession(created.sessionId, { roles: ["admin"] });
      expect(await svcA.getSession(created.sessionId)).toBeUndefined();
      expect((await svcA.getSession(rotated.sessionId))?.session.record.roles).toEqual(["admin"]);

      // Second session + logout-all-devices
      await svcA.createSession({ userId: "u-99" });
      expect((await storeB.listByUserId("u-99")).length).toBe(2);
      expect(await storeA.deleteByUserId("u-99")).toBe(2);
      expect((await storeB.listByUserId("u-99")).length).toBe(0);
    });

    it("supports shared TTL-aware token revocation and monotonic user revocation", async () => {
      const clock = createFakeClock(3_000_000);
      const server = createInMemoryRedisServer({ clock: () => clock.now() });
      const mgrA = createRedisClient({ client: server.createClient(), keyPrefix: "rev:" });
      const mgrB = createRedisClient({ client: server.createClient(), keyPrefix: "rev:" });
      managers.push(mgrA, mgrB);

      const revA = new RedisRevocationStore({ clock: () => clock.now(), manager: mgrA });
      const revB = new RedisRevocationStore({ clock: () => clock.now(), manager: mgrB });

      await revA.revokeToken("jti-1", clock.now() + 500, "logout");
      expect(await revB.isTokenRevoked("jti-1")).toBe(true);
      clock.advanceBy(600);
      expect(await revB.isTokenRevoked("jti-1")).toBe(false);

      // Monotonic user revocation: older timestamp never overrides newer timestamp
      await revA.revokeUser("u-1", 5_000, "logout_all");
      await revB.revokeUser("u-1", 3_000, "older_event");
      expect(await revA.getUserRevokedBefore("u-1")).toBe(5_000);
      expect(await revB.isUserRevoked("u-1", 4_500)).toBe(true);
      expect(await revB.isUserRevoked("u-1", 6_000)).toBe(false);
    });

    it("registers all Redis tokens and lifecycle disposal via createRedisFeature", async () => {
      const server = createInMemoryRedisServer();
      const client = server.createClient();

      await withTestApplication(
        {
          features: [createRedisFeature({ client, manageClient: true })],
          routes: (routes, container) => {
            expect(container?.has(REDIS_MANAGER_TOKEN)).toBe(true);
            expect(container?.has(REDIS_KV_STORE_TOKEN)).toBe(true);
            expect(container?.has(REDIS_LOCK_MANAGER_TOKEN)).toBe(true);
            expect(container?.has(REDIS_HEALTH_CHECK_TOKEN)).toBe(true);
            expect(container?.has(REDIS_CACHE_STORE_TOKEN)).toBe(true);
            expect(container?.has(REDIS_RATE_LIMIT_STORE_TOKEN)).toBe(true);
            expect(container?.has(REDIS_REFRESH_TOKEN_STORE_TOKEN)).toBe(true);
            expect(container?.has(REDIS_SESSION_STORE_TOKEN)).toBe(true);
            expect(container?.has(REDIS_REVOCATION_STORE_TOKEN)).toBe(true);

            routes.get("/redis-health", async (ctx) => {
              const hc = container?.get(REDIS_HEALTH_CHECK_TOKEN);
              return ctx.json(await hc?.check());
            });
          },
        },
        async ({ client: http }) => {
          const res = await http.get("/redis-health");
          expect(res.statusCode).toBe(200);
          expect(res.json<{ status: string }>()).toMatchObject({ status: "healthy" });
        },
      );

      expect(client.status).toBe("end");
    });
  });

  describe.skipIf(!requireInfraTests && !liveRedisUrl)(
    "Optional Real Redis Server Integration",
    () => {
      it("connects, executes Lua rotation, rate limiting, cache, and pings real Redis", async () => {
        if (liveRedisUrl === undefined || liveRedisUrl.trim().length === 0) {
          throw new Error(
            "ROVIX_REQUIRE_INFRA_TESTS=1 requires ROVIX_REDIS_TEST_URL (or REDIS_URL) to be configured.",
          );
        }
        const manager = createRedisClient({
          keyPrefix: `rovix_test_${String(Date.now())}:`,
          url: liveRedisUrl,
        });
        managers.push(manager);
        await manager.connect();
        const health = await manager.ping();
        expect(health.status).toBe("healthy");

        const rtStore = new RedisRefreshTokenStore({ manager });
        const svc = new RefreshTokenService({ store: rtStore });
        const issued = await svc.issue({ userId: "real-user" });
        const rotated = await svc.rotate(issued.refreshToken);
        expect(rotated.record.generation).toBe(2);
        await expect(svc.rotate(issued.refreshToken)).rejects.toThrow(RefreshTokenReuseError);

        const cache = new CacheManager({ store: new RedisCacheStore({ manager }) });
        await cache.set("k1", { ok: true }, { tags: ["live"], ttlSeconds: 30 });
        expect(await cache.get("k1")).toEqual({ ok: true });
        expect(await cache.invalidateByTag("live")).toBe(1);
        expect(await cache.get("k1")).toBeUndefined();

        const rlStore = new RedisDistributedRateLimitStore({ manager });
        const rl1 = await rlStore.increment("live-ip", 60_000, 2);
        const rl2 = await rlStore.increment("live-ip", 60_000, 2);
        const rl3 = await rlStore.increment("live-ip", 60_000, 2);
        expect(rl1.isLimited).toBe(false);
        expect(rl2.remaining).toBe(0);
        expect(rl3.isLimited).toBe(true);
      });
    },
  );
});
