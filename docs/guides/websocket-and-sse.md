# WebSocket vs. Server-Sent Events (SSE)

## 1. Choosing the Right Real-Time Transport

RovixJS deliberately keeps SSE (`@rovixjs/stream`) and WebSockets (`@rovixjs/websocket`) as separate, focused packages that coexist cleanly on the same `createApp()` server:

| Capability          | SSE (`@rovixjs/stream`)                 | WebSocket (`@rovixjs/websocket`)           |
| :------------------ | :-------------------------------------- | :----------------------------------------- |
| Direction           | Server-to-client (`text/event-stream`)  | Bidirectional (full-duplex text & binary)  |
| Best Use Cases      | Job progress, live feeds, notifications | Chat, collaborative tools, interactive RPC |
| Reconnection Replay | Built-in `Last-Event-ID` + replay store | Application-defined (fetch snapshot first) |
| HTTP Middleware     | Uses standard router & HTTP middleware  | Uses `WebSocketSecurityOptions` on upgrade |
| Transport Overhead  | Standard HTTP response stream           | RFC 6455 upgrade + framed binary/text      |

## 2. Coexistence in One Application

**File:** `src/websocket-and-sse-example.ts`

```ts
import { createApp } from "@rovixjs/node";
import { createEventStream, sse } from "@rovixjs/stream";
import { createWebSocketFeature, defineWebSocketHandler } from "@rovixjs/websocket";

const stream = createEventStream({ heartbeatIntervalMs: 0 });
const app = createApp({
  features: [
    createWebSocketFeature({
      handlers: [
        defineWebSocketHandler({
          path: "/ws/chat",
          async onMessage(ctx) {
            await ctx.send(`ws:${String(ctx.raw)}`);
          },
        }),
      ],
      heartbeatIntervalMs: 0,
    }),
  ],
  observability: false,
  port: 0,
  rateLimit: false,
  routes: (routes) => {
    routes.get("/events", (ctx) => sse(stream, { signal: ctx.signal }));
  },
});

const address = await app.listen();
const abort = new AbortController();
const sseRes = await fetch(`http://127.0.0.1:${String(address.port)}/events`, {
  signal: abort.signal,
});
stream.publish("notice", { ok: true });
const reader = sseRes.body?.getReader();
const chunk = await reader?.read();
console.log("SSE received:", new TextDecoder().decode(chunk?.value).includes("notice"));
abort.abort();
await reader?.cancel().catch(() => {});

const ws = new WebSocket(`ws://127.0.0.1:${String(address.port)}/ws/chat`);
await new Promise<void>((resolve, reject) => {
  ws.addEventListener("open", () => {
    ws.send("hi");
  });
  ws.addEventListener("message", (evt) => {
    console.log("WS received:", evt.data);
    ws.close(1000, "done");
  });
  ws.addEventListener("close", () => {
    resolve();
  });
  ws.addEventListener("error", () => {
    reject(new Error("WS failed"));
  });
});

await stream.close();
await app.shutdown();
```
