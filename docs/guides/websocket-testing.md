# WebSocket Testing

## 1. Socket-Free Adapter Testing & Real Upgrade Verification

`@rovixjs/websocket` separates routing, security, DI, and rooms from transport sockets via `WebSocketAdapter`:

- **Unit Tests**: Supply a lightweight mock `WebSocketAdapter` to test origin rules, auth/authz, schema validation, DI scopes, backpressure telemetry, and clean disposal without opening OS sockets.
- **Integration Tests**: Boot `createApp({ features: [createWebSocketFeature(...)], port: 0 })` and connect with Node's built-in `WebSocket` client (or raw `node:net` TCP sockets for negative protocol/frame fuzzing).

## 2. Real Upgrade & Observability Verification Example

**File:** `src/websocket-testing-example.ts`

```ts
import { createApp } from "@rovixjs/node";
import {
  MetricsRegistry,
  createPrometheusMetricsHandler,
  createWebSocketMetrics,
  createWebSocketTelemetryHooks,
} from "@rovixjs/observability";
import { createWebSocketFeature, defineWebSocketHandler } from "@rovixjs/websocket";

const registry = new MetricsRegistry();
const wsMetrics = createWebSocketMetrics(registry);

const app = createApp({
  features: [
    createWebSocketFeature({
      handlers: [
        defineWebSocketHandler({
          path: "/ws/ping",
          async onMessage(ctx) {
            await ctx.send(`pong:${String(ctx.raw)}`);
          },
        }),
      ],
      heartbeatIntervalMs: 0,
      telemetry: createWebSocketTelemetryHooks(wsMetrics),
    }),
  ],
  observability: false,
  port: 0,
  rateLimit: false,
  routes: (routes) => {
    routes.get("/metrics", createPrometheusMetricsHandler(registry));
  },
});

const address = await app.listen();
const ws = new WebSocket(`ws://127.0.0.1:${String(address.port)}/ws/ping`);
await new Promise<void>((resolve, reject) => {
  ws.addEventListener("open", () => {
    ws.send("1");
  });
  ws.addEventListener("message", () => {
    ws.close(1000, "verified");
  });
  ws.addEventListener("close", () => {
    resolve();
  });
  ws.addEventListener("error", () => {
    reject(new Error("WebSocket test failed"));
  });
});

const metricsRes = await fetch(`http://127.0.0.1:${String(address.port)}/metrics`);
const metricsText = await metricsRes.text();
console.log("Recorded WS metrics:", metricsText.includes("rovix_websocket_connections_total"));

await app.shutdown();
```
