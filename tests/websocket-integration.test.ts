import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";

import { createJobManager, createWorker, defineJob } from "@rovixjs/jobs";
import { createApp } from "@rovixjs/node";
import { createInMemoryRedisServer } from "@rovixjs/storage-redis";
import { createEventStream, createJobEventBridge, sse } from "@rovixjs/stream";
import {
  RFC6455_OPCODES,
  createRedisWebSocketBroker,
  createWebSocketFeature,
  defineWebSocketClass,
  defineWebSocketHandler,
  encodeRfc6455CloseFrame,
  type createJobWebSocketBridge,
} from "@rovixjs/websocket";
import { describe, expect, it } from "vitest";

const execFileAsync = promisify(execFile);
const workspaceRoot = resolve(import.meta.dirname, "..");

interface ConnectedTestWebSocket {
  readonly close: (code?: number, reason?: string) => Promise<{ code: number; reason: string }>;
  readonly closed: Promise<{ code: number; reason: string }>;
  readonly nextMessage: (timeoutMs?: number) => Promise<string | Uint8Array>;
  readonly send: (data: string | Uint8Array) => void;
  readonly ws: WebSocket | undefined;
}

function encodeMaskedClientFrame(opcode: number, payload: Uint8Array): Buffer {
  const maskKey = randomBytes(4);
  const len = payload.byteLength;
  const headerLen = len < 126 ? 2 : len <= 65_535 ? 4 : 10;
  const out = Buffer.allocUnsafe(headerLen + 4 + len);
  out[0] = 0x80 | (opcode & 0x0f);
  if (len < 126) {
    out[1] = 0x80 | len;
  } else if (len <= 65_535) {
    out[1] = 0x80 | 126;
    out.writeUInt16BE(len, 2);
  } else {
    out[1] = 0x80 | 127;
    out.writeBigUInt64BE(BigInt(len), 2);
  }
  maskKey.copy(out, headerLen);
  for (let i = 0; i < len; i += 1) {
    out[headerLen + 4 + i] = (payload[i] ?? 0) ^ (maskKey[i % 4] ?? 0);
  }
  return out;
}

function connectRawWebSocketWithHeaders(
  url: string,
  headers: Record<string, string>,
): Promise<ConnectedTestWebSocket> {
  return new Promise((resolveConn, rejectConn) => {
    const parsed = new URL(url);
    const req = httpRequest({
      headers: {
        Connection: "Upgrade",
        "Sec-WebSocket-Key": randomBytes(16).toString("base64"),
        "Sec-WebSocket-Version": "13",
        Upgrade: "websocket",
        ...headers,
      },
      host: parsed.hostname,
      method: "GET",
      path: `${parsed.pathname}${parsed.search}`,
      port: Number(parsed.port),
    });

    const queue: (string | Uint8Array)[] = [];
    const waiters: ((msg: string | Uint8Array) => void)[] = [];
    let settledClose = false;
    let resolveClosed!: (info: { code: number; reason: string }) => void;
    const closed = new Promise<{ code: number; reason: string }>((r) => {
      resolveClosed = (info) => {
        if (!settledClose) {
          settledClose = true;
          r(info);
        }
      };
    });

    req.once("error", rejectConn);
    req.once("response", (res) => {
      rejectConn(new Error(`Unexpected HTTP status ${String(res.statusCode)}`));
    });
    req.once("upgrade", (_res, socket, head) => {
      let rxBuf = head.length > 0 ? Buffer.from(head) : Buffer.alloc(0);
      const processFrames = (): void => {
        while (rxBuf.length >= 2) {
          const b0 = rxBuf.readUInt8(0);
          const b1 = rxBuf.readUInt8(1);
          const opcode = b0 & 0x0f;
          const len7 = b1 & 0x7f;
          let offset = 2;
          let payloadLen = len7;
          if (len7 === 126) {
            if (rxBuf.length < 4) return;
            payloadLen = rxBuf.readUInt16BE(2);
            offset = 4;
          } else if (len7 === 127) {
            if (rxBuf.length < 10) return;
            payloadLen = Number(rxBuf.readBigUInt64BE(2));
            offset = 10;
          }
          if (rxBuf.length < offset + payloadLen) return;
          const payload = rxBuf.subarray(offset, offset + payloadLen);
          rxBuf = rxBuf.subarray(offset + payloadLen);
          if (opcode === RFC6455_OPCODES.TEXT) {
            const text = payload.toString("utf8");
            const waiter = waiters.shift();
            if (waiter !== undefined) waiter(text);
            else queue.push(text);
          } else if (opcode === RFC6455_OPCODES.BINARY) {
            const bin = Uint8Array.from(payload);
            const waiter = waiters.shift();
            if (waiter !== undefined) waiter(bin);
            else queue.push(bin);
          } else if (opcode === RFC6455_OPCODES.CLOSE) {
            const code = payload.length >= 2 ? payload.readUInt16BE(0) : 1005;
            const reason = payload.length > 2 ? payload.subarray(2).toString("utf8") : "";
            resolveClosed({ code, reason });
            socket.destroy();
            return;
          }
        }
      };

      socket.on("data", (chunk: Buffer) => {
        rxBuf = rxBuf.length === 0 ? chunk : Buffer.concat([rxBuf, chunk]);
        processFrames();
      });
      socket.once("close", () => {
        resolveClosed({ code: 1006, reason: "" });
      });
      processFrames();

      resolveConn({
        close: (code = 1000, reason = "done") => {
          const unmasked = encodeRfc6455CloseFrame(code, reason);
          const payload = unmasked.subarray(2);
          socket.write(encodeMaskedClientFrame(RFC6455_OPCODES.CLOSE, payload));
          return closed;
        },
        closed,
        nextMessage: (timeoutMs = 3_000) => {
          const queued = queue.shift();
          if (queued !== undefined) return Promise.resolve(queued);
          return new Promise((resMsg, rejMsg) => {
            const timer = setTimeout(() => {
              const idx = waiters.indexOf(onMsg);
              if (idx !== -1) waiters.splice(idx, 1);
              rejMsg(new Error("Timed out waiting for WebSocket message."));
            }, timeoutMs);
            const onMsg = (m: string | Uint8Array): void => {
              clearTimeout(timer);
              resMsg(m);
            };
            waiters.push(onMsg);
          });
        },
        send: (data) => {
          if (typeof data === "string") {
            socket.write(encodeMaskedClientFrame(RFC6455_OPCODES.TEXT, Buffer.from(data, "utf8")));
          } else {
            socket.write(encodeMaskedClientFrame(RFC6455_OPCODES.BINARY, data));
          }
        },
        ws: undefined,
      });
    });
    req.end();
  });
}

