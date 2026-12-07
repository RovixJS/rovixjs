# Real-Time Streaming, SSE & Job Progress

## 1. SSE Fundamentals & Transport Integration

`@rovixjs/stream` provides lightweight Server-Sent Events (SSE) over RovixJS's transport-neutral `HttpResponse.stream` contract and `packages/node`'s backpressure-aware socket writer:

- **Automatic Disconnect Cleanup**: When an HTTP client disconnects or the server shuts down, `packages/node` aborts the request `AbortSignal`, calls `iterator.return()`, removes the subscriber slot, and clears all heartbeat timers.
- **Backpressure Protection**: Slow consumers are bounded per subscriber (`maxBufferSize`) with configurable `"drop-oldest"`, `"drop-newest"`, or `"close-slow"` policies, plus global (`maxConnections`) and per-client (`maxConnectionsPerKey`) limits.
- **Authorization First**: Always authorize stream subscriptions before returning `sse(...)`; job status remains independently readable via `jobs.getJob(id)` when SSE is unused.

## 2. Job Progress Streaming & Observability Example

**File:** `src/streaming-jobs-example.ts`

```ts
import { ForbiddenError } from "@rovixjs/http";
import { MemoryQueueStore, createJobManager, createWorker, defineJob } from "@rovixjs/jobs";
import { createApp } from "@rovixjs/node";
import {
  MetricsRegistry,
  createJobTelemetryHooks,
  createPrometheusMetricsHandler,
  createStreamTelemetryHooks,
  createWorkloadMetrics,
} from "@rovixjs/observability";
import {
  MemoryEventReplayStore,
  createEventStream,
  createJobEventBridge,
  createJobStreamHandler,
} from "@rovixjs/stream";
import { withTestServer } from "@rovixjs/testing";

const metricsRegistry = new MetricsRegistry();
const workloadMetrics = createWorkloadMetrics(metricsRegistry);

const stream = createEventStream({
  heartbeatIntervalMs: 15_000,
  maxBufferSize: 128,
  maxConnections: 500,
  replayStore: new MemoryEventReplayStore({ maxEvents: 200 }),
  telemetry: createStreamTelemetryHooks(workloadMetrics, "jobs"),
});

const bridge = createJobEventBridge(stream);
const store = new MemoryQueueStore();
const jobs = createJobManager({
  eventPublisher: bridge,
  store,
  telemetry: createJobTelemetryHooks(workloadMetrics),
});

jobs.register(
  defineJob<{ steps: number }, { ok: boolean }>({
    name: "export-csv",
    progressThrottleMs: 0,
    async handler(payload, context) {
      for (let i = 1; i <= payload.steps; i += 1) {
        await context.updateProgress({ current: i, total: payload.steps });
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      return { ok: true };
    },
  }),
);

const app = createApp({ observability: false, rateLimit: false });

app.post("/exports", async (ctx) => {
  const userId = ctx.getHeader("x-user-id") ?? "user_1";
  const job = await jobs.enqueue("export-csv", { steps: 2 }, { ownerId: userId });
  return ctx.json({ jobId: job.id }, 202);
});

app.get(
  "/exports/:id/events",
  createJobStreamHandler({
    authorize(ctx, job) {
      const caller = ctx.getHeader("x-user-id");
      if (job.ownerId !== undefined && job.ownerId !== caller) {
        throw new ForbiddenError("Cannot stream another user's job.");
      }
      return true;
    },
    getJob: (id) => jobs.getJob(id),
    stream,
  }),
);

app.get("/metrics", createPrometheusMetricsHandler(metricsRegistry));

const worker = createWorker({ concurrency: 2, jobManager: jobs, minPollIntervalMs: 5 });
worker.start();

await withTestServer(app, async ({ baseUrl, client }) => {
  const created = await client.post("/exports", { headers: { "x-user-id": "user_1" } });
  const { jobId } = created.json<{ jobId: string }>();

  const res = await fetch(`${baseUrl}/exports/${jobId}/events`, {
    headers: { "x-user-id": "user_1" },
  });
  const text = await res.text();
  console.log("Received job.completed:", text.includes("event: job.completed"));

  const metrics = await client.get("/metrics");
  console.log(
    "Jobs completed metric present:",
    metrics.text().includes("rovix_jobs_completed_count"),
  );
});

await worker.stop();
await stream.close();
```
