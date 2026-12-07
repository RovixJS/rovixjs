# `@rovixjs/jobs`

Zero-dependency background jobs, queue contracts, bounded in-memory stores, worker runtime, exponential backoff retries, dead-letter queues, and distributed-safe cron/interval scheduling for **RovixJS**.

---

## Quick Start

**File:** `src/jobs-quickstart.ts`

```ts
import { MemoryQueueStore, createJobManager, createWorker, defineJob } from "@rovixjs/jobs";

const store = new MemoryQueueStore();
const jobs = createJobManager({ store });

const sendEmail = defineJob<{ to: string }, { sent: boolean }>({
  name: "send-email",
  async handler(payload, context) {
    await context.updateProgress({ current: 1, total: 1 });
    console.log("Sending email to:", payload.to);
    return { sent: true };
  },
});

jobs.register(sendEmail);

const job = await jobs.enqueue("send-email", { to: "user@example.com" });
const worker = createWorker({ jobManager: jobs });
await worker.processAvailable();

const finished = await jobs.getJob(job.id);
console.log("Status:", finished?.status, finished?.result);

await worker.stop();
await store.dispose();
```

---

## Exported API Summary

- **Job Definitions**: `defineJob`, `defineJobClass`, `isJobClass`, `validateJobPayload`, `isStandardSchema`.
- **Queue & Job Management**: `QueueManager`, `createQueue`, `JobManager`, `createJobManager`, `MemoryQueueStore`, `MemorySchedulerStore`.
- **Worker Runtime**: `Worker`, `createWorker`, `WorkerHealthStatus`, `WorkerStatusState`.
- **Retry & Dead-Letter**: `resolveRetryPolicy`, `computeRetryDelayMs`, `isErrorRetryable`, `RetryableError`, `NonRetryableError`, `JobTimeoutError`, `JobCancelledError`.
- **Scheduler & Cron**: `Scheduler`, `createScheduler`, `parseCronExpression`, `getNextCronRunMs`, `validateTimeZone`.
- **DI & Core Feature**: `createJobsFeature`, `JOB_MANAGER_TOKEN`, `QUEUE_MANAGER_TOKEN`, `QUEUE_STORE_TOKEN`, `WORKER_TOKEN`, `SCHEDULER_TOKEN`, `SCHEDULER_STORE_TOKEN`, `JOB_EVENT_PUBLISHER_TOKEN`.
- **Security & Redaction**: `redactJobData`, `redactJobError`, `sanitizeJobValue`, `validateIdentifier`.

---

## Full Guides

- [Background Jobs Overview & APIs](../../docs/guides/background-jobs.md)
- [Queues, Workers, Retries & Dead-Letter Queues](../../docs/guides/queues-and-workers.md)
- [Scheduled Tasks & Cron](../../docs/guides/scheduled-tasks.md)
- [Real-Time Streaming & Job Progress](../../docs/guides/realtime-streaming.md)
