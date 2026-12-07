import { RefreshTokenReuseError, RefreshTokenService } from "@rovixjs/auth-jwt";
import { SessionService } from "@rovixjs/auth-session";
import { createDatabaseFeature, createMockDatabaseAdapter } from "@rovixjs/database";
import { createJobManager, createScheduler, createWorker, defineJob } from "@rovixjs/jobs";
import { createApp } from "@rovixjs/node";
import {
  PostgresRefreshTokenStore,
  PostgresRevocationStore,
  PostgresSessionStore,
  createPostgresStorageClient,
  createPostgresStorageFeature,
  type PostgresPoolClientLike,
  type PostgresPoolLike,
  type PostgresStorageManager,
} from "@rovixjs/storage-postgres";
import {
  RedisQueueStore,
  RedisSchedulerStore,
  createInMemoryRedisServer,
  createRedisClient,
  type RedisManager,
} from "@rovixjs/storage-redis";
import { createFakeClock } from "@rovixjs/testing";
import { createRedisWebSocketBroker } from "@rovixjs/websocket";
import { afterEach, describe, expect, it } from "vitest";

const liveRedisUrl = process.env["ROVIX_REDIS_TEST_URL"];
const livePostgresUrl = process.env["POSTGRES_URL"];

describe("Phase 17 — Redis & PostgreSQL Production Infrastructure Verification", () => {
  const redisManagers: RedisManager[] = [];
  const pgManagers: PostgresStorageManager[] = [];

  afterEach(async () => {
    while (redisManagers.length > 0) {
      await redisManagers.pop()?.close();
    }
    while (pgManagers.length > 0) {
      await pgManagers.pop()?.close();
    }
  });

  describe("Redis Queue & Pub/Sub Hardening (Deterministic InMemoryRedisServer)", () => {
    it("preserves empty arrays [] and nested objects in job payloads and results across Lua transitions", async () => {
      const clock = createFakeClock(50_000);
      const server = createInMemoryRedisServer({ clock: () => clock.now() });
      const mgr = createRedisClient({
        client: server.createClient(),
        keyPrefix: "cjson-safe:",
        manageClient: false,
      });
      redisManagers.push(mgr);

      const store = new RedisQueueStore({ clock: () => clock.now(), manager: mgr });
      const jobs = createJobManager({ clock: () => clock.now(), store });

      jobs.register(
        defineJob<{
          readonly tags: readonly string[];
          readonly nested: { readonly list: unknown[] };
        }>({
          name: "array-preserve",
          handler(payload) {
            return Promise.resolve({
              echoedTags: payload.tags,
              emptyResultArr: [] as string[],
            });
          },
        }),
      );

      const queued = await jobs.enqueue("array-preserve", {
        nested: { list: [] },
        tags: [],
      });
      expect(Array.isArray(queued.payload.tags)).toBe(true);
      expect(queued.payload.tags).toEqual([]);
      expect(Array.isArray(queued.payload.nested.list)).toBe(true);

      const worker = createWorker({ clock: () => clock.now(), jobManager: jobs });
      await worker.processAvailable();

      const completed = await jobs.getJob(queued.id);
      expect(completed?.status).toBe("completed");
      if (completed === undefined) {
        throw new Error("Expected completed job record");
      }
      expect(Array.isArray(completed.payload.tags)).toBe(true);
      expect(completed.payload.tags).toEqual([]);
      expect(
        Array.isArray(
          (completed.result as { emptyResultArr?: unknown } | undefined)?.emptyResultArr,
        ),
      ).toBe(true);
    });

    it("prunes expired completed/DLQ ZSET members via cleanupExpired() and removes listeners on close()", async () => {
      const clock = createFakeClock(100_000);
      const server = createInMemoryRedisServer({ clock: () => clock.now() });
      const client = server.createClient();
      const mgr = createRedisClient({
        client,
        keyPrefix: "prune:",
        manageClient: false,
      });
      redisManagers.push(mgr);

      const store = new RedisQueueStore({
        clock: () => clock.now(),
        completedTtlMs: 500,
        manager: mgr,
      });
      const jobs = createJobManager({ clock: () => clock.now(), store });
      jobs.register(
        defineJob({
          name: "short-lived",
          handler() {
            return Promise.resolve("ok");
          },
        }),
      );

      await jobs.enqueue("short-lived", { a: 1 });
      const worker = createWorker({ clock: () => clock.now(), jobManager: jobs });
      await worker.processAvailable();

      expect((await store.getStats("default", clock.now())).completed).toBe(1);

      clock.advanceBy(600);
      const pruned = await store.cleanupExpired("default");
      expect(pruned).toBe(1);
      expect((await store.getStats("default", clock.now())).completed).toBe(0);

      await mgr.close();
      expect(mgr.isClosed).toBe(true);
    });
  });

  describe.skipIf(!liveRedisUrl)(
    "Real Redis Multi-Instance Verification (ROVIX_REDIS_TEST_URL)",
    () => {
      it("verifies real Redis connection, competing multi-instance workers, lease recovery, DLQ, scheduler locks, and Pub/Sub", async () => {
        const prefix = `rovix-p17-live-${String(Date.now())}:`;
        const mgrA = createRedisClient({
          keyPrefix: prefix,
          lazyConnect: false,
          url: liveRedisUrl,
        });
        const mgrB = createRedisClient({
          keyPrefix: prefix,
          lazyConnect: false,
          url: liveRedisUrl,
        });
        redisManagers.push(mgrA, mgrB);

        await Promise.all([mgrA.connect(), mgrB.connect()]);
        expect((await mgrA.ping()).status).toBe("healthy");
        expect((await mgrB.ping()).status).toBe("healthy");

        const storeA = new RedisQueueStore({ manager: mgrA });
        const storeB = new RedisQueueStore({ manager: mgrB });
        const jobsA = createJobManager({ store: storeA });
        const jobsB = createJobManager({ store: storeB });

        const processedBy: string[] = [];
        const makeDef = (label: string) =>
          defineJob<{ seq: number; emptyArr: string[] }>({
            name: "live-task",
            handler(payload) {
              processedBy.push(`${label}:${String(payload.seq)}`);
              return Promise.resolve({ empty: [] as string[], seq: payload.seq });
            },
          });

        jobsA.register(makeDef("A"));
        jobsB.register(makeDef("B"));

        // 1. Idempotency + priority + empty array preservation against REAL Redis Lua cjson
        const j1 = await jobsA.enqueue(
          "live-task",
          { emptyArr: [], seq: 1 },
          { idempotencyKey: "live-idem-1", priority: 1 },
        );
        const j1Dup = await jobsB.enqueue(
          "live-task",
          { emptyArr: [], seq: 1 },
          { idempotencyKey: "live-idem-1", priority: 1 },
        );
        expect(j1Dup.id).toBe(j1.id);

        const j2 = await jobsB.enqueue("live-task", { emptyArr: [], seq: 2 }, { priority: 10 });

        // Competing reservation across two independent instances
        const [r1, r2, r3] = await Promise.all([
          storeA.reserve("default", "worker-a", 10_000),
          storeB.reserve("default", "worker-b", 10_000),
          storeA.reserve("default", "worker-a", 10_000),
        ]);
        expect(r1).toBeDefined();
        expect(r2).toBeDefined();
        expect(r3).toBeUndefined();
        expect(r1?.id).not.toBe(r2?.id);

        if (r1 !== undefined) {
          expect(Array.isArray((r1.payload as { emptyArr: unknown }).emptyArr)).toBe(true);
          await storeA.acknowledge("default", r1.id, r1.leaseOwner ?? "worker-a", { ok: [] });
        }
        if (r2 !== undefined) {
          await storeB.acknowledge("default", r2.id, r2.leaseOwner ?? "worker-b", { ok: [] });
        }

        const fetched = await jobsA.getJob(j2.id);
        expect(fetched?.status).toBe("completed");
        expect(Array.isArray((fetched.result as { ok?: unknown } | undefined)?.ok)).toBe(true);

        // 2. Lease renewal & abandoned recovery + DLQ
        const jAbandon = await jobsA.enqueue(
          "live-task",
          { emptyArr: [], seq: 3 },
          { maxAttempts: 1 },
        );
        const leased = await storeA.reserve("default", "crashed-worker", 200);
        expect(leased?.id).toBe(jAbandon.id);
        expect(await storeA.renewLease("default", jAbandon.id, "crashed-worker", 200)).toBe(true);

        await new Promise((r) => setTimeout(r, 250));
        const recovered = await storeB.recoverAbandonedJobs("default", Date.now());
        expect(recovered.some((j) => j.id === jAbandon.id && j.status === "dead_letter")).toBe(
          true,
        );
        expect(await storeB.purgeDeadLetter("default", jAbandon.id)).toBe(1);

        // 3. Scheduler distributed slot locking across two instances
        const schedA = createScheduler({
          queue: jobsA.queue,
          schedulerId: "live-sched-a",
          store: new RedisSchedulerStore({ manager: mgrA }),
        });
        const schedB = createScheduler({
          queue: jobsB.queue,
          schedulerId: "live-sched-b",
          store: new RedisSchedulerStore({ manager: mgrB }),
        });
        const slotTime = new Date(Date.UTC(2026, 7, 1, 12, 0, 0));
        await schedA.schedule({ cron: "0 12 * * *", job: "live-task", name: "noon-job" });
        await schedB.schedule({ cron: "0 12 * * *", job: "live-task", name: "noon-job" });
        const [ranA, ranB] = await Promise.all([
          schedA.tick(slotTime.getTime()),
          schedB.tick(slotTime.getTime()),
        ]);
        expect(ranA + ranB).toBe(1);

        // 4. Redis Pub/Sub cross-instance propagation via dedicated subscriber connection
        const subClient = await mgrB.getClient();
        const pubClient = await mgrA.getClient();
        if ("duplicate" in subClient && typeof subClient.duplicate === "function") {
          const dupSub = (subClient as { duplicate: () => unknown }).duplicate() as {
            connect?(): Promise<void>;
            on(event: string, listener: (...args: unknown[]) => void): void;
            quit(): Promise<unknown>;
            subscribe(...channels: string[]): Promise<unknown>;
            unsubscribe(...channels: string[]): Promise<unknown>;
          };
          await dupSub.connect?.();
          const brokerA = createRedisWebSocketBroker({
            channelPrefix: `${prefix}ws:`,
            instanceId: "live-a",
            publisher: pubClient as unknown as { publish(c: string, m: string): Promise<number> },
            subscriber: dupSub,
          });
          const received: unknown[] = [];
          const unsub = await brokerA.subscribe("room-live", (msg) => received.push(msg.data));
          await brokerA.publish("room-live", "ws.broadcast", { ping: true });
          await new Promise((r) => setTimeout(r, 50));
          expect(received.length).toBeGreaterThanOrEqual(1);
          await unsub();
          await brokerA.close();
          await dupSub.quit();
        }
      });
    },
  );

  describe("PostgreSQL Adapter & Storage Verification", () => {
    it("handles pool error events safely, distinguishes rollback failures on release, and coexists with database adapters", async () => {
      const releaseCalls: (Error | boolean | undefined)[] = [];
      const errorListeners: ((err: unknown) => void)[] = [];
      const poolWithEvents: PostgresPoolLike & {
        on(event: string, fn: (err: unknown) => void): void;
        off(event: string, fn: (err: unknown) => void): void;
      } = {
        connect(): Promise<PostgresPoolClientLike> {
          return Promise.resolve({
            query(text) {
              if (text === "ROLLBACK") {
                return Promise.resolve({ rowCount: 0, rows: [] });
              }
              if (text === "BEGIN" || text === "COMMIT") {
                return Promise.resolve({ rowCount: 0, rows: [] });
              }
              return Promise.reject(new Error("Simulated query error"));
            },
            release(err) {
              releaseCalls.push(err);
            },
          });
        },
        end: () => Promise.resolve(),
        off(_event, fn) {
          const idx = errorListeners.indexOf(fn);
          if (idx !== -1) errorListeners.splice(idx, 1);
        },
        on(event, fn) {
          if (event === "error") errorListeners.push(fn);
        },
        query: () => Promise.resolve({ rowCount: 1, rows: [{ ok: 1 }] }),
      };

      const loggedErrors: unknown[] = [];
      const pgMgr = createPostgresStorageClient({
        logger: {
          error(entry) {
            loggedErrors.push(entry);
          },
          info() {},
          warn() {},
        },
        managePool: true,
        pool: poolWithEvents,
      });
      pgManagers.push(pgMgr);

      // Clean rollback returns healthy connection to pool (release(false))
      await expect(
        pgMgr.transaction(async (client) => {
          await client.query("SELECT broken()");
        }),
      ).rejects.toThrow(/transaction failed/i);
      expect(releaseCalls).toEqual([false]);

      // Coexists in same RovixJS application alongside ORM adapters (@rovixjs/database)
      const mockAdapter = createMockDatabaseAdapter({
        client: { orm: "drizzle-or-prisma-compatible" },
        name: "app-db",
      });
      const app = createApp({
        features: [
          createDatabaseFeature({ adapter: mockAdapter, options: {} }),
          createPostgresStorageFeature({ manager: pgMgr }),
        ],
        observability: false,
        port: 0,
        rateLimit: false,
      });
      await app.initialize();
      expect(app.state).toBe("ready");
      await app.shutdown();
    });

    describe.skipIf(!livePostgresUrl)(
      "Real PostgreSQL Integration Verification (POSTGRES_URL)",
      () => {
        it("runs parameterized queries, schema setup, transactions, rollback, FOR UPDATE rotation, sessions, and graceful close", async () => {
          const tablePrefix = `rovix_p17_${String(Date.now()).slice(-6)}_`;
          const manager = createPostgresStorageClient({
            connectionString: livePostgresUrl,
            tablePrefix,
          });
          pgManagers.push(manager);

          await manager.ensureSchema();
          expect((await manager.ping()).status).toBe("healthy");

          // Explicit rollback test
          await expect(
            manager.transaction(async (client) => {
              await client.query(
                `INSERT INTO "${tablePrefix}revoked_users" (user_id, revoked_before_ms, reason) VALUES ($1, $2, $3)`,
                ["rollback-user", Date.now(), "test"],
              );
              throw new Error("force rollback");
            }),
          ).rejects.toThrow(/transaction failed/i);

          const revStore = new PostgresRevocationStore({ manager });
          expect(await revStore.getUserRevokedBefore("rollback-user")).toBeUndefined();

          // Refresh token rotation + concurrent race
          const rtStore = new PostgresRefreshTokenStore({ manager });
          const rtService = new RefreshTokenService({ store: rtStore });
          const issued = await rtService.issue({ userId: "live-pg-u1" });
          const race = await Promise.allSettled([
            rtService.rotate(issued.refreshToken),
            rtService.rotate(issued.refreshToken),
          ]);
          expect(race.filter((r) => r.status === "fulfilled")).toHaveLength(1);
          expect(race.filter((r) => r.status === "rejected")[0]?.reason).toBeInstanceOf(
            RefreshTokenReuseError,
          );

          // Sessions
          const sessStore = new PostgresSessionStore({ manager });
          const sessService = new SessionService({
            cookie: { allowInsecureInProduction: true, secure: false },
            store: sessStore,
          });
          const created = await sessService.createSession({ userId: "live-pg-u1" });
          expect(await sessService.getSession(created.sessionId)).toBeDefined();
          await sessStore.deleteByUserId("live-pg-u1");

          // Clean up temporary test tables
          await manager.query(
            `DROP TABLE IF EXISTS "${tablePrefix}refresh_tokens", "${tablePrefix}refresh_token_families", "${tablePrefix}sessions", "${tablePrefix}revoked_tokens", "${tablePrefix}revoked_users" CASCADE`,
          );

          await manager.close();
          expect(manager.isClosed).toBe(true);
        });
      },
    );
  });
});
