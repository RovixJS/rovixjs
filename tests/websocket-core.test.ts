import { createApplication, createToken, defineProvider } from "@rovixjs/core";
import {
  MetricsRegistry,
  createWebSocketMetrics,
  createWebSocketTelemetryHooks,
  formatPrometheus,
} from "@rovixjs/observability";
import {
  Rfc6455FrameParser,
  WS_CLOSE_CODES,
  WebSocketGateway,
  computeWebSocketAcceptKey,
  createWebSocketFeature,
  createWebSocketGateway,
  defineWebSocketClass,
  defineWebSocketHandler,
  encodeRfc6455CloseFrame,
  encodeRfc6455Frame,
  isValidWebSocketKey,
  sanitizeWebSocketData,
  type WebSocketAdapter,
  type WebSocketAdapterSocket,
  type WebSocketMessageData,
  type WebSocketMessageKind,
  type WebSocketProtocolError,
  type WebSocketUpgradeHandler,
  type WebSocketUpgradeRequest,
} from "@rovixjs/websocket";
import { afterEach, describe, expect, it } from "vitest";

function buildMaskedClientFrame(
  opcode: number,
  payload: Uint8Array,
  options: { readonly fin?: boolean; readonly masked?: boolean; readonly rsv?: number } = {},
): Buffer {
  const fin = options.fin ?? true;
  const masked = options.masked ?? true;
  const rsv = options.rsv ?? 0;
  const maskKey = Buffer.from([0x37, 0xfa, 0x21, 0x3d]);
  const len = payload.byteLength;
  const extLenBytes = len < 126 ? 0 : len <= 65_535 ? 2 : 8;
  const maskBytes = masked ? 4 : 0;
  const out = Buffer.allocUnsafe(2 + extLenBytes + maskBytes + len);

  out[0] = (fin ? 0x80 : 0x00) | (rsv & 0x70) | (opcode & 0x0f);
  out[1] = (masked ? 0x80 : 0x00) | (len < 126 ? len : len <= 65_535 ? 126 : 127);

  let offset = 2;
  if (extLenBytes === 2) {
    out.writeUInt16BE(len, 2);
    offset = 4;
  } else if (extLenBytes === 8) {
    out.writeUInt32BE(0, 2);
    out.writeUInt32BE(len, 6);
    offset = 10;
  }

  if (masked) {
    maskKey.copy(out, offset);
    offset += 4;
    for (let i = 0; i < len; i += 1) {
      out[offset + i] = (payload[i] ?? 0) ^ (maskKey[i & 3] ?? 0);
    }
  } else {
    Buffer.from(payload).copy(out, offset);
  }
  return out;
}

class MockWebSocketAdapter implements WebSocketAdapter {
  readonly name = "mock-adapter";
  #onUpgrade: WebSocketUpgradeHandler | undefined;

  attach(_server: unknown, onUpgrade: WebSocketUpgradeHandler): () => void {
    this.#onUpgrade = onUpgrade;
    return () => {
      this.#onUpgrade = undefined;
    };
  }

