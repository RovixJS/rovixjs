# `@rovixjs/websocket`

Zero-dependency, adapter-based RFC 6455 WebSocket foundation for **RovixJS** featuring functional and class-based DI handlers, origin & auth security controls, bounded payload & buffer limits, backpressure handling, rooms, `@rovixjs/jobs` progress bridging, bounded-cardinality observability hooks, and optional Redis Pub/Sub cross-instance fan-out.

---

## Quick Start

**File:** `src/websocket-quickstart.ts`

```ts
import { createApp } from "@rovixjs/node";
import { createWebSocketFeature, defineWebSocketHandler } from "@rovixjs/websocket";

const echoHandler = defineWebSocketHandler({
  path: "/ws/echo",
  async onMessage(ctx) {
    await ctx.send(`echo:${String(ctx.raw)}`);
  },
});

const app = createApp({
  features: [
    createWebSocketFeature({
      handlers: [echoHandler],
    }),
  ],
  observability: false,
  port: 0,
  rateLimit: false,
});

const address = await app.listen();
const ws = new WebSocket(`ws://127.0.0.1:${String(address.port)}/ws/echo`);
await new Promise<void>((resolve, reject) => {
  ws.addEventListener("open", () => ws.send("hello"));
  ws.addEventListener("message", (evt) => {
    console.log("Received:", evt.data);
    ws.close(1000, "done");
  });
  ws.addEventListener("close", () => resolve());
  ws.addEventListener("error", (err) => reject(err));
});

await app.shutdown();
```

---

## Exported API Summary

- **Handlers & Gateway**: `defineWebSocketHandler`, `defineWebSocketClass`, `WebSocketGateway`, `createWebSocketGateway`.
- **Feature & DI Tokens**: `createWebSocketFeature`, `WEBSOCKET_GATEWAY_TOKEN`, `WEBSOCKET_ADAPTER_TOKEN`, `WEBSOCKET_BROKER_TOKEN`, `JOB_WEBSOCKET_BRIDGE_TOKEN`.
- **Transport Adapter & RFC 6455**: `NodeWebSocketAdapter`, `createNodeWebSocketAdapter`, `Rfc6455FrameParser`, `encodeRfc6455Frame`, `encodeRfc6455CloseFrame`.
- **Distributed Pub/Sub & Jobs Bridge**: `MemoryWebSocketBroker`, `RedisWebSocketBroker`, `createRedisWebSocketBroker`, `JobWebSocketBridge`, `createJobWebSocketBridge`.
- **Security & Errors**: `sanitizeWebSocketData`, `safeWebSocketJsonParse`, `redactWebSocketError`, `WebSocketError`, `WebSocketProtocolError`, `WebSocketValidationError`, `WebSocketUpgradeError`.

---

## Full Guides

- [WebSocket Fundamentals](../../docs/guides/websocket-fundamentals.md)
- [WebSocket Security & Authentication](../../docs/guides/websocket-security.md)
- [WebSocket and SSE Comparison](../../docs/guides/websocket-and-sse.md)
- [Distributed Real-Time Communication](../../docs/guides/distributed-realtime.md)
