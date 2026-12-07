# `@rovixjs/stream`

Zero-dependency real-time Server-Sent Events (SSE) streaming, backpressure-aware subscriber buffers, keep-alive heartbeats, `Last-Event-ID` replay, authorization handlers, and `@rovixjs/jobs` progress bridging for **RovixJS**.

---

## Quick Start

**File:** `src/stream-quickstart.ts`

```ts
import { createApp } from "@rovixjs/node";
import { createEventStream, sse } from "@rovixjs/stream";
import { withTestServer } from "@rovixjs/testing";

const stream = createEventStream({ heartbeatIntervalMs: 0 });
const app = createApp({ observability: false, rateLimit: false });

app.get("/events", (ctx) => sse(stream, { signal: ctx.signal }));

await withTestServer(app, async ({ baseUrl }) => {
  const controller = new AbortController();
  const response = await fetch(`${baseUrl}/events`, { signal: controller.signal });
  await new Promise((resolve) => setTimeout(resolve, 20));

  stream.publish("job.completed", { jobId: "job_123" });

  const reader = response.body?.getReader();
  const chunk = await reader?.read();
  console.log("SSE Frame:\n" + new TextDecoder().decode(chunk?.value));

  controller.abort();
  await reader?.cancel().catch(() => {});
});

await stream.close();
```

---

## Exported API Summary

- **Event Stream**: `EventStream`, `createEventStream`, `formatSseFrame`, `formatSseComment`.
- **HTTP & Route Handlers**: `sse`, `createSseHandler`, `createJobStreamHandler`.
- **Job Progress Bridge**: `JobEventStreamBridge`, `createJobEventBridge`.
- **Replay & Redaction**: `MemoryEventReplayStore`, `sanitizeStreamData`, `safeStreamJsonStringify`, `sanitizeStreamField`.
- **DI & Core Feature**: `createStreamFeature`, `EVENT_STREAM_TOKEN`, `JOB_EVENT_BRIDGE_TOKEN`.

---

## Full Guides

- [Real-Time Streaming & SSE Guide](../../docs/guides/realtime-streaming.md)
- [Background Jobs Guide](../../docs/guides/background-jobs.md)
