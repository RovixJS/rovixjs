# WebSocket Authentication, Authorization & Security

## 1. Upgrade-Time & Frame-Level Trust Boundaries

WebSocket security in `@rovixjs/websocket` fails closed at every trust boundary:

- **Origin Validation**: Configure `allowedOrigins` (string allowlist, `RegExp[]`, or async callback) to reject untrusted browser origins with `403 Forbidden`. When `allowedOrigins` is configured, missing `Origin` headers are rejected unless `allowMissingOrigin: true` is explicitly set.
- **Authentication & Authorization**: Use `authenticate` (with `requireAuth: true` returning `401 Unauthorized` when unauthenticated) and `authorize` (`403 Forbidden`), bounded by `upgradeTimeoutMs`. Never trust client-supplied user IDs from query strings or message payloads.
- **Connection & Payload Bounds**: Enforce `maxConnections` (`503`), `maxConnectionsPerKey` (`429`), `maxPayloadBytes` (`1009 Message Too Big` before buffering), `maxBufferedBytes` with backpressure policy (`"close-slow" | "drop" | "wait"`), and `messageRateLimit`.
- **RFC 6455 & Prototype Defense**: `NodeWebSocketAdapter` rejects unmasked client frames (`1002`), non-zero RSV bits (`1002`), non-minimal extended payload lengths (`1002`), null bytes in upgrade paths (`400`), invalid UTF-8 (`1007`), enforces UTF-8-safe close reason truncation, enforces `messageRateLimit` synchronously across single-chunk frame bursts (`1008`), and strips `__proto__`, `constructor`, and `prototype` in `safeWebSocketJsonParse`.

## 2. Hardened WebSocket Security Example

**File:** `src/websocket-security-example.ts`

```ts
import { randomBytes } from "node:crypto";
import { request as httpRequest } from "node:http";

import { createApp } from "@rovixjs/node";
import {
  createWebSocketFeature,
  defineWebSocketHandler,
  sanitizeWebSocketData,
} from "@rovixjs/websocket";

interface WsUser {
  readonly role: "admin" | "member";
  readonly userId: string;
}

const secureChat = defineWebSocketHandler<{ readonly text: string }, WsUser>({
  allowedOrigins: ["https://app.rovixjs.org"],
  authenticate(req) {
    const token = req.headers["x-auth-token"];
    return token === "valid-session-token" ? { role: "member", userId: "u_1" } : undefined;
  },
  authorize(_req, principal) {
    return principal !== undefined;
  },
  maxConnections: 1_000,
  maxConnectionsPerKey: 5,
  maxPayloadBytes: 32_768,
  messageRateLimit: { maxMessages: 30, windowMs: 10_000 },
  path: "/ws/secure",
  requireAuth: true,
  validateMessage: {
    "~standard": {
      validate(value: unknown) {
        if (
          typeof value === "object" &&
          value !== null &&
          "text" in value &&
          typeof (value as { text?: unknown }).text === "string"
        ) {
          return { value: { text: (value as { text: string }).text } };
        }
        return { issues: [{ message: "Field 'text' must be a string." }] };
      },
      vendor: "rovix-example",
      version: 1 as const,
    },
  },
  async onMessage(ctx) {
    await ctx.sendJson({ from: ctx.principal?.userId, text: ctx.data.text });
  },
});

const app = createApp({
  features: [createWebSocketFeature({ handlers: [secureChat], heartbeatIntervalMs: 0 })],
  observability: false,
  port: 0,
  rateLimit: false,
});

const address = await app.listen();
const maskKey = randomBytes(4);
const payload = Buffer.from(JSON.stringify({ text: "hello secure ws" }), "utf8");
const maskedFrame = Buffer.allocUnsafe(6 + payload.length);
maskedFrame[0] = 0x81;
maskedFrame[1] = 0x80 | payload.length;
maskKey.copy(maskedFrame, 2);
for (let i = 0; i < payload.length; i += 1) {
  maskedFrame[6 + i] = (payload[i] ?? 0) ^ (maskKey[i % 4] ?? 0);
}

await new Promise<void>((resolve, reject) => {
  const req = httpRequest({
    headers: {
      Connection: "Upgrade",
      "Sec-WebSocket-Key": randomBytes(16).toString("base64"),
      "Sec-WebSocket-Version": "13",
      Upgrade: "websocket",
      origin: "https://app.rovixjs.org",
      "x-auth-token": "valid-session-token",
    },
    host: "127.0.0.1",
    method: "GET",
    path: "/ws/secure",
    port: address.port,
  });
  req.once("error", reject);
  req.once("response", (res) => {
    reject(new Error(`Unexpected HTTP status ${String(res.statusCode)}`));
  });
  req.once("upgrade", (_res, socket, head) => {
    if (head.length > 0) {
      socket.unshift(head);
    }
    socket.write(maskedFrame);
    socket.once("data", (chunk) => {
      console.log("Secure WS reply byteLength:", chunk.length);
      socket.destroy();
      resolve();
    });
    socket.once("error", reject);
  });
  req.end();
});

console.log("Sanitized log metadata:", sanitizeWebSocketData({ token: "secret", ok: true }));
await app.shutdown();
```

## 3. Production Security Checklist

- Always terminate TLS (`wss://`) at your edge/load balancer or Node TLS server in production.
- Combine `allowedOrigins` with token/session verification inside `authenticate`; never rely on `Origin` alone for non-browser clients.
- Use `sanitizeWebSocketData` and `redactWebSocketError` before emitting diagnostic logs.
- Pair application-level `maxConnections` / `messageRateLimit` with edge/WAF connection throttling (`ADR-019`).