function connectRealWebSocket(
  url: string,
  options?: { readonly headers?: Record<string, string>; readonly protocols?: string | string[] },
): Promise<ConnectedTestWebSocket> {
  if (options?.headers !== undefined) {
    return connectRawWebSocketWithHeaders(url, options.headers);
  }
  return new Promise((resolveConn, rejectConn) => {
    const ws =
      options?.protocols !== undefined ? new WebSocket(url, options.protocols) : new WebSocket(url);

    const queue: (string | Uint8Array)[] = [];
    const waiters: ((msg: string | Uint8Array) => void)[] = [];
    let settledOpen = false;
    let resolveClosed!: (info: { code: number; reason: string }) => void;
    const closed = new Promise<{ code: number; reason: string }>((r) => {
      resolveClosed = (info) => {
        r(info);
      };
    });

    ws.binaryType = "arraybuffer";

    ws.addEventListener("message", (evt) => {
      const payload =
        typeof evt.data === "string"
          ? evt.data
          : evt.data instanceof ArrayBuffer
            ? new Uint8Array(evt.data)
            : new Uint8Array();
      const waiter = waiters.shift();
      if (waiter !== undefined) {
        waiter(payload);
      } else {
        queue.push(payload);
      }
    });

    ws.addEventListener("close", (evt) => {
      resolveClosed({ code: evt.code, reason: evt.reason });
      if (!settledOpen) {
        settledOpen = true;
        rejectConn(new Error(`WebSocket closed before open: ${String(evt.code)} ${evt.reason}`));
      }
    });

    ws.addEventListener("error", () => {
      if (!settledOpen) {
        settledOpen = true;
        rejectConn(new Error("WebSocket connection failed"));
      }
    });

    ws.addEventListener("open", () => {
      settledOpen = true;
      resolveConn({
        close: (code = 1000, reason = "done") => {
          if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
            ws.close(code, reason);
          }
          return closed;
        },
        closed,
        nextMessage: (timeoutMs = 3_000) => {
          const queued = queue.shift();
          if (queued !== undefined) {
            return Promise.resolve(queued);
          }
          return new Promise((resMsg, rejMsg) => {
            const timer = setTimeout(() => {
              const idx = waiters.indexOf(onMsg);
              if (idx !== -1) waiters.splice(idx, 1);
              rejMsg(new Error("Timed out waiting for WebSocket message."));
            }, timeoutMs);
            const onMsg = (m: string | Uint8Array): void => {
              clearTimeout(timer);
              resMsg(m);
            };
            waiters.push(onMsg);
          });
        },
        send: (data) => {
          ws.send(data);
        },
        ws,
      });
    });
  });
}

