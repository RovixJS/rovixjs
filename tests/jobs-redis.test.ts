import {
  createJobManager,
  createQueue,
  createScheduler,
  createWorker,
  defineJob,
} from "@rovixjs/jobs";
import {
  createInMemoryRedisServer,
  createRedisClient,
  RedisQueueStore,
  RedisSchedulerStore,
} from "@rovixjs/storage-redis";
import { createFakeClock } from "@rovixjs/testing";
import { describe, expect, it } from "vitest";

const liveRedisUrl = process.env["ROVIX_REDIS_TEST_URL"];
const requireInfraTests =
  process.env["ROVIX_REQUIRE_INFRA_TESTS"] === "1" ||
  process.env["ROVIX_REQUIRE_INFRA_TESTS"] === "true";

describe("Phase 16 — @rovixjs/storage-redis Queue & Scheduler Stores", () => {
  it("prevents duplicate reservation across competing Redis workers and handles priority/delayed jobs", async () => {
    const clock = createFakeClock(1_000_000);
    const redisServer = createInMemoryRedisServer({ clock: () => clock.now() });
    const mgrA = createRedisClient({
      client: redisServer.createClient(),
      keyPrefix: "test:",
      manageClient: false,
    });
    const mgrB = createRedisClient({
      client: redisServer.createClient(),
      keyPrefix: "test:",
      manageClient: false,
    });

    const storeA = new RedisQueueStore({ clock: () => clock.now(), manager: mgrA });
    const storeB = new RedisQueueStore({ clock: () => clock.now(), manager: mgrB });

    const jobsA = createJobManager({ clock: () => clock.now(), store: storeA });
    const seenIds: string[] = [];

    const jobDef = defineJob<{ seq: number }>({
      name: "item",
      handler(payload, ctx) {
        seenIds.push(`${ctx.jobId}:${String(payload.seq)}`);
        return Promise.resolve({ ok: true });
      },
    });
    jobsA.register(jobDef);

    await jobsA.enqueue("item", { seq: 1 }, { priority: 1 });
    await jobsA.enqueue("item", { seq: 2 }, { priority: 10 });
    const delayed = await jobsA.enqueue("item", { seq: 3 }, { delayMs: 5_000 });
    expect(delayed.status).toBe("delayed");

    const [r1, r2, r3] = await Promise.all([
      storeA.reserve("default", "worker-a", 10_000, clock.now()),
      storeB.reserve("default", "worker-b", 10_000, clock.now()),
      storeA.reserve("default", "worker-a", 10_000, clock.now()),
    ]);

    if (r1 === undefined || r2 === undefined) {
      throw new Error("Expected r1 and r2 to be defined");
    }
    expect(r3).toBeUndefined();
    expect(r1.id).not.toBe(r2.id);
    // Highest priority reserved first
    expect((r1.payload as { seq: number }).seq).toBe(2);
    expect((r2.payload as { seq: number }).seq).toBe(1);

    await storeA.acknowledge("default", r1.id, "worker-a", { ok: true }, clock.now());
    await storeB.acknowledge("default", r2.id, "worker-b", { ok: true }, clock.now());

    // Advance clock to promote delayed job
    clock.advanceBy(5_000);
    const rDelayed = await storeB.reserve("default", "worker-b", 10_000, clock.now());
    if (rDelayed === undefined) {
      throw new Error("Expected delayed job to be reserved");
    }
    expect(rDelayed.id).toBe(delayed.id);
    await storeB.acknowledge("default", rDelayed.id, "worker-b", { ok: true }, clock.now());

    const stats = await storeA.getStats("default", clock.now());
    expect(stats.completed).toBe(3);
    expect(stats.active).toBe(0);
    expect(stats.waiting).toBe(0);

    await mgrA.close();
    await mgrB.close();
  });

  it("recovers abandoned Redis jobs after lease expiration and rejects stale worker ack", async () => {
    const clock = createFakeClock(20_000);
    const redisServer = createInMemoryRedisServer({ clock: () => clock.now() });
    const mgr = createRedisClient({
      client: redisServer.createClient(),
      keyPrefix: "lease:",
      manageClient: false,
    });
    const store = new RedisQueueStore({ clock: () => clock.now(), manager: mgr });
    const jobs = createJobManager({ clock: () => clock.now(), store });

    jobs.register(
      defineJob({
        name: "work",
        handler() {
          return Promise.resolve("done");
        },
      }),
    );
    const queued = await jobs.enqueue("work", { step: 1 });

    const claimedA = await store.reserve("default", "worker-a", 1_000, clock.now());
    expect(claimedA?.leaseOwner).toBe("worker-a");

    // Extend lease once
    expect(await store.renewLease("default", queued.id, "worker-a", 1_000, clock.now() + 500)).toBe(
      true,
    );

    // Advance past extended lease expiration (20_000 + 500 + 1_000 = 21_500)
    clock.setTime(22_000);
    const recovered = await store.recoverAbandonedJobs("default", clock.now());
    expect(recovered).toHaveLength(1);
    expect(recovered[0]?.status).toBe("waiting");

    const claimedB = await store.reserve("default", "worker-b", 5_000, clock.now());
    expect(claimedB?.leaseOwner).toBe("worker-b");
    expect(claimedB?.attempts).toBe(2);

    // Stale worker A ack MUST be rejected
    const staleAck = await store.acknowledge(
      "default",
      queued.id,
      "worker-a",
      "stale",
      clock.now(),
    );
    expect(staleAck).toBeUndefined();

    // Valid worker B ack succeeds
    const validAck = await store.acknowledge("default", queued.id, "worker-b", "ok", clock.now());
    expect(validAck?.status).toBe("completed");
    expect(validAck?.result).toBe("ok");

    await mgr.close();
  });

  it("coordinates distributed cron slots across RedisSchedulerStore instances and fails closed on Redis outage", async () => {
    const clock = createFakeClock(Date.UTC(2026, 7, 1, 10, 0, 0));
    const redisServer = createInMemoryRedisServer({ clock: () => clock.now() });
    const clientA = redisServer.createClient();
    const clientB = redisServer.createClient();
    const mgrA = createRedisClient({ client: clientA, keyPrefix: "sched:", manageClient: false });
    const mgrB = createRedisClient({ client: clientB, keyPrefix: "sched:", manageClient: false });

    const qStoreA = new RedisQueueStore({ clock: () => clock.now(), manager: mgrA });
    const qStoreB = new RedisQueueStore({ clock: () => clock.now(), manager: mgrB });
    const sStoreA = new RedisSchedulerStore({ clock: () => clock.now(), manager: mgrA });
    const sStoreB = new RedisSchedulerStore({ clock: () => clock.now(), manager: mgrB });

    const queueA = createQueue({ clock: () => clock.now(), name: "cron", store: qStoreA });
    const queueB = createQueue({ clock: () => clock.now(), name: "cron", store: qStoreB });

    const schedA = createScheduler({
      clock: () => clock.now(),
      queue: queueA,
      schedulerId: "sched-a",
      store: sStoreA,
    });
    const schedB = createScheduler({
      clock: () => clock.now(),
      queue: queueB,
      schedulerId: "sched-b",
      store: sStoreB,
    });

    await schedA.schedule({ cron: "5 10 * * *", job: "tick", name: "five-past-ten" });
    await schedB.schedule({ cron: "5 10 * * *", job: "tick", name: "five-past-ten" });

    clock.setTime(Date.UTC(2026, 7, 1, 10, 5, 0));
    const [aRuns, bRuns] = await Promise.all([schedA.tick(), schedB.tick()]);
    expect(aRuns + bRuns).toBe(1);

    // Verify Redis outage does NOT fail open
    clientB.simulateDisconnect("ECONNREFUSED");
    await expect(
      qStoreB.enqueue({
        createdAtMs: clock.now(),
        id: "job_outage",
        maxAttempts: 1,
        metadata: {},
        name: "tick",
        payload: {},
        priority: 0,
        queue: "cron",
        scheduledForMs: clock.now(),
      }),
    ).rejects.toThrow();

    const health = await qStoreB.ping();
    expect(health.status).toBe("unavailable");

    await mgrA.close();
    await mgrB.close();
  });

  it.skipIf(!requireInfraTests && !liveRedisUrl)(
    "executes atomic Redis Lua queue operations against real Redis when ROVIX_REDIS_TEST_URL is set",
    async () => {
      if (liveRedisUrl === undefined || liveRedisUrl.trim().length === 0) {
        throw new Error(
          "ROVIX_REQUIRE_INFRA_TESTS=1 requires ROVIX_REDIS_TEST_URL to be configured.",
        );
      }
      const mgr = createRedisClient({
        keyPrefix: `rovix-p16-live-${String(Date.now())}:`,
        lazyConnect: false,
        url: liveRedisUrl,
      });
      try {
        await mgr.connect();

        const store = new RedisQueueStore({ manager: mgr });
        const jobs = createJobManager({ store });
        jobs.register(
          defineJob({
            name: "live-echo",
            handler(p: { msg: string }) {
              return Promise.resolve(p);
            },
          }),
        );
        jobs.register(
          defineJob({
            name: "live-flaky",
            retry: { attempts: 2, backoff: "fixed", initialDelayMs: 10, jitter: false },
            handler(p: { shouldFailForever?: boolean }, ctx) {
              if (p.shouldFailForever === true || ctx.attempt === 1) {
                return Promise.reject(new Error(`Attempt ${String(ctx.attempt)} failed`));
              }
              return Promise.resolve({ recoveredOnAttempt: ctx.attempt });
            },
          }),
        );

        const queued = await jobs.enqueue("live-echo", { msg: "hello-live-redis" });
        const flaky = await jobs.enqueue("live-flaky", {});
        const dlqJob = await jobs.enqueue(
          "live-flaky",
          { shouldFailForever: true },
          { maxAttempts: 1 },
        );

        const worker = createWorker({ jobManager: jobs });
        await worker.processAvailable();

        const completed = await jobs.getJob(queued.id);
        expect(completed?.status).toBe("completed");
        expect(completed?.result).toEqual({ msg: "hello-live-redis" });

        const dlqRecord = await jobs.getJob(dlqJob.id);
        expect(dlqRecord?.status).toBe("dead_letter");
        expect((await jobs.listDeadLetter()).some((j) => j.id === dlqJob.id)).toBe(true);
        expect(await store.purgeDeadLetter("default", dlqJob.id)).toBe(1);

        await new Promise((r) => setTimeout(r, 30));
        await worker.processAvailable();
        const retried = await jobs.getJob(flaky.id);
        expect(retried?.status).toBe("completed");
        expect(retried?.result).toEqual({ recoveredOnAttempt: 2 });
      } finally {
        await mgr.close();
      }
    },
  );
});
