// @ts-check
import { createServer as createNodeServer } from "node:http";

import { createApp } from "../../packages/node/dist/index.js";
import {
  Rfc6455FrameParser,
  computeWebSocketAcceptKey,
  createWebSocketFeature,
  defineWebSocketHandler,
  encodeRfc6455Frame,
} from "../../packages/websocket/dist/index.js";
import { runMicroBenchmark } from "../infrastructure/micro-benchmarker.mjs";

/**
 * @param {string} url
 * @returns {Promise<{ ws: WebSocket, sendEcho: (msg: string) => Promise<void>, close: () => Promise<void> }>}
 */
function openWsClient(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    /** @type {((msg: string) => void) | undefined} */
    let waiter;
    ws.addEventListener("message", (evt) => {
      if (waiter) {
        const w = waiter;
        waiter = undefined;
        w(String(evt.data));
      }
    });
    ws.addEventListener("open", () => {
      resolve({
        ws,
        sendEcho(msg) {
          return new Promise((resMsg, rejMsg) => {
            waiter = () => resMsg();
            try {
              ws.send(msg);
            } catch (err) {
              waiter = undefined;
              rejMsg(err);
            }
          });
        },
        close() {
          return new Promise((resClose) => {
            if (ws.readyState === WebSocket.CLOSED) {
              resClose();
              return;
            }
            ws.addEventListener("close", () => resClose(), { once: true });
            ws.close(1000, "bench-done");
          });
        },
      });
    });
    ws.addEventListener("error", () => reject(new Error("WebSocket benchmark connect failed")));
  });
}

/**
 * Runs Phase 17 WebSocket Foundation Benchmarks:
 * 1. RFC 6455 Frame Encode + Masked Parse throughput
 * 2. Baseline Raw Node.js Upgrade Echo vs RovixJS WebSocket Echo (Latency & Throughput)
 * 3. Real HTTP Upgrade Connection Establishment & Teardown
 * 4. Concurrent Room Broadcast + Cleanup Overhead
 *
 * @param {{ durationMs?: number, warmupIterations?: number }} [config]
 */
export async function runPhase17WebSocketSuite(config = {}) {
  const { durationMs = 1000, warmupIterations = 100 } = config;
  const results = [];

  // 1. RFC 6455 Frame Encode + Masked Parse Microbenchmark
  const samplePayload = Buffer.from('{"event":"ping","seq":1}');
  const maskKey = Buffer.from([0x12, 0x34, 0x56, 0x78]);
  const maskedFrame = Buffer.allocUnsafe(2 + 4 + samplePayload.length);
  maskedFrame[0] = 0x81;
  maskedFrame[1] = 0x80 | samplePayload.length;
  maskKey.copy(maskedFrame, 2);
  for (let i = 0; i < samplePayload.length; i += 1) {
    maskedFrame[6 + i] = samplePayload[i] ^ maskKey[i & 3];
  }
  const parser = new Rfc6455FrameParser(65_536, {
    onBinary: () => {},
    onClose: () => {},
    onPing: () => {},
    onPong: () => {},
    onProtocolError: () => {},
    onText: () => {},
  });

  results.push(
    await runMicroBenchmark({
      durationMs,
      fn: () => {
        parser.feed(maskedFrame);
        encodeRfc6455Frame(0x1, samplePayload, true);
      },
      name: "Phase 17: RFC 6455 Frame Parse + Encode",
      warmupIterations,
    }),
  );

  // 2. Raw Node.js HTTP Upgrade Baseline Echo
  const rawServer = createNodeServer();
  rawServer.on("upgrade", (req, socket) => {
    const key = String(req.headers["sec-websocket-key"] ?? "");
    const accept = computeWebSocketAcceptKey(key);
    socket.write(
      `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
    );
    const p = new Rfc6455FrameParser(65_536, {
      onBinary: (d) => socket.write(encodeRfc6455Frame(0x2, d, true)),
      onClose: () => socket.end(),
      onPing: (d) => socket.write(encodeRfc6455Frame(0xa, d, true)),
      onPong: () => {},
      onProtocolError: () => socket.destroy(),
      onText: (t) => socket.write(encodeRfc6455Frame(0x1, Buffer.from(t, "utf8"), true)),
    });
    socket.on("data", (chunk) => p.feed(chunk));
  });
  const rawPort = await new Promise((resolve) => {
    rawServer.listen(0, "127.0.0.1", () => {
      // @ts-ignore
      resolve(rawServer.address().port);
    });
  });

  const rawClient = await openWsClient(`ws://127.0.0.1:${String(rawPort)}/`);
  try {
    results.push(
      await runMicroBenchmark({
        durationMs,
        fn: () => rawClient.sendEcho("hello-baseline"),
        name: "Phase 17: Baseline Raw Node WS Echo",
        warmupIterations: Math.min(warmupIterations, 50),
      }),
    );
  } finally {
    await rawClient.close();
    await new Promise((resolve) => rawServer.close(() => resolve(undefined)));
  }

  // 3. RovixJS WebSocketGateway Echo + Connection Lifecycle + Room Broadcast
  const app = createApp({
    features: [
      createWebSocketFeature({
        handlers: [
          defineWebSocketHandler({
            path: "/ws/bench",
            async onMessage(ctx) {
              await ctx.send(ctx.raw);
            },
          }),
          defineWebSocketHandler({
            path: "/ws/room/:id",
            onConnect(ctx) {
              ctx.join(ctx.params["id"] ?? "bench");
            },
          }),
        ],
        heartbeatIntervalMs: 0,
      }),
    ],
    observability: false,
    port: 0,
    rateLimit: false,
  });

  const address = await app.listen();
  const echoUrl = `ws://127.0.0.1:${String(address.port)}/ws/bench`;
  const roomUrl = `ws://127.0.0.1:${String(address.port)}/ws/room/bench`;

  try {
    const rovixClient = await openWsClient(echoUrl);
    results.push(
      await runMicroBenchmark({
        durationMs,
        fn: () => rovixClient.sendEcho("hello-rovix"),
        name: "Phase 17: RovixJS WebSocket Echo",
        warmupIterations: Math.min(warmupIterations, 50),
      }),
    );
    await rovixClient.close();

    // Connection establishment + teardown throughput
    results.push(
      await runMicroBenchmark({
        durationMs,
        fn: async () => {
          const c = await openWsClient(echoUrl);
          await c.close();
        },
        name: "Phase 17: WebSocket Upgrade + Close Roundtrip",
        warmupIterations: Math.min(warmupIterations, 20),
      }),
    );

    // Concurrent 25-connection room broadcast + cleanup verification
    const clients = await Promise.all(Array.from({ length: 25 }, () => openWsClient(roomUrl)));
    const { WEBSOCKET_GATEWAY_TOKEN } = await import("../../packages/websocket/dist/index.js");
    const gateway = app.container?.get(WEBSOCKET_GATEWAY_TOKEN);
    results.push(
      await runMicroBenchmark({
        durationMs,
        fn: async () => {
          await gateway?.broadcast("bench", '{"type":"tick"}');
        },
        name: "Phase 17: 25-Client Room Broadcast",
        warmupIterations: Math.min(warmupIterations, 30),
      }),
    );
    await Promise.all(clients.map((c) => c.close()));
  } finally {
    await app.shutdown();
  }

  return results;
}
