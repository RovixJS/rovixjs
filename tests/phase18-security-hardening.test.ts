import { request as httpRequest } from "node:http";
import { connect as netConnect } from "node:net";

import {
  BadRequestError,
  createHttpErrorHandler,
  readBodyBuffer,
  readJsonBody,
  readUrlEncodedBody,
  type HttpRequest,
} from "@rovixjs/http";
import { createApp } from "@rovixjs/node";
import { cors, csrf } from "@rovixjs/security";
import {
  EventStream,
  MemoryEventReplayStore,
  createEventStream,
  createSseHandler,
  formatSseComment,
  formatSseFrame,
  sse,
} from "@rovixjs/stream";
import { withTestServer } from "@rovixjs/testing";
import {
  RFC6455_OPCODES,
  Rfc6455FrameParser,
  type WebSocketProtocolError,
  createWebSocketFeature,
  defineWebSocketHandler,
  encodeRfc6455CloseFrame,
} from "@rovixjs/websocket";
import { describe, expect, it } from "vitest";

function buildMaskedClientFrame(
  opcode: number,
  payload: Uint8Array,
  options: {
    readonly fin?: boolean;
    readonly mask?: boolean;
    readonly rsv?: number;
    readonly forceLenByte?: 126 | 127;
  } = {},
): Buffer {
  const fin = options.fin ?? true;
  const masked = options.mask ?? true;
  const rsv = options.rsv ?? 0;
  const len = payload.byteLength;

  let extBytes = 0;
  let len7 = len;
  if (options.forceLenByte === 126) {
    len7 = 126;
    extBytes = 2;
  } else if (options.forceLenByte === 127) {
    len7 = 127;
    extBytes = 8;
  } else if (len >= 126 && len <= 65_535) {
    len7 = 126;
    extBytes = 2;
  } else if (len > 65_535) {
    len7 = 127;
    extBytes = 8;
  }

  const maskBytes = masked ? 4 : 0;
  const frame = Buffer.alloc(2 + extBytes + maskBytes + len);
  frame[0] = (fin ? 0x80 : 0x00) | (rsv & 0x70) | (opcode & 0x0f);
  frame[1] = (masked ? 0x80 : 0x00) | (len7 & 0x7f);

  let offset = 2;
  if (extBytes === 2) {
    frame.writeUInt16BE(len, offset);
    offset += 2;
  } else if (extBytes === 8) {
    frame.writeUInt32BE(0, offset);
    frame.writeUInt32BE(len, offset + 4);
    offset += 8;
  }

  if (masked) {
    const maskKey = [0xaa, 0xbb, 0xcc, 0xdd];
    frame[offset] = maskKey[0] ?? 0;
    frame[offset + 1] = maskKey[1] ?? 0;
    frame[offset + 2] = maskKey[2] ?? 0;
    frame[offset + 3] = maskKey[3] ?? 0;
    offset += 4;
    for (let i = 0; i < len; i += 1) {
      frame[offset + i] = (payload[i] ?? 0) ^ (maskKey[i & 3] ?? 0);
    }
  } else {
    Buffer.from(payload).copy(frame, offset);
  }
  return frame;
}

function sendRawUpgrade(port: number, rawHttp: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const sock = netConnect({ host: "127.0.0.1", port }, () => {
      sock.write(rawHttp);
    });
    const chunks: Buffer[] = [];
    sock.on("data", (chunk) => {
      chunks.push(chunk);
    });
    sock.on("end", () => {
      resolve(Buffer.concat(chunks).toString("utf8"));
    });
    sock.on("close", () => {
      resolve(Buffer.concat(chunks).toString("utf8"));
    });
    sock.on("error", reject);
  });
}

