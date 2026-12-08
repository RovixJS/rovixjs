# WebSocket Fundamentals

## 1. Architecture & Adapter Model

`@rovixjs/websocket` provides a zero-dependency, adapter-isolated WebSocket gateway built directly for RovixJS:

- **Adapter Isolation**: Transport framing and HTTP upgrade mechanics live behind the `WebSocketAdapter` interface. The built-in `NodeWebSocketAdapter` implements RFC 6455 directly over Node.js `node:http`, `node:crypto`, and `node:stream` without third-party runtime dependencies.
- **Explicit Lifecycle**: `createWebSocketFeature` binds automatically to `createApp()` / `createNodeHttpApplication()` during initialization and drains active connections (`1001 Going Away`) before `http.Server.close()` waits on keep-alive sockets.
- **Hybrid Functional & Class DI Parity**: Use `defineWebSocketHandler` for functional handlers or `defineWebSocketClass` with `static readonly inject = [...] as const` for constructor dependency injection without decorators or `reflect-metadata`.

## 2. Functional & Class-Based WebSocket Handlers

**File:** `src/websocket-fundamentals-example.ts`

```ts
import { createToken, defineProvider } from "@rovixjs/core";
import { createApp } from "@rovixjs/node";
import {
  createWebSocketFeature,
  defineWebSocketClass,
  defineWebSocketHandler,
  type WebSocketContext,
  type WebSocketHandlerInstance,
  type WebSocketMessageContext,
} from "@rovixjs/websocket";

const GREETING_TOKEN = createToken<string>("ws-greeting");

const echoHandler = defineWebSocketHandler({
  path: "/ws/echo/:room",
  async onConnect(ctx) {
    ctx.join(ctx.params["room"] ?? "general");
    await ctx.sendJson({ connected: true, room: ctx.params["room"] });
  },
  async onMessage(ctx) {
    await ctx.send(`echo:${String(ctx.raw)}`);
  },
});

class NoticeWebSocketHandler implements WebSocketHandlerInstance<string | Uint8Array> {
  static readonly inject = [GREETING_TOKEN] as const;
  static readonly path = "/ws/notices";
  readonly #greeting: string;

  constructor(greeting: string) {
    this.#greeting = greeting;
  }

  async onConnect(ctx: WebSocketContext): Promise<void> {
    await ctx.send(this.#greeting);
  }

  async onMessage(ctx: WebSocketMessageContext<string | Uint8Array>): Promise<void> {
    await ctx.send(`notice:${String(ctx.raw)}`);
  }
}

const app = createApp({
  features: [
    createWebSocketFeature({
      handlers: [echoHandler, defineWebSocketClass(NoticeWebSocketHandler)],
      heartbeatIntervalMs: 0,
    }),
  ],
  observability: false,
  port: 0,
  providers: [defineProvider({ provide: GREETING_TOKEN, scope: "singleton", useValue: "welcome" })],
  rateLimit: false,
});

const address = await app.listen();
const ws = new WebSocket(`ws://127.0.0.1:${String(address.port)}/ws/echo/lobby`);
await new Promise<void>((resolve, reject) => {
  ws.addEventListener("open", () => {
    ws.send("hello");
  });
  ws.addEventListener("message", (evt) => {
    const text = String(evt.data);
    console.log("WS message:", text);
    if (text === "echo:hello") {
      ws.close(1000, "done");
    }
  });
  ws.addEventListener("close", () => {
    resolve();
  });
  ws.addEventListener("error", () => {
    reject(new Error("WebSocket client error"));
  });
});

await app.shutdown();
```

## 3. CLI Scaffolding

Generate functional or class-based WebSocket handlers with `rovix`:

```bash
pnpm exec rovix generate websocket notifications
pnpm exec rovix generate ws chat --style class
```