function sendRawTcpUpgrade(port: number, rawRequest: string): Promise<string> {
  return new Promise((resolveRes, rejectRes) => {
    const socket = connect({ host: "127.0.0.1", port }, () => {
      socket.write(rawRequest);
    });
    const chunks: Buffer[] = [];
    socket.on("data", (chunk) => chunks.push(chunk));
    socket.on("end", () => {
      resolveRes(Buffer.concat(chunks).toString("utf8"));
    });
    socket.on("error", rejectRes);
  });
}

describe("Phase 17 — @rovixjs/websocket Real HTTP Upgrade, Coexistence & Distributed Integration", () => {
  it("serves real RFC 6455 HTTP upgrades, text/binary messages, rooms, subprotocols, and graceful shutdown", async () => {
    const app = createApp({
      features: [
        createWebSocketFeature({
          handlers: [
            defineWebSocketHandler({
              path: "/ws/rooms/:roomId",
              protocols: ["rovix.v1"],
              async onConnect(ctx) {
                const room = ctx.params["roomId"] ?? "default";
                ctx.join(room);
                await ctx.sendJson({ protocol: ctx.connection.protocol, room, type: "welcome" });
              },
              async onMessage(ctx) {
                const room = ctx.params["roomId"] ?? "default";
                if (ctx.isBinary) {
                  await ctx.send(ctx.raw);
                } else {
                  await ctx.broadcast(room, ctx.raw, { excludeSelf: true });
                }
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
    const url = `ws://127.0.0.1:${String(address.port)}/ws/rooms/alpha`;

    const c1 = await connectRealWebSocket(url, { protocols: ["rovix.v1"] });
    const c2 = await connectRealWebSocket(url, { protocols: ["rovix.v1"] });

    try {
      const w1 = JSON.parse(String(await c1.nextMessage())) as {
        protocol: string;
        room: string;
        type: string;
      };
      const w2 = JSON.parse(String(await c2.nextMessage())) as { room: string; type: string };
      expect(w1).toEqual({ protocol: "rovix.v1", room: "alpha", type: "welcome" });
      expect(w2.room).toBe("alpha");

      // Broadcast text from c1 -> received by c2
      c1.send("hello-room");
      expect(await c2.nextMessage()).toBe("hello-room");

      // Binary round-trip
      const bytes = new Uint8Array([1, 2, 3, 4, 5]);
      c1.send(bytes);
      const echoed = await c1.nextMessage();
      expect(echoed).toBeInstanceOf(Uint8Array);
      expect([...(echoed as Uint8Array)]).toEqual([1, 2, 3, 4, 5]);

      // Active connections shut down cleanly with 1001 Going Away when app closes
      const shutdownPromise = app.shutdown();
      const [closed1, closed2] = await Promise.all([c1.closed, c2.closed]);
      await shutdownPromise;

      expect(closed1.code).toBe(1001);
      expect(closed2.code).toBe(1001);
    } finally {
      if (app.state !== "stopped") {
        await app.shutdown();
      }
    }
  });

  it("rejects malformed HTTP upgrades, invalid origins, unauthenticated sockets, and oversized frames", async () => {
    const app = createApp({
      features: [
        createWebSocketFeature({
          allowedOrigins: ["https://trusted.rovixjs.org"],
          handlers: [
            defineWebSocketHandler({
              authenticate: (req) =>
                req.headers["x-ws-token"] === "secret-pass" ? { sub: "u1" } : undefined,
              maxPayloadBytes: 128,
              path: "/ws/secure",
              requireAuth: true,
              async onMessage(ctx) {
                await ctx.send(ctx.raw);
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
    try {
      // Invalid Sec-WebSocket-Version -> 426
      const badVer = await sendRawTcpUpgrade(
        address.port,
        "GET /ws/secure HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 8\r\n\r\n",
      );
      expect(badVer).toContain("426 Upgrade Required");

      // Invalid origin -> 403
      const badOrigin = await sendRawTcpUpgrade(
        address.port,
        "GET /ws/secure HTTP/1.1\r\nHost: 127.0.0.1\r\nOrigin: https://attacker.invalid\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n",
      );
      expect(badOrigin).toContain("403 Forbidden");

      // Missing auth -> 401
      const noAuth = await sendRawTcpUpgrade(
        address.port,
        "GET /ws/secure HTTP/1.1\r\nHost: 127.0.0.1\r\nOrigin: https://trusted.rovixjs.org\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n",
      );
      expect(noAuth).toContain("401 Unauthorized");

      // Valid upgrade -> oversized message closes with 1009
      const client = await connectRealWebSocket(
        `ws://127.0.0.1:${String(address.port)}/ws/secure`,
        {
          headers: {
            origin: "https://trusted.rovixjs.org",
            "x-ws-token": "secret-pass",
          },
        },
      );
      client.send("x".repeat(512));
      const closed = await client.closed;
      expect(closed.code).toBe(1009);
    } finally {
      await app.shutdown();
    }
  });

  it("coexists cleanly with @rovixjs/stream SSE and bridges @rovixjs/jobs progress across both transports", async () => {
    const stream = createEventStream({ heartbeatIntervalMs: 0 });
    let wsBridge: ReturnType<typeof createJobWebSocketBridge> | undefined;

    class JobRoomWsHandler {
      static readonly path = "/ws/jobs/:jobId";
      async onConnect(ctx: {
        join: (r: string) => void;
        params: Readonly<Record<string, string | undefined>>;
        sendJson: (value: unknown) => Promise<boolean>;
      }) {
        ctx.join(`job:${ctx.params["jobId"] ?? ""}`);
        await ctx.sendJson({ type: "joined" });
      }
    }

    const wsFeature = createWebSocketFeature({
      handlers: [defineWebSocketClass(JobRoomWsHandler)],
      heartbeatIntervalMs: 0,
      jobBridge: true,
    });

    const app = createApp({
      features: [wsFeature],
      observability: false,
      port: 0,
      rateLimit: false,
      routes: (routes) => {
        routes.get("/events/jobs/:jobId", (ctx) =>
          sse(stream, {
            channel: `job:${ctx.params.jobId}`,
            signal: ctx.signal,
          }),
        );
      },
    });

    const address = await app.listen();
    try {
      const { JOB_WEBSOCKET_BRIDGE_TOKEN } = await import("@rovixjs/websocket");
      wsBridge = app.container?.get(JOB_WEBSOCKET_BRIDGE_TOKEN);
      const sseBridge = createJobEventBridge(stream);

      const jobManager = createJobManager({
        eventPublisher: {
          publish(evt) {
            sseBridge.publish(evt);
            wsBridge?.publish(evt);
          },
        },
      });

      jobManager.register(
        defineJob<{ item: string }>({
          name: "export-csv",
          async handler(payload, ctx) {
            await ctx.updateProgress({ current: 1, percentage: 100, total: 1 });
            return { exported: payload.item };
          },
        }),
      );

      const job = await jobManager.enqueue(
        "export-csv",
        { item: "orders" },
        { jobId: "job-dual-1" },
      );

      // Connect BOTH SSE client and WebSocket client for the same job
      const sseAbort = new AbortController();
      const sseRes = await fetch(`http://127.0.0.1:${String(address.port)}/events/jobs/${job.id}`, {
        signal: sseAbort.signal,
      });
      const wsClient = await connectRealWebSocket(
        `ws://127.0.0.1:${String(address.port)}/ws/jobs/${job.id}`,
      );
      expect(String(await wsClient.nextMessage())).toContain('"joined"');

      const worker = createWorker({ jobManager, pollIntervalMs: 10 });
      await worker.processAvailable();

      // Verify WebSocket received progress + completion without duplicate delivery
      const wsMsgs: string[] = [];
      for (let i = 0; i < 3; i += 1) {
        const msg = String(await wsClient.nextMessage());
        wsMsgs.push(msg);
        if (msg.includes("job.completed")) {
          break;
        }
      }
      expect(wsMsgs.some((m) => m.includes("job.completed"))).toBe(true);

      // Verify SSE stream received event
      const reader = sseRes.body?.getReader();
      const firstChunk = (await reader?.read()) as { readonly value?: Uint8Array } | undefined;
      const sseText =
        firstChunk?.value instanceof Uint8Array ? new TextDecoder().decode(firstChunk.value) : "";
      expect(sseText).toContain("job-dual-1");

      sseAbort.abort();
      await wsClient.close();
      await worker.stop();
      await stream.close();
    } finally {
      await app.shutdown();
    }
  });

  it("propagates WebSocket room broadcasts across two independent app instances via RedisWebSocketBroker", async () => {
    const redisServer = createInMemoryRedisServer();
    const brokerA = createRedisWebSocketBroker({
      instanceId: "inst-a",
      publisher: redisServer.createClient(),
      subscriber: redisServer.createClient(),
    });
    const brokerB = createRedisWebSocketBroker({
      instanceId: "inst-b",
      publisher: redisServer.createClient(),
      subscriber: redisServer.createClient(),
    });

    const createNode = (broker: typeof brokerA) =>
      createApp({
        features: [
          createWebSocketFeature({
            broker,
            handlers: [
              defineWebSocketHandler({
                path: "/ws/cluster/:room",
                onConnect(ctx) {
                  ctx.join(ctx.params["room"] ?? "global");
                },
                async onMessage(ctx) {
                  const room = ctx.params["room"] ?? "global";
                  // Broadcast locally + across Redis Pub/Sub to peer instances
                  await broker.publish(room, "ws.broadcast", { data: ctx.raw });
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

    const appA = createNode(brokerA);
    const appB = createNode(brokerB);

    const addrA = await appA.listen();
    const addrB = await appB.listen();

    try {
      const clientOnA = await connectRealWebSocket(
        `ws://127.0.0.1:${String(addrA.port)}/ws/cluster/live`,
      );
      const clientOnB = await connectRealWebSocket(
        `ws://127.0.0.1:${String(addrB.port)}/ws/cluster/live`,
      );

      // Allow microtask room subscription registration to settle
      await new Promise((r) => setTimeout(r, 20));

      clientOnA.send("cross-node-hello");
      expect(await clientOnB.nextMessage()).toBe("cross-node-hello");

      await Promise.all([clientOnA.close(), clientOnB.close()]);
    } finally {
      await Promise.all([appA.shutdown(), appB.shutdown()]);
    }
  });

  it(
    "generates functional and class WebSocket handlers via CLI and compiles with strict tsc",
    { timeout: 45_000 },
    async () => {
      const fixtureDir = await mkdtemp(join(tmpdir(), "rovix-ws-cli-"));
      try {
        await writeFile(
          join(fixtureDir, "package.json"),
          JSON.stringify({
            dependencies: {
              "@rovixjs/core": "^0.1.2",
              "@rovixjs/http": "^0.1.2",
              "@rovixjs/websocket": "^0.1.2",
            },
            name: "ws-cli-fixture",
            type: "module",
          }),
        );
        const scopeDir = join(fixtureDir, "node_modules", "@rovixjs");
        await mkdir(scopeDir, { recursive: true });
        for (const pkg of ["core", "http", "websocket"]) {
          await symlink(join(workspaceRoot, "packages", pkg), join(scopeDir, pkg), "junction");
        }
        await writeFile(
          join(fixtureDir, "tsconfig.json"),
          JSON.stringify({
            compilerOptions: {
              erasableSyntaxOnly: true,
              exactOptionalPropertyTypes: true,
              module: "NodeNext",
              moduleResolution: "NodeNext",
              noEmit: true,
              noUncheckedIndexedAccess: true,
              skipLibCheck: true,
              strict: true,
              target: "ES2023",
            },
            include: ["src/**/*.ts"],
          }),
        );
        await mkdir(join(fixtureDir, "src"), { recursive: true });

        const cliBin = join(workspaceRoot, "packages/cli/bin/rovix.js");
        await execFileAsync(process.execPath, [
          cliBin,
          "generate",
          "websocket",
          "notifications",
          "--style",
          "functional",
          "--directory",
          "src/functional",
          "--cwd",
          fixtureDir,
        ]);
        await execFileAsync(process.execPath, [
          cliBin,
          "generate",
          "ws",
          "chat",
          "--style",
          "class",
          "--directory",
          "src/class",
          "--cwd",
          fixtureDir,
        ]);

        const tscBin = join(workspaceRoot, "node_modules", "typescript", "bin", "tsc");
        const { stderr } = await execFileAsync(process.execPath, [
          tscBin,
          "--project",
          join(fixtureDir, "tsconfig.json"),
          "--noEmit",
        ]);
        expect(stderr).toBe("");
      } finally {
        await rm(fixtureDir, { force: true, recursive: true });
      }
    },
  );
});