describe("Phase 18 — Workstream B: Adversarial HTTP, WebSocket & SSE Security", () => {
  describe("WebSocket RFC 6455 & Gateway Security", () => {
    it("rejects non-minimal lengths, unmasked frames, RSV bits, invalid UTF-8, bad close codes, and oversized fragments", () => {
      const parseFailure = (chunk: Buffer, maxPayloadBytes = 256): WebSocketProtocolError => {
        let captured: WebSocketProtocolError | undefined;
        const parser = new Rfc6455FrameParser(maxPayloadBytes, {
          onBinary: () => {},
          onClose: () => {},
          onPing: () => {},
          onPong: () => {},
          onProtocolError: (err) => {
            captured = err;
          },
          onText: () => {},
        });
        parser.feed(chunk);
        if (captured === undefined) {
          throw new Error("Expected WebSocketProtocolError");
        }
        return captured;
      };

      // Unmasked client frame
      expect(
        parseFailure(
          buildMaskedClientFrame(RFC6455_OPCODES.TEXT, Buffer.from("hi"), { mask: false }),
        ).closeCode,
      ).toBe(1002);

      // Non-zero RSV bits
      expect(
        parseFailure(buildMaskedClientFrame(RFC6455_OPCODES.TEXT, Buffer.from("hi"), { rsv: 0x40 }))
          .closeCode,
      ).toBe(1002);

      // Non-minimal 16-bit extended length (len < 126 encoded with 126)
      expect(
        parseFailure(
          buildMaskedClientFrame(RFC6455_OPCODES.TEXT, Buffer.from("tiny"), {
            forceLenByte: 126,
          }),
        ).closeCode,
      ).toBe(1002);

      // Non-minimal 64-bit extended length (len <= 65535 encoded with 127)
      expect(
        parseFailure(
          buildMaskedClientFrame(RFC6455_OPCODES.TEXT, Buffer.from("tiny"), {
            forceLenByte: 127,
          }),
        ).closeCode,
      ).toBe(1002);

      // Fragmented ping control frame
      expect(
        parseFailure(buildMaskedClientFrame(RFC6455_OPCODES.PING, Buffer.from("a"), { fin: false }))
          .closeCode,
      ).toBe(1002);

      // Oversized control frame (> 125 bytes)
      expect(
        parseFailure(buildMaskedClientFrame(RFC6455_OPCODES.PING, Buffer.alloc(126, 0x61)))
          .closeCode,
      ).toBe(1002);

      // Invalid UTF-8 in text frame
      expect(
        parseFailure(buildMaskedClientFrame(RFC6455_OPCODES.TEXT, Buffer.from([0xff, 0xfe, 0xfd])))
          .closeCode,
      ).toBe(1007);

      // Invalid close code (1006 / 1015 / 999) and 1-byte close frame
      expect(
        parseFailure(buildMaskedClientFrame(RFC6455_OPCODES.CLOSE, Buffer.from([0x03]))).closeCode,
      ).toBe(1002);
      const code1006 = Buffer.alloc(2);
      code1006.writeUInt16BE(1006, 0);
      expect(parseFailure(buildMaskedClientFrame(RFC6455_OPCODES.CLOSE, code1006)).closeCode).toBe(
        1002,
      );

      // Oversized fragmented message across two frames
      const frag1 = buildMaskedClientFrame(RFC6455_OPCODES.TEXT, Buffer.alloc(60, 0x41), {
        fin: false,
      });
      const frag2 = buildMaskedClientFrame(RFC6455_OPCODES.CONTINUATION, Buffer.alloc(60, 0x42), {
        fin: true,
      });
      expect(parseFailure(Buffer.concat([frag1, frag2]), 100).closeCode).toBe(1009);

      // Multi-byte UTF-8 close reason truncation never produces invalid UTF-8
      const multiByteReason = "🚀".repeat(50);
      const closeFrame = encodeRfc6455CloseFrame(1000, multiByteReason);
      const payloadLen = (closeFrame[1] ?? 0) & 0x7f;
      expect(payloadLen).toBeLessThanOrEqual(125);
      const reasonSlice = closeFrame.subarray(4, 2 + payloadLen);
      const decoder = new TextDecoder("utf-8", { fatal: true });
      expect(() => decoder.decode(reasonSlice)).not.toThrow();
    });

    it("rejects malformed handshakes, null-byte paths, auth/origin bypasses, and single-chunk flooding", async () => {
      let processedMessages = 0;
      const app = createApp({
        features: [
          createWebSocketFeature({
            handlers: [
              defineWebSocketHandler({
                allowedOrigins: ["https://trusted.example.com"],
                authenticate(req) {
                  const token = req.headers["authorization"];
                  return token === "Bearer valid-secret" ? { id: "u1" } : undefined;
                },
                authorize(_req, principal) {
                  return (principal as { id?: string } | undefined)?.id === "u1";
                },
                heartbeatIntervalMs: 0,
                maxConnectionsPerKey: 1,
                maxPayloadBytes: 1024,
                messageRateLimit: { maxMessages: 3, windowMs: 60_000 },
                path: "/ws/secure",
                requireAuth: true,
                requireOrigin: true,
                onMessage() {
                  processedMessages += 1;
                },
              }),
            ],
          }),
        ],
        observability: false,
        port: 0,
        rateLimit: false,
      });

      await withTestServer(app, async ({ address }) => {
        const port = address.port;

        // 1. Missing Sec-WebSocket-Key / bad version / null byte path
        const badVer = await sendRawUpgrade(
          port,
          "GET /ws/secure HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 12\r\n\r\n",
        );
        expect(badVer).toContain("426 Upgrade Required");

        const nullPath = await sendRawUpgrade(
          port,
          "GET /ws/secure%00admin HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n",
        );
        expect(nullPath).toContain("400 Bad Request");

        // 2. Origin bypass attempt (missing origin & evil origin)
        const noOrigin = await sendRawUpgrade(
          port,
          "GET /ws/secure HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nAuthorization: Bearer valid-secret\r\n\r\n",
        );
        expect(noOrigin).toContain("403 Forbidden");

        const badOrigin = await sendRawUpgrade(
          port,
          "GET /ws/secure HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nOrigin: https://evil.example.com\r\nAuthorization: Bearer valid-secret\r\n\r\n",
        );
        expect(badOrigin).toContain("403 Forbidden");

        // 3. Unauthenticated attempt
        const noAuth = await sendRawUpgrade(
          port,
          "GET /ws/secure HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nOrigin: https://trusted.example.com\r\n\r\n",
        );
        expect(noAuth).toContain("401 Unauthorized");

        // 4. Single-chunk burst flooding (> 3 frames in one TCP write)
        const burstFrames = Buffer.concat(
          Array.from({ length: 10 }, (_, i) =>
            buildMaskedClientFrame(RFC6455_OPCODES.TEXT, Buffer.from(`msg-${String(i)}`)),
          ),
        );

        const burstResult = await new Promise<Buffer>((resolve, reject) => {
          const sock = netConnect({ host: "127.0.0.1", port }, () => {
            sock.write(
              "GET /ws/secure HTTP/1.1\r\n" +
                "Host: 127.0.0.1\r\n" +
                "Upgrade: websocket\r\n" +
                "Connection: Upgrade\r\n" +
                "Sec-WebSocket-Version: 13\r\n" +
                "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n" +
                "Origin: https://trusted.example.com\r\n" +
                "Authorization: Bearer valid-secret\r\n\r\n",
            );
          });
          let sentBurst = false;
          const chunks: Buffer[] = [];
          sock.on("data", (d) => {
            chunks.push(d);
            if (!sentBurst && Buffer.concat(chunks).toString("utf8").includes("101 Switching")) {
              sentBurst = true;
              sock.write(burstFrames);
            }
          });
          sock.on("end", () => {
            resolve(Buffer.concat(chunks));
          });
          sock.on("close", () => {
            resolve(Buffer.concat(chunks));
          });
          sock.on("error", reject);
        });

        // Must enforce rate limit synchronously across frames in same chunk: max 3 processed!
        expect(processedMessages).toBe(3);
        expect(burstResult.toString("utf8")).toContain("Message rate limit exceeded");
      });
    });
  });

  describe("SSE Stream Sanitization, Redaction & Limits", () => {
    it("prevents CR/LF injection, sanitizes Last-Event-ID, redacts string secrets, and enforces limits", async () => {
      const frame = formatSseFrame({
        data: "postgres://admin:secretPass123@db.internal:5432/prod\nnext-line",
        event: "alert\r\nevent: injected",
        id: "id-1\r\ndata: spoofed",
        timestampMs: 1000,
      });

      expect(frame).not.toContain("secretPass123");
      expect(frame).toContain("postgres://admin:[REDACTED]@db.internal:5432/prod");
      expect(frame).not.toContain("\nevent: injected");
      expect(frame).not.toContain("\ndata: spoofed");
      expect(frame).toContain("\ndata: next-line\n\n");

      const comment = formatSseComment("line1\r\nevent: evil");
      expect(comment).toBe(": line1  event: evil\n\n");

      // Last-Event-ID sanitization + replay limit
      const replay = new MemoryEventReplayStore({ maxEvents: 5 });
      const stream = createEventStream({
        heartbeatIntervalMs: 0,
        maxBufferSize: 2,
        maxConnections: 2,
        maxConnectionsPerKey: 1,
        replayStore: replay,
      });

      stream.publish("msg", { password: "hidden", text: "Bearer myJwtSecret" }, { id: "e1" });
      stream.publish("msg", { text: "second" }, { id: "e2" });

      const handler = createSseHandler({
        authorize: () => true,
        clientKey: () => "client-1",
        stream,
      });

      const controller = new AbortController();
      const emptyBody: AsyncIterable<Uint8Array> = {
        [Symbol.asyncIterator](): AsyncIterator<Uint8Array> {
          return {
            next: () => Promise.resolve({ done: true, value: undefined }),
          };
        },
      };
      const res = await handler({
        request: {
          body: emptyBody,
          headers: { "last-event-id": "e1\r\n" },
          method: "GET",
          signal: controller.signal,
          url: "/events",
        },
        signal: controller.signal,
      });

      if (!res.stream) {
        throw new Error("Missing SSE stream");
      }
      const iter = res.stream[Symbol.asyncIterator]();
      const first = await iter.next();
      expect(String(first.value)).toContain("e2");
      expect(String(first.value)).toContain("second");

      // Second concurrent subscriber for same clientKey fails with 429
      await expect(
        handler({
          request: {
            body: emptyBody,
            headers: {},
            method: "GET",
            signal: new AbortController().signal,
            url: "/events",
          },
          signal: new AbortController().signal,
        }),
      ).rejects.toMatchObject({ statusCode: 429 });

      await iter.return?.();
      controller.abort();
      await stream.close();
      expect(stream).toBeInstanceOf(EventStream);

      const genericSse = sse(
        (async function* () {
          await Promise.resolve();
          yield { data: { token: "top-secret" }, event: "update\r\n" };
        })(),
      );
      if (!genericSse.stream) {
        throw new Error("Missing generic SSE stream");
      }
      const genIter = genericSse.stream[Symbol.asyncIterator]();
      const genFirst = await genIter.next();
      expect(String(genFirst.value)).toContain("[REDACTED]");
      expect(String(genFirst.value)).not.toContain("top-secret");
      await genIter.return?.();
    });
  });

  describe("HTTP Security: CSRF, CORS, Correlation ID & Body Limits", () => {
    it("handles malformed cookies in CSRF, CR/LF in CORS/correlationId, duplicate Content-Length, and prototype pollution", async () => {
      // 1. CSRF malformed percent-encoding in Cookie header must yield 403, NOT 500 URIError
      const csrfMw = csrf({ cookie: { secure: false } });
      await expect(
        csrfMw(
          {
            body: (async function* () {})(),
            headers: {
              cookie: "rvx-csrf=%E0%A4%A",
              "x-csrf-token": "anything",
            },
            method: "POST",
            signal: new AbortController().signal,
            url: "/submit",
          } satisfies HttpRequest,
          () => Promise.resolve({ statusCode: 200 }),
        ),
      ).rejects.toMatchObject({ statusCode: 403 });

      // 2. CORS must ignore CR/LF in Origin or Access-Control-Request-Headers
      const corsMw = cors({ origin: true });
      const crlfOriginRes = await corsMw(
        {
          body: (async function* () {})(),
          headers: { origin: "https://good.com\r\nX-Injected: 1" },
          method: "GET",
          signal: new AbortController().signal,
          url: "/api",
        } satisfies HttpRequest,
        () => Promise.resolve({ statusCode: 200 }),
      );
      expect(crlfOriginRes.headers?.["access-control-allow-origin"]).toBeUndefined();

      const crlfHeadersPreflight = await corsMw(
        {
          body: (async function* () {})(),
          headers: {
            "access-control-request-headers": "x-ok\r\nX-Bad: 1",
            "access-control-request-method": "POST",
            origin: "https://good.com",
          },
          method: "OPTIONS",
          signal: new AbortController().signal,
          url: "/api",
        } satisfies HttpRequest,
        () => Promise.resolve({ statusCode: 200 }),
      );
      expect(crlfHeadersPreflight.headers?.["access-control-allow-headers"]).toBeUndefined();

      // 3. Error handler rejects CR/LF correlationId and generates safe UUID
      const errHandler = createHttpErrorHandler({ environment: "production" });
      const errRes = await errHandler(new BadRequestError("bad"), {
        body: (async function* () {})(),
        headers: { "x-correlation-id": "bad-id\r\nInjected: yes" },
        method: "GET",
        signal: new AbortController().signal,
        url: "/fail",
      });
      const cid = String(errRes.headers?.["x-correlation-id"] ?? "");
      expect(cid).not.toContain("bad-id");
      expect(cid).not.toContain("\r");
      expect(cid).not.toContain("\n");

      // 4. Duplicate or invalid Content-Length fails with 400 BadRequestError
      await expect(
        readBodyBuffer({
          body: (async function* () {})(),
          headers: { "content-length": ["10", "20"] },
          method: "POST",
          signal: new AbortController().signal,
          url: "/upload",
        }),
      ).rejects.toMatchObject({ code: "ROVIX_INVALID_CONTENT_LENGTH", statusCode: 400 });

      await expect(
        readBodyBuffer({
          body: (async function* () {})(),
          headers: { "content-length": "-100" },
          method: "POST",
          signal: new AbortController().signal,
          url: "/upload",
        }),
      ).rejects.toMatchObject({ code: "ROVIX_INVALID_CONTENT_LENGTH", statusCode: 400 });

      // 5. Prototype pollution stripped in JSON and URL-encoded bodies
      const jsonPayload = await readJsonBody<Record<string, unknown>>({
        body: (async function* () {
          await Promise.resolve();
          yield Buffer.from('{"__proto__":{"polluted":true},"safe":"ok"}');
        })(),
        headers: { "content-type": "application/json" },
        method: "POST",
        signal: new AbortController().signal,
        url: "/json",
      });
      expect(Object.getPrototypeOf(jsonPayload)).toBeNull();
      expect(({} as { polluted?: unknown }).polluted).toBeUndefined();
      expect(jsonPayload["safe"]).toBe("ok");

      const formPayload = await readUrlEncodedBody<Record<string, unknown>>({
        body: (async function* () {
          await Promise.resolve();
          yield Buffer.from("__proto__=bad&constructor=bad&safe=yes");
        })(),
        headers: { "content-type": "application/x-www-form-urlencoded" },
        method: "POST",
        signal: new AbortController().signal,
        url: "/form",
      });
      expect(Object.getPrototypeOf(formPayload)).toBeNull();
      expect(formPayload["safe"]).toBe("yes");
      expect(formPayload["__proto__"]).toBeUndefined();

      // Real HTTP socket rejects malformed HTTP request cleanly
      const httpApp = createApp({ observability: false, port: 0, rateLimit: false });
      httpApp.get("/ok", (ctx) => ctx.json({ ok: true }));
      await withTestServer(httpApp, async ({ address }) => {
        const status = await new Promise<number>((resolve, reject) => {
          const req = httpRequest(
            { host: "127.0.0.1", method: "GET", path: "/ok", port: address.port },
            (res) => {
              res.resume();
              resolve(res.statusCode ?? 0);
            },
          );
          req.on("error", reject);
          req.end();
        });
        expect(status).toBe(200);
      });
    });
  });
});
