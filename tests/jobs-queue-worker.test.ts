import {
  computeRetryDelayMs,
  createJobManager,
  createQueue,
  createWorker,
  defineJob,
  MemoryQueueStore,
  NonRetryableError,
  resolveRetryPolicy,
} from "@rovixjs/jobs";
import { createFakeClock } from "@rovixjs/testing";
import { describe, expect, it } from "vitest";

describe("Phase 16 — Queue, Worker Runtime, Retry & Dead-Letter Queue", () => {
  it("orders jobs by priority descending with deterministic FIFO tie-breaking", async () => {
    const clock = createFakeClock(1_700_000_000_000);
    const store = new MemoryQueueStore({ clock: () => clock.now() });
    const jobs = createJobManager({ clock: () => clock.now(), store });
    const executionOrder: string[] = [];

    jobs.register(
      defineJob<{ label: string }>({
        name: "ordered",
        handler(payload) {
          executionOrder.push(payload.label);
          return Promise.resolve();
        },
      }),
    );

    await jobs.enqueue("ordered", { label: "low-1" }, { priority: 1 });
    await jobs.enqueue("ordered", { label: "high-1" }, { priority: 10 });
    await jobs.enqueue("ordered", { label: "low-2" }, { priority: 1 });
    await jobs.enqueue("ordered", { label: "high-2" }, { priority: 10 });

    const worker = createWorker({ clock: () => clock.now(), concurrency: 1, jobManager: jobs });
    await worker.processAvailable();
    await worker.processAvailable();
    await worker.processAvailable();
    await worker.processAvailable();

    expect(executionOrder).toEqual(["high-1", "high-2", "low-1", "low-2"]);
  });

  it("handles delayed jobs and idempotency keys accurately", async () => {
    const clock = createFakeClock(1_000_000);
    const store = new MemoryQueueStore({ clock: () => clock.now() });
    const jobs = createJobManager({ clock: () => clock.now(), store });
    let runs = 0;

    jobs.register(
      defineJob({
        name: "delayed",
        handler() {
          runs += 1;
          return Promise.resolve();
        },
      }),
    );

    const first = await jobs.enqueue(
      "delayed",
      { id: 1 },
      { delayMs: 5_000, idempotencyKey: "req-abc" },
    );
    const dup = await jobs.enqueue(
      "delayed",
      { id: 1 },
      { delayMs: 5_000, idempotencyKey: "req-abc" },
    );

    expect(dup.id).toBe(first.id);
    expect(first.status).toBe("delayed");

    const worker = createWorker({ clock: () => clock.now(), jobManager: jobs });
    expect(await worker.processAvailable()).toBe(0);

    clock.advanceBy(5_000);
    expect(await worker.processAvailable()).toBe(1);
    expect(runs).toBe(1);
  });

  it("enforces bounded worker concurrency and isolates job failures", async () => {
    const store = new MemoryQueueStore();
    const jobs = createJobManager({ store });
    let activeNow = 0;
    let maxConcurrent = 0;

    jobs.register(
      defineJob<{ shouldFail?: boolean }>({
        name: "work",
        retry: { attempts: 1 },
        async handler(payload) {
          activeNow += 1;
          maxConcurrent = Math.max(maxConcurrent, activeNow);
          await new Promise((resolve) => setTimeout(resolve, 20));
          activeNow -= 1;
          if (payload.shouldFail) {
            throw new Error("boom");
          }
          return "done";
        },
      }),
    );

    for (let i = 0; i < 6; i += 1) {
      await jobs.enqueue("work", { shouldFail: i === 2 });
    }

    const worker = createWorker({
      concurrency: 2,
      jobManager: jobs,
      minPollIntervalMs: 5,
    });
    worker.start();

    await new Promise((resolve) => setTimeout(resolve, 180));
    await worker.stop();

    expect(maxConcurrent).toBeLessThanOrEqual(2);
    expect(maxConcurrent).toBe(2);

    const stats = await jobs.getStats();
    expect(stats.completed).toBe(5);
    expect(stats.deadLetter).toBe(1);
  });

  it("supports exponential backoff, jitter, NonRetryableError, and DLQ retry/purge", async () => {
    const policy = resolveRetryPolicy({
      attempts: 4,
      backoff: "exponential",
      initialDelay: 100,
      jitter: "equal",
      maxDelay: 500,
    });
    expect(computeRetryDelayMs(policy, 1, () => 0)).toBe(50);
    expect(computeRetryDelayMs(policy, 1, () => 1)).toBe(100);
    expect(computeRetryDelayMs(policy, 3, () => 1)).toBe(400);
    expect(computeRetryDelayMs(policy, 4, () => 1)).toBe(500);

    const clock = createFakeClock(10_000);
    const store = new MemoryQueueStore({ clock: () => clock.now() });
    const queue = createQueue({
      clock: () => clock.now(),
      name: "emails",
      retry: { attempts: 3, backoff: "fixed", initialDelay: 50, jitter: false },
      store,
    });
    const jobs = createJobManager({ clock: () => clock.now(), queue, store });

    let transientAttempts = 0;
    let shouldSucceedOnManualRetry = false;

    jobs.register(
      defineJob({
        name: "flaky",
        handler() {
          transientAttempts += 1;
          if (transientAttempts < 3) {
            return Promise.reject(new Error("temporary network outage"));
          }
          return Promise.resolve({ recoveredOn: transientAttempts });
        },
      }),
    );

    jobs.register(
      defineJob({
        name: "fatal",
        handler() {
          if (!shouldSucceedOnManualRetry) {
            return Promise.reject(new NonRetryableError("invalid recipient address"));
          }
          return Promise.resolve({ fixed: true });
        },
      }),
    );

    const flakyJob = await jobs.enqueue("flaky", {});
    const fatalJob = await jobs.enqueue("fatal", {});

    const worker = createWorker({ clock: () => clock.now(), jobManager: jobs, queue });
    await worker.processAvailable();

    // fatalJob bypassed remaining attempts straight to DLQ
    expect((await jobs.getJob(fatalJob.id))?.status).toBe("dead_letter");
    expect((await jobs.getJob(flakyJob.id))?.status).toBe("delayed");

    clock.advanceBy(50);
    await worker.processAvailable();
    expect((await jobs.getJob(flakyJob.id))?.status).toBe("delayed");

    clock.advanceBy(50);
    await worker.processAvailable();
    expect((await jobs.getJob(flakyJob.id))?.status).toBe("completed");

    // Inspect and manually retry DLQ job
    const dlq = await jobs.listDeadLetter();
    expect(dlq.map((d) => d.id)).toEqual([fatalJob.id]);

    shouldSucceedOnManualRetry = true;
    await jobs.retryDeadLetter(fatalJob.id);
    await worker.processAvailable();
    expect((await jobs.getJob(fatalJob.id))?.status).toBe("completed");
  });

  it("recovers abandoned jobs when a worker lease expires", async () => {
    const clock = createFakeClock(50_000);
    const store = new MemoryQueueStore({ clock: () => clock.now() });
    const jobs = createJobManager({ clock: () => clock.now(), store });

    jobs.register(
      defineJob({
        name: "recoverable",
        handler() {
          return Promise.resolve({ ok: true });
        },
      }),
    );

    const job = await jobs.enqueue("recoverable", {});
    const reserved = await store.reserve("default", "crashed-worker", 1_000, clock.now());
    expect(reserved?.id).toBe(job.id);
    expect(reserved?.status).toBe("active");

    // Advance past lease expiration
    clock.advanceBy(1_500);
    const recovered = await store.recoverAbandonedJobs("default", clock.now());
    expect(recovered).toHaveLength(1);
    expect(recovered[0]?.status).toBe("waiting");

    const worker = createWorker({ clock: () => clock.now(), jobManager: jobs });
    await worker.processAvailable();
    expect((await jobs.getJob(job.id))?.status).toBe("completed");
  });

  it("bounds completed history to prevent unbounded memory growth", async () => {
    const store = new MemoryQueueStore({ maxCompletedHistory: 5 });
    const jobs = createJobManager({ store });

    jobs.register(
      defineJob({
        name: "fast",
        handler() {
          return Promise.resolve(1);
        },
      }),
    );

    for (let i = 0; i < 12; i += 1) {
      await jobs.enqueue("fast", { i });
    }

    const worker = createWorker({ concurrency: 4, jobManager: jobs });
    while ((await worker.processAvailable()) > 0) {
      // drain
    }

    const stats = await jobs.getStats();
    expect(stats.completed).toBeLessThanOrEqual(5);
  });

  it("gracefully shuts down active jobs and releases unfinished jobs on shutdown timeout", async () => {
    const store = new MemoryQueueStore();
    const jobs = createJobManager({ store });
    let releasedEarly = false;

    jobs.register(
      defineJob({
        name: "long-task",
        async handler(_payload, context) {
          await new Promise<void>((resolve) => {
            const t = setTimeout(resolve, 2_000);
            context.signal.addEventListener("abort", () => {
              releasedEarly = true;
              clearTimeout(t);
              resolve();
            });
          });
          if (context.signal.aborted) {
            throw context.signal.reason;
          }
        },
      }),
    );

    const job = await jobs.enqueue("long-task", {});
    const worker = createWorker({
      jobManager: jobs,
      minPollIntervalMs: 5,
      shutdownTimeoutMs: 120,
    });
    worker.start();

    await new Promise((resolve) => setTimeout(resolve, 40));
    await worker.stop();

    expect(releasedEarly).toBe(true);
    const latest = await jobs.getJob(job.id);
    // Released back to waiting with attempts preserved for next worker
    expect(latest?.status).toBe("waiting");
    expect(latest?.attempts).toBe(0);
  });

  it("renews worker leases on long-running jobs, purges DLQ, and exposes health checks", async () => {
    const store = new MemoryQueueStore();
    const jobs = createJobManager({ store });
    let leaseSeen = 0;

    jobs.register(
      defineJob({
        name: "renewed-job",
        async handler(_payload, ctx) {
          await new Promise((resolve) => setTimeout(resolve, 140));
          const current = await store.getJob(ctx.queueName, ctx.jobId);
          leaseSeen = current?.leaseExpiresAtMs ?? 0;
          return { done: true };
        },
      }),
    );

    jobs.register(
      defineJob({
        name: "dlq-job",
        retry: { attempts: 1 },
        handler() {
          return Promise.reject(new Error("bad"));
        },
      }),
    );

    const renewedJob = await jobs.enqueue("renewed-job", {});
    const firstSnap = renewedJob.createdAtMs;
    const dlqJob = await jobs.enqueue("dlq-job", {});

    const worker = createWorker({
      concurrency: 2,
      heartbeatIntervalMs: 30,
      jobManager: jobs,
      leaseDurationMs: 500,
      minPollIntervalMs: 5,
    });
    worker.start();

    await new Promise((resolve) => setTimeout(resolve, 220));
    const health = await worker.asHealthCheck().check();
    expect(health.status).toBe("healthy");

    await worker.stop();

    expect(leaseSeen).toBeGreaterThan(firstSnap + 400);
    expect((await jobs.getJob(renewedJob.id))?.status).toBe("completed");
    expect((await jobs.getJob(dlqJob.id))?.status).toBe("dead_letter");
    expect(await jobs.purgeDeadLetter(dlqJob.id)).toBe(1);
    expect(await jobs.listDeadLetter()).toHaveLength(0);
  });
});
