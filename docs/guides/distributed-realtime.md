# Distributed Real-Time Architecture & Semantics

## 1. Choosing the Right Real-Time Primitive

RovixJS separates durable work execution, unidirectional streaming, and bidirectional messaging into focused packages so you do not pay durability or broker overhead when you do not need it:

| Primitive             | Package                                        | Delivery Semantics                                               | State / Replay                       | Best For                                     |
| :-------------------- | :--------------------------------------------- | :--------------------------------------------------------------- | :----------------------------------- | :------------------------------------------- |
| Background Jobs       | `@rovixjs/jobs` + `@rovixjs/storage-redis`     | **At-least-once** with lease renewal & DLQ                       | Durable in Redis/store               | Email, billing, exports, retries             |
| SSE Stream            | `@rovixjs/stream`                              | Best-effort HTTP stream with bounded `Last-Event-ID` ring buffer | In-memory ring buffer (per instance) | Job progress feeds, logs, status streams     |
| Local WebSocket       | `@rovixjs/websocket` (`MemoryWebSocketBroker`) | Best-effort, in-process room fan-out                             | Active connections only              | Single-instance apps & local testing         |
| Distributed WebSocket | `@rovixjs/websocket` (`RedisWebSocketBroker`)  | **At-most-once**, best-effort, non-durable Pub/Sub               | None in Redis (ephemeral)            | Cross-instance room chat, live notifications |

> [!IMPORTANT]
> **Redis Pub/Sub Is Not Durable**: `RedisWebSocketBroker` uses Redis Pub/Sub (`PUBLISH` / `SUBSCRIBE`). If a subscriber or WebSocket connection is offline when a message is published, Redis drops that message permanently. For workflows requiring durability, retries, or crash recovery, enqueue work with `@rovixjs/jobs` and treat WebSocket/SSE broadcasts as live UI hints backed by HTTP state queries on reconnect.

## 2. Wiring `RedisWebSocketBroker` & `JobWebSocketBridge`

Two independent RovixJS instances connected to the same Redis Pub/Sub backend exchange room broadcasts seamlessly while avoiding echo loops via each broker's `instanceId`.

**File:** `src/distributed-realtime-example.ts`

```ts
import { createInMemoryRedisServer } from "@rovixjs/storage-redis";
import {
  createWebSocketMetrics,
  createWebSocketTelemetryHooks,
  MetricsRegistry,
} from "@rovixjs/observability";
import {
  createJobWebSocketBridge,
  createRedisWebSocketBroker,
  createWebSocketGateway,
  defineWebSocketHandler,
} from "@rovixjs/websocket";

const redisServer = createInMemoryRedisServer();
const pubClient = redisServer.createClient();
const subA = redisServer.createClient();
const subB = redisServer.createClient();

const brokerA = createRedisWebSocketBroker({
  instanceId: "api-1",
  publisher: pubClient,
  subscriber: subA,
  channelPrefix: "demo:ws:",
});
const brokerB = createRedisWebSocketBroker({
  instanceId: "api-2",
  publisher: pubClient,
  subscriber: subB,
  channelPrefix: "demo:ws:",
});

const metrics = createWebSocketMetrics(new MetricsRegistry());
const gateway = createWebSocketGateway({
  broker: brokerA,
  telemetry: createWebSocketTelemetryHooks(metrics),
  routes: [
    {
      path: "/ws/jobs/:jobId",
      handler: defineWebSocketHandler({
        onConnect(ctx) {
          const jobId = ctx.params["jobId"] ?? "unknown";
          ctx.join(`job:${jobId}`);
        },
      }),
    },
  ],
});

const bridge = createJobWebSocketBridge(gateway, {
  redactFields: ["password", "token"],
  roomPrefix: "job:",
});

const deliveredToB: string[] = [];
const unsubscribe = await brokerB.subscribe("job:job_42", (msg) => {
  deliveredToB.push(`${msg.originInstanceId}:${msg.event}`);
});

bridge.publish({
  type: "job.progress",
  jobId: "job_42",
  jobName: "report.generate",
  queue: "reports",
  status: "active",
  attempt: 1,
  maxAttempts: 3,
  progress: { percentage: 60, message: "Rendering PDF", updatedAtMs: Date.now() },
  timestampMs: Date.now(),
});

await new Promise((resolve) => setTimeout(resolve, 20));
if (deliveredToB.length !== 1 || !deliveredToB[0]?.startsWith("api-1:")) {
  throw new Error(`Expected api-1 -> api-2 delivery, got ${JSON.stringify(deliveredToB)}`);
}

unsubscribe();
await gateway.close();
await brokerB.close();
await pubClient.quit();
await subA.quit();
await subB.quit();
```

## 3. Reconnect Reconciliation Pattern

Because WebSocket and Redis Pub/Sub events can arrive before subscription setup completes or while a mobile client briefly drops offline:

1. Serve the canonical resource snapshot over HTTP (for example `GET /api/jobs/:id`).
2. Open the WebSocket (or SSE) connection and subscribe to room `job:{jobId}`.
3. Include monotonic `timestampMs` or `attempt` fields so clients can ignore stale UI updates when merging the initial HTTP snapshot with live events.

## 4. Related Documentation

- [WebSocket Fundamentals](./websocket-fundamentals.md)
- [WebSocket and SSE Coexistence](./websocket-and-sse.md)
- [Production Redis Verification](./production-redis-verification.md)
