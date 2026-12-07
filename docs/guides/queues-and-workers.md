# Queues, Workers, Retries & Dead-Letter Queues

## 1. Queue Stores & Delivery Semantics

RovixJS separates queue orchestration (`QueueManager`, `JobManager`, `Worker`) from storage (`QueueStore`):

- **`MemoryQueueStore`** (`@rovixjs/jobs`): Non-durable, bounded in-memory store for development, unit tests, and local verification. Never use for durable production persistence.
- **`RedisQueueStore`** (`@rovixjs/storage-redis`): Atomic Lua-script-backed distributed queue supporting priority ordering, delayed job promotion, lease/visibility timeouts, abandoned job recovery, idempotency keys, and bounded dead-letter storage.

> [!NOTE]
> **At-Least-Once Delivery Semantics**: Distributed Redis queues provide **at-least-once** delivery. If a worker crashes mid-job and its lease expires (`leaseDurationMs`), `recoverAbandonedJobs` returns the job to `waiting` for another worker. Write idempotent job handlers and use `idempotencyKey` on enqueue when deduplicating producer retries.

## 2. Worker Concurrency, Retries & Dead-Letter Queue

**File:** `src/queues-workers-dlq.ts`

```ts
import {
  NonRetryableError,
  createJobManager,
  createQueue,
  createWorker,
  defineJob,
} from "@rovixjs/jobs";
import {
  RedisQueueStore,
  createInMemoryRedisServer,
  createRedisClient,
} from "@rovixjs/storage-redis";

const testRedis = createInMemoryRedisServer();
const redis = createRedisClient({
  client: testRedis.createClient(),
  keyPrefix: "billing:",
  manageClient: false,
});

const store = new RedisQueueStore({ manager: redis });
const queue = createQueue({
  name: "invoices",
  retry: {
    attempts: 3,
    backoff: "exponential",
    initialDelayMs: 10,
    jitter: "equal",
    maxDelayMs: 500,
  },
  store,
});

const jobs = createJobManager({ queue, store });

let attempts = 0;
jobs.register(
  defineJob<{ invoiceId: string }>({
    name: "charge-invoice",
    async handler(payload) {
      attempts += 1;
      if (attempts === 1) {
        throw new Error("Transient payment gateway timeout");
      }
      return { charged: payload.invoiceId, attempt: attempts };
    },
  }),
);

jobs.register(
  defineJob<{ cardToken: string }>({
    name: "invalid-card",
    async handler() {
      throw new NonRetryableError("Card permanently declined");
    },
  }),
);

const okJob = await jobs.enqueue("charge-invoice", { invoiceId: "inv_100" }, { priority: 10 });
const badJob = await jobs.enqueue("invalid-card", { cardToken: "tok_bad" });

const worker = createWorker({
  concurrency: 2,
  jobManager: jobs,
  leaseDurationMs: 10_000,
  minPollIntervalMs: 10,
  queue,
  shutdownTimeoutMs: 2_000,
});

worker.start();
await new Promise((resolve) => setTimeout(resolve, 120));
await worker.stop();

console.log("Retried job:", (await jobs.getJob(okJob.id))?.status);
console.log(
  "DLQ items:",
  (await jobs.listDeadLetter()).map((j) => ({ id: j.id, status: j.status })),
);

// Clean up DLQ or manually retry after fixing root cause
await jobs.purgeDeadLetter(badJob.id);
await redis.close();
```

## 3. Graceful Shutdown & Failure Handling

- Calling `worker.stop()` immediately stops polling for new jobs, waits for active jobs up to `shutdownTimeoutMs`, aborts remaining active `AbortSignal`s if the deadline expires, and releases unfinished jobs back to `waiting` without burning an attempt.
- When Redis becomes unavailable, `RedisQueueStore` fails loudly (does not fail open on durable state) and `ping()` returns `"unavailable"` so `/health/ready` reflects degraded/unavailable worker readiness.

## 4. CLI Scaffolding

Generate typed job, worker, and queue modules in functional or class style:

```bash
pnpm exec rovix generate queue billing
pnpm exec rovix generate worker billing --style class
pnpm exec rovix generate job send-receipt
```
