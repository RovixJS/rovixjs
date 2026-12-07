// @ts-check
import {
  MemoryQueueStore,
  MemorySchedulerStore,
  computeRetryDelayMs,
  createJobManager,
  createQueue,
  createScheduler,
  createWorker,
  defineJob,
  resolveRetryPolicy,
} from "../../packages/jobs/dist/index.js";
import {
  RedisQueueStore,
  createInMemoryRedisServer,
  createRedisClient,
} from "../../packages/storage-redis/dist/index.js";
import { createEventStream, formatSseFrame } from "../../packages/stream/dist/index.js";
import { runMicroBenchmark } from "../infrastructure/micro-benchmarker.mjs";

/**
 * Runs Phase 16 Background Jobs, Queues, Scheduler & SSE Streaming Micro-Benchmarks.
 * @param {{ durationMs?: number, warmupIterations?: number }} [config]
 */
export async function runPhase16JobsStreamSuite(config = {}) {
  const { durationMs = 1000, warmupIterations = 200 } = config;
  const results = [];

  // 1. In-memory job enqueue + reserve + acknowledge
  const memStore = new MemoryQueueStore({ maxCompletedHistory: 100 });
  const memJobs = createJobManager({ store: memStore });
  memJobs.register(
    defineJob({
      name: "bench-noop",
      async handler(_payload, ctx) {
        return ctx.jobId;
      },
    }),
  );
  const memWorker = createWorker({ concurrency: 1, jobManager: memJobs });

  results.push(
    await runMicroBenchmark({
      durationMs,
      fn: async () => {
        await memJobs.enqueue("bench-noop", { n: 1 });
        await memWorker.processAvailable();
      },
      name: "Phase 16: In-Memory Job Enqueue + Worker Dispatch",
      warmupIterations,
    }),
  );

  // 2. Progress update overhead (throttled vs direct)
  const progJob = await memJobs.enqueue("bench-noop", { n: 2 });
  const reservedProg = await memStore.reserve("default", "bench-w", 30_000, Date.now());
  results.push(
    await runMicroBenchmark({
      durationMs,
      fn: async () => {
        await memStore.updateProgress("default", progJob.id, "bench-w", {
          current: 50,
          percentage: 50,
          total: 100,
          updatedAtMs: Date.now(),
        });
      },
      name: "Phase 16: Job Progress Store Update",
      warmupIterations,
    }),
  );
  if (reservedProg) {
    await memStore.acknowledge("default", reservedProg.id, "bench-w", "ok", Date.now());
  }

  // 3. Redis queue enqueue + reserve + ack (Simulated InMemoryRedisServer protocol)
  const redisServer = createInMemoryRedisServer();
  const redisMgr = createRedisClient({
    client: redisServer.createClient(),
    keyPrefix: "bench16:",
    manageClient: false,
  });
  const redisStore = new RedisQueueStore({ manager: redisMgr, maxCompletedHistory: 100 });
  const redisJobs = createJobManager({ store: redisStore });
  redisJobs.register(
    defineJob({
      name: "bench-redis-noop",
      async handler() {
        return true;
      },
    }),
  );
  const redisWorker = createWorker({ concurrency: 1, jobManager: redisJobs });

  results.push(
    await runMicroBenchmark({
      durationMs,
      fn: async () => {
        await redisJobs.enqueue("bench-redis-noop", { ok: true });
        await redisWorker.processAvailable();
      },
      name: "Phase 16: Redis Job Roundtrip (Simulated Protocol)",
      warmupIterations,
    }),
  );

  // 4. Retry backoff computation
  const retryPolicy = resolveRetryPolicy({
    attempts: 5,
    backoff: "exponential",
    initialDelayMs: 1000,
    jitter: "equal",
    maxDelayMs: 60_000,
  });
  results.push(
    await runMicroBenchmark({
      durationMs,
      fn: () => {
        computeRetryDelayMs(retryPolicy, 3);
      },
      name: "Phase 16: Retry Exponential Backoff + Jitter",
      warmupIterations,
    }),
  );

  // 5. Scheduler tick overhead (idle evaluation)
  const schedStore = new MemorySchedulerStore();
  const schedQueue = createQueue({ name: "bench-sched", store: memStore });
  const scheduler = createScheduler({ queue: schedQueue, store: schedStore });
  await scheduler.schedule({
    cron: "0 0 1 1 *",
    job: "bench-noop",
    name: "yearly-bench",
    timezone: "UTC",
  });
  results.push(
    await runMicroBenchmark({
      durationMs,
      fn: async () => {
        await scheduler.tick(Date.UTC(2026, 5, 1, 12, 0, 0));
      },
      name: "Phase 16: Scheduler Tick Evaluation",
      warmupIterations,
    }),
  );

  // 6. SSE serialization + EventStream publish
  const sampleEvent = {
    channel: "job:1",
    data: { current: 50, jobId: "job_1", percentage: 50, total: 100 },
    event: "job.progress",
    id: "evt_1",
    timestampMs: 1_700_000_000_000,
  };
  results.push(
    await runMicroBenchmark({
      durationMs,
      fn: () => {
        formatSseFrame(sampleEvent);
      },
      name: "Phase 16: SSE Frame Serialization",
      warmupIterations,
    }),
  );

  const eventStream = createEventStream({ heartbeatIntervalMs: 0, maxBufferSize: 128 });
  const subIter = eventStream.subscribe()[Symbol.asyncIterator]();
  results.push(
    await runMicroBenchmark({
      durationMs,
      fn: async () => {
        eventStream.publish("job.progress", { current: 1, total: 10 });
        await subIter.next();
      },
      name: "Phase 16: SSE EventStream Publish + Consume",
      warmupIterations,
    }),
  );

  await subIter.return?.();
  await eventStream.close();
  await scheduler.stop();
  await redisMgr.close();
  await memStore.dispose();

  return results;
}