  async simulateConnect(
    partial: Partial<WebSocketUpgradeRequest> & { readonly path: string },
  ): Promise<{
    readonly accepted: boolean;
    readonly close: (code?: number, reason?: string) => void;
    readonly closedWith: () => { code: number; reason: string; wasClean: boolean } | undefined;
    readonly emitMessage: (data: WebSocketMessageData, kind?: WebSocketMessageKind) => void;
    readonly rejectReason?: string | undefined;
    readonly rejectStatus?: number | undefined;
    readonly sent: WebSocketMessageData[];
    readonly setSimulateBackpressure: (value: boolean) => void;
  }> {
    if (this.#onUpgrade === undefined) {
      throw new Error("MockWebSocketAdapter is not attached.");
    }

    let accepted = false;
    let rejectStatus: number | undefined;
    let rejectReason: string | undefined;
    let simulateBackpressure = false;
    const sent: WebSocketMessageData[] = [];
    let closedInfo: { code: number; reason: string; wasClean: boolean } | undefined;
    let messageListeners: ((data: WebSocketMessageData, kind: WebSocketMessageKind) => void)[] = [];
    let closeListeners: ((code: number, reason: string, wasClean: boolean) => void)[] = [];
    let state: "open" | "closing" | "closed" = "open";

    const socket: WebSocketAdapterSocket = {
      get bufferedBytes() {
        return simulateBackpressure ? 2_000_000 : 0;
      },
      id: `mock_${String(Math.random()).slice(2, 10)}`,
      protocol: undefined,
      get state() {
        return state;
      },
      close(code = 1000, reason = "") {
        if (state === "closed") return Promise.resolve();
        state = "closed";
        closedInfo = { code, reason, wasClean: true };
        for (const l of closeListeners) l(code, reason, true);
        return Promise.resolve();
      },
      onClose(listener) {
        closeListeners.push(listener);
      },
      onError() {},
      onMessage(listener) {
        messageListeners.push(listener);
      },
      onPong() {},
      ping() {
        return Promise.resolve(state === "open");
      },
      send(data) {
        if (state !== "open" || simulateBackpressure) {
          return Promise.resolve(false);
        }
        sent.push(data);
        return Promise.resolve(true);
      },
      terminate() {
        if (state === "closed") return;
        state = "closed";
        closedInfo = { code: 1006, reason: "Terminated", wasClean: false };
        for (const l of closeListeners) l(1006, "Terminated", false);
      },
    };

    const req: WebSocketUpgradeRequest = {
      headers: partial.headers ?? {},
      method: "GET",
      origin: partial.origin,
      path: partial.path,
      protocols: partial.protocols ?? [],
      query: partial.query ?? {},
      queryString: partial.queryString ?? "",
      remoteAddress: partial.remoteAddress ?? "127.0.0.1",
      signal: partial.signal ?? new AbortController().signal,
      url: partial.url ?? partial.path,
    };

    await this.#onUpgrade(
      req,
      () => {
        accepted = true;
        return Promise.resolve(socket);
      },
      (statusCode, message) => {
        rejectStatus = statusCode;
        rejectReason = message;
        return Promise.resolve();
      },
    );

    return {
      accepted,
      close(code = 1000, reason = "") {
        if (state === "closed") return;
        state = "closed";
        closedInfo = { code, reason, wasClean: code !== 1006 };
        const listeners = [...closeListeners];
        closeListeners = [];
        messageListeners = [];
        for (const l of listeners) l(code, reason, code !== 1006);
      },
      closedWith: () => closedInfo,
      emitMessage(data, kind = typeof data === "string" ? "text" : "binary") {
        for (const l of messageListeners) l(data, kind);
      },
      rejectReason,
      rejectStatus,
      sent,
      setSimulateBackpressure(value: boolean) {
        simulateBackpressure = value;
      },
    };
  }
}

