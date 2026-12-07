import { get as httpGet } from "node:http";

import { defineFeature } from "@rovixjs/core";
import { createJobManager, createJobsFeature, createWorker, defineJob } from "@rovixjs/jobs";
import { createApp } from "@rovixjs/node";
import {
  type PostgresStorageManager,
  createPostgresStorageClient,
  type PostgresPoolClientLike,
  type PostgresPoolLike,
} from "@rovixjs/storage-postgres";
import {
  RedisQueueStore,
  RedisSchedulerStore,
  createInMemoryRedisServer,
  createRedisClient,
} from "@rovixjs/storage-redis";
import { createEventStream, sse } from "@rovixjs/stream";
import {
  RedisWebSocketBroker,
  WEBSOCKET_GATEWAY_TOKEN,
  createWebSocketFeature,
  defineWebSocketHandler,
} from "@rovixjs/websocket";
import { describe, expect, it } from "vitest";

const liveRedisUrl = process.env["ROVIX_REDIS_TEST_URL"];
const requireInfraTests =
  process.env["ROVIX_REQUIRE_INFRA_TESTS"] === "1" ||
  process.env["ROVIX_REQUIRE_INFRA_TESTS"] === "true";

describe("Phase 18 — Workstreams A, C, D & E: Lifecycle, Stress & Distributed Recovery", () => {
  describe("Workstream A & C: Redis & PostgreSQL Lifecycle Edge Cases", () => {
    it("prevents leaked clients when RedisManager.close() is called concurrently with connect/init", async () => {
      const server = createInMemoryRedisServer();
      const client = server.createClient();
      const mgr = createRedisClient({ client, manageClient: true, name: "close-race" });

      await Promise.all([mgr.connect(), mgr.close()]);
      expect(mgr.isClosed).toBe(true);
      await expect(mgr.getClient()).rejects.toThrow(/closed/i);
    });

    it("handles PostgreSQL rollback failures/timeouts by discarding broken clients (release(true))", async () => {
      const releaseArgs: (boolean | Error | undefined)[] = [];
      const brokenPool: PostgresPoolLike = {
        connect(): Promise<PostgresPoolClientLike> {
          return Promise.resolve({
            query(text) {
              if (text === "BEGIN") {
                return Promise.resolve({ rowCount: 0, rows: [] });
              }
              if (text === "ROLLBACK") {
                return Promise.reject(new Error("Connection terminated unexpectedly"));
              }
              return Promise.reject(new Error("Query failed"));
            },
            release(err) {
              releaseArgs.push(err);
            },
          });
        },
        end: () => Promise.resolve(),
        query: () => Promise.resolve({ rowCount: 0, rows: [] }),
      };

      const pgMgr: PostgresStorageManager = createPostgresStorageClient({
        managePool: true,
        pool: brokenPool,
        queryTimeoutMs: 100,
      });

      await expect(
        pgMgr.transaction(async (client) => {
          await client.query("INSERT INTO t VALUES (1)");
        }),
      ).rejects.toThrow(/transaction failed/i);

      // Broken client MUST be evicted from pool (release(true))
      expect(releaseArgs).toEqual([true]);

      // Close while pool is unavailable / hanging end() still finishes cleanly within timeout
      const hangingPool: PostgresPoolLike = {
        connect: () => Promise.reject(new Error("unavailable")),
        end: () => new Promise<void>(() => {}),
        query: () => Promise.reject(new Error("unavailable")),
      };
      const hangingMgr = createPostgresStorageClient({
        managePool: true,
        pool: hangingPool,
        queryTimeoutMs: 50,
      });
      await expect(hangingMgr.close()).resolves.toBeUndefined();
      expect(hangingMgr.isClosed).toBe(true);
    });
  });

  describe("Workstream C: Graceful Shutdown & Partial Startup Rollback", () => {
    it("drains active HTTP, WebSocket, SSE, and Jobs cleanly and supports repeated shutdowns", async () => {
      const stream = createEventStream({ heartbeatIntervalMs: 25 });
      const server = createInMemoryRedisServer();
      const redisMgr = createRedisClient({
        client: server.createClient(),
        keyPrefix: "shutdown:",
        manageClient: true,
      });
      const queueStore = new RedisQueueStore({ manager: redisMgr });

      let jobAborted = false;
      let jobStarted!: () => void;
      const jobStartedPromise = new Promise<void>((r) => {
        jobStarted = r;
      });

      const app = createApp({
        features: [
          createWebSocketFeature({
            handlers: [
              defineWebSocketHandler({
                heartbeatIntervalMs: 0,
                path: "/ws/drain",
              }),
            ],
            shutdownTimeoutMs: 1_000,
          }),
          createJobsFeature({
            autoStartWorker: true,
            concurrency: 1,
            jobs: [
              defineJob({
                name: "long-task",
                async handler(_p, ctx) {
                  jobStarted();
                  await new Promise<void>((resolve) => {
                    ctx.signal.addEventListener(
                      "abort",
                      () => {
                        jobAborted = true;
                        resolve();
                      },
                      { once: true },
                    );
                  });
                },
              }),
            ],
            shutdownTimeoutMs: 300,
            store: queueStore,
          }),
        ],
        observability: false,
        port: 0,
        rateLimit: false,
        shutdownTimeoutMs: 2_000,
      });

      let inFlightHttpStarted!: () => void;
      const inFlightHttpPromise = new Promise<void>((r) => {
        inFlightHttpStarted = r;
      });

      app.get("/slow-http", async (ctx) => {
        inFlightHttpStarted();
        await new Promise((r) => setTimeout(r, 80));
        return ctx.json({ drained: true });
      });

      app.get("/sse", (ctx) => sse(stream, { signal: ctx.signal }));

      const addr = await app.listen();
      const baseUrl = `http://127.0.0.1:${String(addr.port)}`;

      // Start an active SSE consumer and read initial frame so connection is established
      const sseAbort = new AbortController();
      const sseRes = await fetch(`${baseUrl}/sse`, { signal: sseAbort.signal });
      expect(sseRes.status).toBe(200);
      if (!sseRes.body) {
        throw new Error("Missing SSE response body");
      }
      const sseReader = sseRes.body.getReader();
      stream.publish("hello", { ok: true });
      const firstSseChunk = await sseReader.read();
      expect(firstSseChunk.done).toBe(false);

      // Start an active WebSocket session
      const ws = new WebSocket(`ws://127.0.0.1:${String(addr.port)}/ws/drain`);
      await new Promise<void>((resolve, reject) => {
        ws.addEventListener(
          "open",
          () => {
            resolve();
          },
          { once: true },
        );
        ws.addEventListener(
          "error",
          () => {
            reject(new Error("WS failed"));
          },
          { once: true },
        );
      });
      const wsClosed = new Promise<number>((resolve) => {
        ws.addEventListener(
          "close",
          (e) => {
            resolve(e.code);
          },
          { once: true },
        );
      });

      // Start an active background job
      const { JOB_MANAGER_TOKEN } = await import("@rovixjs/jobs");
      if (!app.container) {
        throw new Error("Missing app container");
      }
      const jm = app.container.get(JOB_MANAGER_TOKEN);
      const activeJob = await jm.enqueue("long-task", { step: 1 });
      await jobStartedPromise;

      // Start an in-flight HTTP request
      const httpPromise = new Promise<string>((resolve, reject) => {
        httpGet(`${baseUrl}/slow-http`, (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (c: Buffer) => {
            chunks.push(c);
          });
          res.on("end", () => {
            resolve(Buffer.concat(chunks).toString("utf8"));
          });
        }).on("error", reject);
      });
      await inFlightHttpPromise;

      // Simulate Redis disconnecting right before shutdown (testing shutdown resilience when Redis is down)
      const workerClient = await redisMgr.getClient();
      (workerClient as { simulateDisconnect?: (reason?: string) => void }).simulateDisconnect?.(
        "ECONNREFUSED",
      );

      // Trigger repeated concurrent close() calls + stream.close()
      await stream.close();
      while (!(await sseReader.read()).done) {
        // Drain any buffered SSE heartbeat chunks until stream terminates cleanly
      }
      await sseReader.cancel().catch(() => {});
      sseAbort.abort();

      await Promise.all([app.close(), app.close(), app.shutdown()]);

      expect(app.state).toBe("stopped");
      expect(JSON.parse(await httpPromise)).toEqual({ drained: true });
      expect(await wsClosed).toBe(1001);
      expect(jobAborted).toBe(true);
      // Since Redis was unavailable during shutdown, reconnect Redis to inspect queue state
      (workerClient as { simulateReconnect?: () => void }).simulateReconnect?.();
      const jobAfter = await jm.getJob(activeJob.id);
      expect(jobAfter).toBeDefined();

      await redisMgr.close();
    });

    it("rolls back previously initialized features in reverse order on partial startup failure", async () => {
      const events: string[] = [];
      const f1 = defineFeature({
        dispose: () => {
          events.push("f1.dispose");
        },
        initialize: () => {
          events.push("f1.init");
        },
        name: "feature-one",
      });
      const f2 = defineFeature({
        dispose: () => {
          events.push("f2.dispose");
        },
        initialize: () => {
          events.push("f2.init");
          throw new Error("Simulated feature 2 startup failure");
        },
        name: "feature-two",
      });

      const app = createApp({
        features: [f1, f2],
        gracefulShutdown: true,
        observability: false,
        port: 0,
        rateLimit: false,
      });

      const sigintBefore = process.listenerCount("SIGINT");
      let caughtInitError: unknown;
      try {
        await app.initialize();
      } catch (err) {
        caughtInitError = err;
      }
      expect(caughtInitError).toBeInstanceOf(Error);
      expect((caughtInitError as { cause?: Error }).cause?.message).toContain(
        "Simulated feature 2 startup failure",
      );
      expect(app.state).toBe("failed");
      expect(events).toEqual(["f1.init", "f2.init", "f1.dispose"]);
      expect(process.listenerCount("SIGINT")).toBe(sigintBefore);
    });
  });

  describe("Workstream D: Resource Cleanup & Leak Prevention Stress", () => {
    it("cleans up rooms, subscribers, timers, and broker listeners across repeated lifecycles", async () => {
      const server = createInMemoryRedisServer();
      const pubClient = server.createClient();
      const subClient = server.createClient();
      let activeMessageListeners = 0;
      const trackedSub = {
        on(event: string, listener: (...args: unknown[]) => void) {
          if (event === "message") activeMessageListeners += 1;
          subClient.on(event, listener);
        },
        off(event: string, listener: (...args: unknown[]) => void) {
          if (event === "message") activeMessageListeners = Math.max(0, activeMessageListeners - 1);
          subClient.off(event, listener);
        },
        subscribe: (...channels: string[]) => subClient.subscribe(...channels),
        unsubscribe: (...channels: string[]) => subClient.unsubscribe(...channels),
      };
      const broker = new RedisWebSocketBroker({
        publisher: pubClient,
        subscriber: trackedSub,
      });

      const app = createApp({
        features: [
          createWebSocketFeature({
            broker,
            handlers: [
              defineWebSocketHandler({
                heartbeatIntervalMs: 0,
                path: "/ws/stress",
                onConnect(ctx) {
                  ctx.join("stress-room");
                },
              }),
            ],
          }),
        ],
        observability: false,
        port: 0,
        rateLimit: false,
      });

      const addr = await app.listen();
      if (!app.container) {
        throw new Error("Missing app container");
      }
      const gateway = app.container.get(WEBSOCKET_GATEWAY_TOKEN);

      // 30 sequential WebSocket connect/message/disconnect cycles
      for (let i = 0; i < 30; i += 1) {
        const ws = new WebSocket(`ws://127.0.0.1:${String(addr.port)}/ws/stress`);
        await new Promise<void>((resolve, reject) => {
          ws.addEventListener(
            "open",
            () => {
              resolve();
            },
            { once: true },
          );
          ws.addEventListener(
            "error",
            () => {
              reject(new Error("WS connect failed"));
            },
            { once: true },
          );
        });
        ws.close(1000, "done");
        await new Promise<void>((resolve) => {
          ws.addEventListener(
            "close",
            () => {
              resolve();
            },
            { once: true },
          );
        });
      }

      // Allow close microtasks to settle
      await new Promise((r) => setTimeout(r, 30));
      expect(gateway.activeConnections).toBe(0);
      expect(gateway.getRoomConnections("stress-room")).toHaveLength(0);

      // 100 SSE subscribe/unsubscribe cycles
      const stream = createEventStream({ heartbeatIntervalMs: 50, maxBufferSize: 16 });
      for (let i = 0; i < 100; i += 1) {
        const iter = stream.subscribe({ channel: "c1" })[Symbol.asyncIterator]();
        stream.publish("tick", { i }, { channel: "c1" });
        await iter.next();
        await iter.return?.();
      }
      expect(stream.activeConnections).toBe(0);

      await stream.close();
      await app.shutdown();
      expect(activeMessageListeners).toBe(0);
    });
  });

  describe.skipIf(!requireInfraTests && !liveRedisUrl)(
    "Workstream E: Live Redis Distributed Failure & Recovery",
    () => {
      it("recovers crashed worker leases, handles graceful worker handoff, and respects scheduler lock expiration against real Redis", async () => {
        if (liveRedisUrl === undefined || liveRedisUrl.trim().length === 0) {
          throw new Error(
            "ROVIX_REQUIRE_INFRA_TESTS=1 requires ROVIX_REDIS_TEST_URL to be configured.",
          );
        }

        const prefix = `rovix-p18-dist-${String(Date.now())}:`;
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
        try {
          await Promise.all([mgrA.connect(), mgrB.connect()]);

          const storeA = new RedisQueueStore({ manager: mgrA });
          const storeB = new RedisQueueStore({ manager: mgrB });
          const jobsA = createJobManager({ store: storeA });
          const jobsB = createJobManager({ store: storeB });

          const executions: string[] = [];
          const def = (node: string) =>
            defineJob<{ id: string }>({
              name: "dist-work",
              retry: { attempts: 3, backoff: "fixed", initialDelayMs: 10 },
              handler(payload, ctx) {
                executions.push(`${node}:${payload.id}:attempt-${String(ctx.attempt)}`);
                return Promise.resolve({ completedBy: node });
              },
            });
          jobsA.register(def("A"));
          jobsB.register(def("B"));

          // 1. Crashed worker lease expiry -> recovered and completed by peer worker B (at-least-once)
          const j1 = await jobsA.enqueue("dist-work", { id: "crash-1" }, { maxAttempts: 2 });
          const reservedByDeadA = await storeA.reserve("default", "dead-worker-a", 150);
          expect(reservedByDeadA?.id).toBe(j1.id);

          await new Promise((r) => setTimeout(r, 200));
          const recovered = await storeB.recoverAbandonedJobs("default", Date.now());
          expect(recovered.some((r) => r.id === j1.id && r.status === "waiting")).toBe(true);

          const workerB = createWorker({ jobManager: jobsB, workerId: "live-worker-b" });
          await workerB.processAvailable();
          const finalJ1 = await jobsA.getJob(j1.id);
          expect(finalJ1?.status).toBe("completed");
          expect(finalJ1?.attempts).toBe(2);

          // 2. Scheduler lock expiration across two instances
          const schedStoreA = new RedisSchedulerStore({ manager: mgrA });
          const schedStoreB = new RedisSchedulerStore({ manager: mgrB });
          const acquiredA = await schedStoreA.tryAcquireRunSlot("cron-x", "slot-1", "sched-a", 150);
          const acquiredBWhileLocked = await schedStoreB.tryAcquireRunSlot(
            "cron-x",
            "slot-1",
            "sched-b",
            150,
          );
          expect(acquiredA).toBe(true);
          expect(acquiredBWhileLocked).toBe(false);

          await new Promise((r) => setTimeout(r, 200));
          const acquiredBAfterExpiry = await schedStoreB.tryAcquireRunSlot(
            "cron-x",
            "slot-1",
            "sched-b",
            150,
          );
          expect(acquiredBAfterExpiry).toBe(true);

          // 3. Distributed worker interruption handoff: Worker A stops mid-job and releases back to queue for Worker B
          let aStarted!: () => void;
          const aStartedPromise = new Promise<void>((r) => {
            aStarted = r;
          });
          const handoffJobsA = createJobManager({ defaultQueue: "handoff", store: storeA });
          const handoffJobsB = createJobManager({ defaultQueue: "handoff", store: storeB });
          handoffJobsA.register(
            defineJob({
              name: "handoff-job",
              async handler(_p, ctx) {
                aStarted();
                await new Promise<void>((resolve) => {
                  ctx.signal.addEventListener(
                    "abort",
                    () => {
                      resolve();
                    },
                    { once: true },
                  );
                });
              },
            }),
          );
          handoffJobsB.register(
            defineJob({
              name: "handoff-job",
              handler() {
                return Promise.resolve({ handoff: "completed-by-B" });
              },
            }),
          );

          const handoffWorkerA = createWorker({
            jobManager: handoffJobsA,
            shutdownTimeoutMs: 100,
            workerId: "handoff-a",
          });
          handoffWorkerA.start();
          const handoffRecord = await handoffJobsA.enqueue("handoff-job", { seq: 1 });
          await aStartedPromise;
          await handoffWorkerA.stop();

          const handoffWorkerB = createWorker({
            jobManager: handoffJobsB,
            workerId: "handoff-b",
          });
          await handoffWorkerB.processAvailable();
          const handoffFinal = await handoffJobsB.getJob(handoffRecord.id);
          expect(handoffFinal?.status).toBe("completed");
          expect(handoffFinal?.result).toEqual({ handoff: "completed-by-B" });
        } finally {
          await Promise.all([mgrA.close(), mgrB.close()]);
        }
      });
    },
  );
});