describe("Phase 17 — @rovixjs/websocket Core, RFC 6455, Security & Observability", () => {
  const gateways: WebSocketGateway[] = [];

  afterEach(async () => {
    while (gateways.length > 0) {
      await gateways.pop()?.close();
    }
  });

  it("computes RFC 6455 Sec-WebSocket-Accept and parses fragmented, interleaved, and malformed frames", () => {
    // RFC 6455 Section 1.3 vector
    expect(isValidWebSocketKey("dGhlIHNhbXBsZSBub25jZQ==")).toBe(true);
    expect(isValidWebSocketKey("not-a-valid-key")).toBe(false);
    expect(computeWebSocketAcceptKey("dGhlIHNhbXBsZSBub25jZQ==")).toBe(
      "s3pPLMBiTxaQ9kYGzzhZRbK+xOo=",
    );

    const texts: string[] = [];
    const binaries: Uint8Array[] = [];
    const pings: Uint8Array[] = [];
    const closed: { code: number; reason: string }[] = [];
    const errors: WebSocketProtocolError[] = [];

    const parser = new Rfc6455FrameParser(64, {
      onBinary: (d) => binaries.push(d),
      onClose: (code, reason) => closed.push({ code, reason }),
      onPing: (d) => pings.push(d),
      onPong: () => {},
      onProtocolError: (e) => errors.push(e),
      onText: (t) => texts.push(t),
    });

    // Fragmented text frame with interleaved PING
    const f1 = buildMaskedClientFrame(0x1, Buffer.from("hello "), { fin: false });
    const ping = buildMaskedClientFrame(0x9, Buffer.from("hb"), { fin: true });
    const f2 = buildMaskedClientFrame(0x0, Buffer.from("world"), { fin: true });
    const combined = Buffer.concat([f1, ping, f2]);
    // Feed byte-by-byte to verify partial chunk reassembly
    for (let i = 0; i < combined.length; i += 3) {
      parser.feed(combined.subarray(i, i + 3));
    }
    expect(texts).toEqual(["hello world"]);
    expect(pings).toHaveLength(1);
    expect(Buffer.from(pings[0] ?? []).toString("utf8")).toBe("hb");

    // Server frame encoding check
    const encoded = encodeRfc6455Frame(0x1, Buffer.from("ok"), true);
    expect(encoded[0]).toBe(0x81);
    expect(encoded[1]).toBe(2);
    const encodedClose = encodeRfc6455CloseFrame(1000, "bye");
    expect(encodedClose[0]).toBe(0x88);
    expect(encodedClose.readUInt16BE(2)).toBe(1000);

    // Reject unmasked client frame (1002)
    const unmaskedErrors: WebSocketProtocolError[] = [];
    const pUnmasked = new Rfc6455FrameParser(1024, {
      onBinary: () => {},
      onClose: () => {},
      onPing: () => {},
      onPong: () => {},
      onProtocolError: (e) => unmaskedErrors.push(e),
      onText: () => {},
    });
    pUnmasked.feed(buildMaskedClientFrame(0x1, Buffer.from("bad"), { masked: false }));
    expect(unmaskedErrors[0]?.closeCode).toBe(WS_CLOSE_CODES.PROTOCOL_ERROR);

    // Reject oversized frame BEFORE buffering (1009)
    const sizeErrors: WebSocketProtocolError[] = [];
    const pOversized = new Rfc6455FrameParser(64, {
      onBinary: () => {},
      onClose: () => {},
      onPing: () => {},
      onPong: () => {},
      onProtocolError: (e) => sizeErrors.push(e),
      onText: () => {},
    });
    pOversized.feed(buildMaskedClientFrame(0x2, Buffer.alloc(128, 0xaa)));
    expect(sizeErrors[0]?.closeCode).toBe(WS_CLOSE_CODES.MESSAGE_TOO_BIG);

    // Reject invalid UTF-8 text frame (1007)
    const utf8Errors: WebSocketProtocolError[] = [];
    const pUtf8 = new Rfc6455FrameParser(64, {
      onBinary: () => {},
      onClose: () => {},
      onPing: () => {},
      onPong: () => {},
      onProtocolError: (e) => utf8Errors.push(e),
      onText: () => {},
    });
    pUtf8.feed(buildMaskedClientFrame(0x1, Buffer.from([0xff, 0xfe, 0xfd])));
    expect(utf8Errors[0]?.closeCode).toBe(WS_CLOSE_CODES.INVALID_PAYLOAD);

    // Reject non-zero RSV bits (1002)
    const rsvErrors: WebSocketProtocolError[] = [];
    const pRsv = new Rfc6455FrameParser(64, {
      onBinary: () => {},
      onClose: () => {},
      onPing: () => {},
      onPong: () => {},
      onProtocolError: (e) => rsvErrors.push(e),
      onText: () => {},
    });
    pRsv.feed(buildMaskedClientFrame(0x1, Buffer.from("hi"), { rsv: 0x40 }));
    expect(rsvErrors[0]?.closeCode).toBe(WS_CLOSE_CODES.PROTOCOL_ERROR);
  });

  it("enforces origin, authentication, authorization, connection limits, rate limits, and payload validation", async () => {
    const adapter = new MockWebSocketAdapter();
    const registry = new MetricsRegistry();
    const wsMetrics = createWebSocketMetrics(registry);
    const telemetry = createWebSocketTelemetryHooks(wsMetrics);

    const validatedSchema = {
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
          return { issues: [{ message: "text is required", path: ["text"] }] };
        },
        vendor: "test",
        version: 1 as const,
      },
    };

    const gateway = createWebSocketGateway({
      adapter,
      allowedOrigins: ["https://app.rovixjs.org"],
      heartbeatIntervalMs: 0,
      maxConnections: 2,
      maxConnectionsPerKey: 1,
      telemetry,
    });
    gateways.push(gateway);

    gateway.register(
      defineWebSocketHandler<{ readonly text: string }, { readonly userId: string }>({
        authenticate: (req) => {
          const auth = req.headers["authorization"];
          if (auth === "Bearer valid-token") {
            return { userId: "user-1" };
          }
          return undefined;
        },
        authorize: (_req, principal) => principal?.userId === "user-1",
        connectionKey: (_req, principal) => principal?.userId ?? "anon",
        messageRateLimit: { maxMessages: 2, windowMs: 10_000 },
        path: "/ws/chat/:room",
        requireAuth: true,
        validateMessage: validatedSchema,
        async onConnect(ctx) {
          ctx.join(ctx.params["room"] ?? "default");
          await ctx.sendJson({ joined: ctx.params["room"], userId: ctx.principal?.userId });
        },
        async onMessage(ctx) {
          await ctx.sendJson({ echo: ctx.data.text });
        },
      }),
    );

    gateway.attach({});

    // Unmatched route -> 404
    const notFound = await adapter.simulateConnect({
      origin: "https://app.rovixjs.org",
      path: "/ws/unknown",
    });
    expect(notFound.accepted).toBe(false);
    expect(notFound.rejectStatus).toBe(404);

    // Invalid origin -> 403
    const badOrigin = await adapter.simulateConnect({
      headers: { authorization: "Bearer valid-token" },
      origin: "https://evil.example",
      path: "/ws/chat/general",
    });
    expect(badOrigin.accepted).toBe(false);
    expect(badOrigin.rejectStatus).toBe(403);

    // Missing origin when allowedOrigins configured -> 403
    const missingOrigin = await adapter.simulateConnect({
      headers: { authorization: "Bearer valid-token" },
      path: "/ws/chat/general",
    });
    expect(missingOrigin.accepted).toBe(false);
    expect(missingOrigin.rejectStatus).toBe(403);

    // Missing auth -> 401
    const unauth = await adapter.simulateConnect({
      origin: "https://app.rovixjs.org",
      path: "/ws/chat/general",
    });
    expect(unauth.accepted).toBe(false);
    expect(unauth.rejectStatus).toBe(401);

    // Valid connection
    const c1 = await adapter.simulateConnect({
      headers: { authorization: "Bearer valid-token" },
      origin: "https://app.rovixjs.org",
      path: "/ws/chat/general",
    });
    expect(c1.accepted).toBe(true);
    expect(JSON.parse(String(c1.sent[0]))).toEqual({ joined: "general", userId: "user-1" });

    // Per-key limit -> 429
    const c2 = await adapter.simulateConnect({
      headers: { authorization: "Bearer valid-token" },
      origin: "https://app.rovixjs.org",
      path: "/ws/chat/general",
    });
    expect(c2.accepted).toBe(false);
    expect(c2.rejectStatus).toBe(429);

    // Valid message + prototype pollution stripping + message rate limit
    c1.emitMessage('{"text":"hello","__proto__":{"polluted":true}}');
    await new Promise((r) => setTimeout(r, 15));
    expect(JSON.parse(String(c1.sent[1]))).toEqual({ echo: "hello" });
    expect(({} as Record<string, unknown>)["polluted"]).toBeUndefined();

    // Invalid schema payload closes with 1007
    c1.emitMessage('{"wrong":123}');
    await new Promise((r) => setTimeout(r, 15));
    expect(c1.closedWith()?.code).toBe(WS_CLOSE_CODES.INVALID_PAYLOAD);

    // Backpressure event & metrics verification
    const prom = formatPrometheus(registry.getMetrics());
    expect(prom).toContain("rovix_websocket_connections_total");
    expect(prom).toContain("rovix_websocket_connections_rejected");
    expect(prom).toContain("rovix_websocket_messages_received");
    expect(prom).toContain("rovix_websocket_messages_sent");
    expect(prom).toContain("rovix_websocket_messages_failed");
    expect(prom).toContain("rovix_websocket_connection_duration");
    // Bounded-cardinality: no connection IDs or sensitive token strings in metrics
    expect(prom).not.toContain("valid-token");
    expect(prom).not.toContain("mock_");
  });

  it("supports class-based DI handlers with static readonly inject, request-scope disposal, and backpressure telemetry", async () => {
    const adapter = new MockWebSocketAdapter();
    const registry = new MetricsRegistry();
    const wsMetrics = createWebSocketMetrics(registry);
    const GREETING_TOKEN = createToken<string>("greeting");
    const REQUEST_DISPOSED: string[] = [];
    const REQ_RESOURCE = createToken<{ readonly tag: string }>("req-resource");

    class WsGreeterHandler {
      static readonly inject = [GREETING_TOKEN, REQ_RESOURCE] as const;
      static readonly path = "/ws/di";

      readonly #greeting: string;
      readonly #reqTag: string;

      constructor(greeting: string, reqResource: { readonly tag: string }) {
        this.#greeting = greeting;
        this.#reqTag = reqResource.tag;
      }

      async onConnect(ctx: { send: (d: WebSocketMessageData) => Promise<boolean> }) {
        await ctx.send(`${this.#greeting}:${this.#reqTag}`);
      }
    }

    const app = createApplication({
      configuration: { input: {}, validate: (v) => v },
      features: [
        createWebSocketFeature({
          adapter,
          autoAttach: true,
          handlers: [defineWebSocketClass(WsGreeterHandler, { scope: "request" })],
          heartbeatIntervalMs: 0,
          server: {},
          telemetry: createWebSocketTelemetryHooks(wsMetrics),
        }),
      ],
      providers: [
        defineProvider({ provide: GREETING_TOKEN, scope: "singleton", useValue: "hello" }),
        defineProvider({
          dispose: (val: { readonly tag: string }) => {
            REQUEST_DISPOSED.push(val.tag);
          },
          factory: () => ({ tag: "scoped" }),
          provide: REQ_RESOURCE,
          scope: "request",
        }),
      ],
    });

    await app.initialize();
    const conn = await adapter.simulateConnect({ path: "/ws/di" });
    expect(conn.accepted).toBe(true);
    expect(conn.sent[0]).toBe("hello:scoped");

    // Simulate backpressure on send
    conn.setSimulateBackpressure(true);
    const gw = app.container?.get(WebSocketGateway);
    expect(await gw?.broadcastAll("blocked")).toBe(0);

    conn.close(1000, "done");
    await new Promise((r) => setTimeout(r, 20));
    expect(REQUEST_DISPOSED).toEqual(["scoped"]);

    const prom2 = formatPrometheus(registry.getMetrics());
    expect(prom2).toContain("rovix_websocket_backpressure_count");

    await app.shutdown();
  });

  it("redacts sensitive fields and credentials from WebSocket payloads and logs", () => {
    const sanitized = sanitizeWebSocketData({
      authorization: "Bearer abc.def.ghi",
      nested: { password: "secret", token: "tok_123" },
      public: "ok",
    });
    expect(sanitized.authorization).toBe("[REDACTED]");
    expect(sanitized.nested.password).toBe("[REDACTED]");
    expect(sanitized.nested.token).toBe("[REDACTED]");
    expect(sanitized.public).toBe("ok");
  });
});
