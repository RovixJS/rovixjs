import { randomUUID } from "node:crypto";

import { parseQueryString, type HttpRequestHeaderValue } from "@rovixjs/http";

import { WebSocketBackpressureError, WebSocketConfigurationError } from "./errors.js";
import {
  computeWebSocketAcceptKey,
  encodeRfc6455CloseFrame,
  encodeRfc6455Frame,
  isValidCloseCode,
  isValidProtocolToken,
  isValidWebSocketKey,
  parseRequestedProtocols,
  RFC6455_OPCODES,
  Rfc6455FrameParser,
} from "./rfc6455.js";

import type {
  WebSocketAcceptOptions,
  WebSocketAdapter,
  WebSocketAdapterSocket,
  WebSocketBackpressurePolicy,
  WebSocketConnectionState,
  WebSocketMessageData,
  WebSocketMessageKind,
  WebSocketUpgradeHandler,
  WebSocketUpgradeRequest,
} from "./contracts.js";
import type { IncomingHttpHeaders, IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";

const DEFAULT_MAX_PAYLOAD_BYTES = 262_144; // 256 KiB
const DEFAULT_MAX_BUFFERED_BYTES = 1_048_576; // 1 MiB
const DEFAULT_CLOSE_TIMEOUT_MS = 2_000;

const HTTP_STATUS_TEXT: Record<number, string> = {
  400: "Bad Request",
  401: "Unauthorized",
  403: "Forbidden",
  404: "Not Found",
  408: "Request Timeout",
  426: "Upgrade Required",
  429: "Too Many Requests",
  500: "Internal Server Error",
  503: "Service Unavailable",
};

interface UpgradeEmitter {
  off?(event: string, listener: (...args: never[]) => void): unknown;
  on(event: string, listener: (...args: never[]) => void): unknown;
  removeListener?(event: string, listener: (...args: never[]) => void): unknown;
}

function resolveUpgradeTarget(server: unknown): UpgradeEmitter {
  if (server !== null && typeof server === "object") {
    const candidate = server as {
      readonly nativeServer?: unknown;
      readonly server?: unknown;
      readonly on?: unknown;
    };
    if (candidate.nativeServer !== undefined) {
      return resolveUpgradeTarget(candidate.nativeServer);
    }
    if (
      candidate.server !== undefined &&
      candidate.server !== server &&
      typeof (candidate.server as { nativeServer?: unknown; on?: unknown }) === "object"
    ) {
      return resolveUpgradeTarget(candidate.server);
    }
    if (typeof candidate.on === "function") {
      return server as UpgradeEmitter;
    }
  }
  throw new WebSocketConfigurationError(
    "WebSocket adapter target must be a Node.js HTTP server or expose `nativeServer`.",
  );
}

function copyHeaders(
  source: IncomingHttpHeaders,
): Readonly<Record<string, HttpRequestHeaderValue>> {
  const out = Object.create(null) as Record<string, HttpRequestHeaderValue>;
  for (const name of Object.keys(source)) {
    const val = source[name];
    out[name.toLowerCase()] =
      typeof val === "string" || val === undefined ? val : Object.freeze([...val]);
  }
  return Object.freeze(out);
}

function headerAsString(value: HttpRequestHeaderValue): string | undefined {
  if (typeof value === "string") {
    return value;
  }
  if (Array.isArray(value) && typeof value[0] === "string") {
    return value.join(", ");
  }
  return undefined;
}

function hasConnectionUpgradeToken(connectionHeader: string | undefined): boolean {
  if (connectionHeader === undefined) {
    return false;
  }
  const tokens = connectionHeader.split(",");
  for (const token of tokens) {
    if (token.trim().toLowerCase() === "upgrade") {
      return true;
    }
  }
  return false;
}

function writeHttpRejection(
  socket: Duplex,
  statusCode: number,
  message: string,
  extraHeaders?: Readonly<Record<string, string>>,
): void {
  if (socket.destroyed || !socket.writable) {
    socket.destroy();
    return;
  }
  const reasonPhrase = HTTP_STATUS_TEXT[statusCode] ?? "Bad Request";
  const body = message;
  const lines = [
    `HTTP/1.1 ${String(statusCode)} ${reasonPhrase}`,
    "Connection: close",
    "Content-Type: text/plain; charset=utf-8",
    `Content-Length: ${String(Buffer.byteLength(body, "utf8"))}`,
  ];
  if (extraHeaders !== undefined) {
    for (const [k, v] of Object.entries(extraHeaders)) {
      if (k.includes("\r") || k.includes("\n") || v.includes("\r") || v.includes("\n")) {
        continue;
      }
      lines.push(`${k}: ${v}`);
    }
  }
  lines.push("", body);
  try {
    socket.end(lines.join("\r\n"));
  } catch {
    socket.destroy();
  }
}

export interface NodeWebSocketAdapterOptions {
  readonly backpressurePolicy?: WebSocketBackpressurePolicy | undefined;
  readonly closeHandshakeTimeoutMs?: number | undefined;
  readonly maxBufferedBytes?: number | undefined;
  readonly maxPayloadBytes?: number | undefined;
}

class NodeWebSocketSocket implements WebSocketAdapterSocket {
  readonly id: string;
  readonly protocol: string | undefined;

  readonly #backpressurePolicy: WebSocketBackpressurePolicy;
  readonly #closeTimeoutMs: number;
  readonly #maxBufferedBytes: number;
  readonly #parser: Rfc6455FrameParser;
  readonly #socket: Duplex;

  #closeFrameReceived = false;
  #closeFrameSent = false;
  #closeListeners: ((code: number, reason: string, wasClean: boolean) => void)[] = [];
  #closePromise: Promise<void> | undefined;
  #errorListeners: ((error: unknown) => void)[] = [];
  #messageListeners: ((data: WebSocketMessageData, kind: WebSocketMessageKind) => void)[] = [];
  #pongListeners: ((data: Uint8Array) => void)[] = [];
  #state: WebSocketConnectionState = "open";

  readonly #onDataBound: (chunk: Buffer) => void;
  readonly #onErrorBound: (err: Error) => void;
  readonly #onCloseBound: () => void;
  readonly #onEndBound: () => void;

  constructor(options: {
    readonly backpressurePolicy: WebSocketBackpressurePolicy;
    readonly closeTimeoutMs: number;
    readonly head: Buffer;
    readonly maxBufferedBytes: number;
    readonly maxPayloadBytes: number;
    readonly protocol: string | undefined;
    readonly socket: Duplex;
  }) {
    this.id = `ws_${randomUUID()}`;
    this.protocol = options.protocol;
    this.#socket = options.socket;
    this.#maxBufferedBytes = options.maxBufferedBytes;
    this.#backpressurePolicy = options.backpressurePolicy;
    this.#closeTimeoutMs = options.closeTimeoutMs;

    this.#parser = new Rfc6455FrameParser(options.maxPayloadBytes, {
      onBinary: (data) => {
        if (this.#state !== "open") {
          return;
        }
        for (const listener of this.#messageListeners) {
          listener(data, "binary");
        }
      },
      onClose: (code, reason) => {
        this.#closeFrameReceived = true;
        const normalizedCode = code === 1005 ? 1000 : code;
        if (!this.#closeFrameSent && !this.#socket.destroyed && this.#socket.writable) {
          this.#closeFrameSent = true;
          try {
            this.#socket.write(encodeRfc6455CloseFrame(normalizedCode, reason));
          } catch {
            // Ignore write errors during peer close
          }
        }
        this.#finalizeClose(code, reason, true);
        if (!this.#socket.destroyed) {
          this.#socket.end();
        }
      },
      onPing: (data) => {
        if (this.#state === "open" && !this.#socket.destroyed && this.#socket.writable) {
          try {
            this.#socket.write(encodeRfc6455Frame(RFC6455_OPCODES.PONG, data, true));
          } catch {
            // Ignore pong write error on closing socket
          }
        }
      },
      onPong: (data) => {
        for (const listener of this.#pongListeners) {
          listener(data);
        }
      },
      onProtocolError: (err) => {
        this.#emitError(err);
        if (!this.#closeFrameSent && !this.#socket.destroyed && this.#socket.writable) {
          this.#closeFrameSent = true;
          try {
            this.#socket.write(encodeRfc6455CloseFrame(err.closeCode, err.message));
          } catch {
            // Ignore write error on protocol abort
          }
        }
        this.#finalizeClose(err.closeCode, err.message, false);
        this.#socket.destroy();
      },
      onText: (data) => {
        if (this.#state !== "open") {
          return;
        }
        for (const listener of this.#messageListeners) {
          listener(data, "text");
        }
      },
    });

    this.#onDataBound = (chunk: Buffer): void => {
      this.#parser.feed(chunk);
    };
    this.#onErrorBound = (err: Error): void => {
      this.#emitError(err);
      this.#finalizeClose(1006, "Socket error", false);
    };
    this.#onEndBound = (): void => {
      if (!this.#closeFrameReceived) {
        this.#finalizeClose(1006, "Abnormal closure", false);
      }
    };
    this.#onCloseBound = (): void => {
      this.#finalizeClose(
        this.#closeFrameReceived || this.#closeFrameSent ? 1000 : 1006,
        this.#closeFrameReceived || this.#closeFrameSent ? "" : "Abnormal closure",
        this.#closeFrameReceived,
      );
    };

    this.#socket.on("data", this.#onDataBound);
    this.#socket.on("error", this.#onErrorBound);
    this.#socket.on("end", this.#onEndBound);
    this.#socket.on("close", this.#onCloseBound);

    if (options.head.length > 0) {
      queueMicrotask(() => {
        if (this.#state === "open") {
          this.#parser.feed(options.head);
        }
      });
    }
    queueMicrotask(() => {
      if (!this.#socket.destroyed) {
        this.#socket.resume();
      }
    });
  }

  get bufferedBytes(): number {
    return this.#socket.writableLength;
  }

  get state(): WebSocketConnectionState {
    return this.#state;
  }

  onClose(listener: (code: number, reason: string, wasClean: boolean) => void): void {
    this.#closeListeners.push(listener);
  }

  onError(listener: (error: unknown) => void): void {
    this.#errorListeners.push(listener);
  }

  onMessage(listener: (data: WebSocketMessageData, kind: WebSocketMessageKind) => void): void {
    this.#messageListeners.push(listener);
  }

  onPong(listener: (data: Uint8Array) => void): void {
    this.#pongListeners.push(listener);
  }

  #isSocketWritable(): boolean {
    return this.#state === "open" && !this.#socket.destroyed && this.#socket.writable;
  }

  async send(data: WebSocketMessageData): Promise<boolean> {
    if (!this.#isSocketWritable()) {
      return false;
    }

    const isText = typeof data === "string";
    const payload = isText ? Buffer.from(data, "utf8") : data;
    const frame = encodeRfc6455Frame(
      isText ? RFC6455_OPCODES.TEXT : RFC6455_OPCODES.BINARY,
      payload,
      true,
    );

    if (this.#socket.writableLength + frame.byteLength > this.#maxBufferedBytes) {
      if (this.#backpressurePolicy === "drop") {
        return false;
      }
      if (this.#backpressurePolicy === "close-slow") {
        const err = new WebSocketBackpressureError(
          "WebSocket send buffer exceeded maxBufferedBytes.",
          1008,
        );
        this.#emitError(err);
        await this.close(1008, "Slow consumer");
        return false;
      }
      // "wait"
      const drained = await this.#waitForDrain();
      if (!drained || !this.#isSocketWritable()) {
        return false;
      }
    }

    const ok = this.#socket.write(frame);
    if (!ok && this.#backpressurePolicy === "wait") {
      await this.#waitForDrain();
    }
    return true;
  }

  ping(data: Uint8Array = new Uint8Array(0)): Promise<boolean> {
    if (!this.#isSocketWritable()) {
      return Promise.resolve(false);
    }
    const bounded = data.byteLength > 125 ? data.subarray(0, 125) : data;
    const frame = encodeRfc6455Frame(RFC6455_OPCODES.PING, bounded, true);
    this.#socket.write(frame);
    return Promise.resolve(true);
  }

  close(code = 1000, reason = ""): Promise<void> {
    if (this.#closePromise !== undefined) {
      return this.#closePromise;
    }
    if (this.#state === "closed") {
      this.#closePromise = Promise.resolve();
      return this.#closePromise;
    }

    this.#state = "closing";
    const safeCode = isValidCloseCode(code) ? code : 1000;
    this.#closePromise = new Promise<void>((resolve) => {
      let settled = false;
      const done = (): void => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(timer);
        this.#finalizeClose(safeCode, reason, true);
        if (!this.#socket.destroyed) {
          this.#socket.destroy();
        }
        resolve();
      };

      const timer = setTimeout(done, this.#closeTimeoutMs);
      if (typeof timer.unref === "function") {
        timer.unref();
      }

      if (!this.#closeFrameSent && !this.#socket.destroyed && this.#socket.writable) {
        this.#closeFrameSent = true;
        try {
          this.#socket.write(encodeRfc6455CloseFrame(safeCode, reason), () => {
            if (!this.#socket.destroyed) {
              this.#socket.end(done);
            } else {
              done();
            }
          });
        } catch {
          done();
        }
      } else {
        done();
      }
    });
    return this.#closePromise;
  }

  terminate(): void {
    this.#finalizeClose(1006, "Connection terminated", false);
    if (!this.#socket.destroyed) {
      this.#socket.destroy();
    }
  }

  #waitForDrain(): Promise<boolean> {
    if (this.#state !== "open" || this.#socket.destroyed || !this.#socket.writable) {
      return Promise.resolve(false);
    }
    return new Promise<boolean>((resolve) => {
      const cleanup = (): void => {
        this.#socket.off("drain", onDrain);
        this.#socket.off("close", onStop);
        this.#socket.off("error", onStop);
      };
      const onDrain = (): void => {
        cleanup();
        resolve(true);
      };
      const onStop = (): void => {
        cleanup();
        resolve(false);
      };
      this.#socket.once("drain", onDrain);
      this.#socket.once("close", onStop);
      this.#socket.once("error", onStop);
    });
  }

  #emitError(error: unknown): void {
    for (const listener of this.#errorListeners) {
      try {
        listener(error);
      } catch {
        // Error observer failures must not crash transport
      }
    }
  }

  #finalizeClose(code: number, reason: string, wasClean: boolean): void {
    if (this.#state === "closed") {
      return;
    }
    this.#state = "closed";
    this.#socket.off("data", this.#onDataBound);
    this.#socket.off("error", this.#onErrorBound);
    this.#socket.off("end", this.#onEndBound);
    this.#socket.off("close", this.#onCloseBound);

    const listeners = this.#closeListeners;
    this.#closeListeners = [];
    this.#messageListeners = [];
    this.#errorListeners = [];
    this.#pongListeners = [];

    for (const listener of listeners) {
      try {
        listener(code, reason, wasClean);
      } catch {
        // Ignore user close hook failures during socket teardown
      }
    }
  }
}

/**
 * Zero-dependency Node.js RFC 6455 {@link WebSocketAdapter} attaching cleanly to
 * `node:http.Server` (or `NodeHttpServerAdapter`) `upgrade` events.
 */
export class NodeWebSocketAdapter implements WebSocketAdapter {
  readonly name = "node-rfc6455";

  readonly #activeSockets = new Set<NodeWebSocketSocket>();
  readonly #backpressurePolicy: WebSocketBackpressurePolicy;
  readonly #closeHandshakeTimeoutMs: number;
  readonly #maxBufferedBytes: number;
  readonly #maxPayloadBytes: number;

  constructor(options: NodeWebSocketAdapterOptions = {}) {
    this.#maxPayloadBytes = Math.max(
      64,
      Math.trunc(options.maxPayloadBytes ?? DEFAULT_MAX_PAYLOAD_BYTES),
    );
    this.#maxBufferedBytes = Math.max(
      1024,
      Math.trunc(options.maxBufferedBytes ?? DEFAULT_MAX_BUFFERED_BYTES),
    );
    this.#backpressurePolicy = options.backpressurePolicy ?? "close-slow";
    this.#closeHandshakeTimeoutMs = Math.max(
      100,
      Math.trunc(options.closeHandshakeTimeoutMs ?? DEFAULT_CLOSE_TIMEOUT_MS),
    );
  }

  attach(server: unknown, onUpgrade: WebSocketUpgradeHandler): () => void {
    const emitter = resolveUpgradeTarget(server);

    const handleUpgrade = (req: IncomingMessage, socket: Duplex, head: Buffer): void => {
      socket.pause();

      const headers = copyHeaders(req.headers);
      if ((req.method ?? "").toUpperCase() !== "GET") {
        writeHttpRejection(socket, 405, "WebSocket upgrade requires GET method.");
        return;
      }

      const upgradeHeader = headerAsString(headers["upgrade"]);
      if (upgradeHeader === undefined || upgradeHeader.trim().toLowerCase() !== "websocket") {
        writeHttpRejection(socket, 400, "Missing or invalid Upgrade: websocket header.");
        return;
      }

      const connectionHeader = headerAsString(headers["connection"]);
      if (!hasConnectionUpgradeToken(connectionHeader)) {
        writeHttpRejection(socket, 400, "Missing Connection: Upgrade header.");
        return;
      }

      const versionHeader = headerAsString(headers["sec-websocket-version"]);
      if (versionHeader?.trim() !== "13") {
        writeHttpRejection(socket, 426, "Unsupported Sec-WebSocket-Version; version 13 required.", {
          "Sec-WebSocket-Version": "13",
        });
        return;
      }

      const keyHeader = headerAsString(headers["sec-websocket-key"])?.trim();
      if (keyHeader === undefined || !isValidWebSocketKey(keyHeader)) {
        writeHttpRejection(socket, 400, "Invalid Sec-WebSocket-Key header.");
        return;
      }

      const rawUrl = req.url ?? "/";
      const queryIndex = rawUrl.indexOf("?");
      const rawPath = queryIndex === -1 ? rawUrl : rawUrl.slice(0, queryIndex);
      const queryString = queryIndex === -1 ? "" : rawUrl.slice(queryIndex + 1);

      let decodedPath: string;
      try {
        decodedPath = rawPath.includes("%") ? decodeURIComponent(rawPath) : rawPath;
      } catch {
        writeHttpRejection(socket, 400, "Malformed percent-encoding in WebSocket URL path.");
        return;
      }
      if (decodedPath.includes("\0")) {
        writeHttpRejection(socket, 400, "Invalid null byte in WebSocket URL path.");
        return;
      }

      const abortController = new AbortController();
      const onPrematureSocketClose = (): void => {
        abortController.abort();
      };
      socket.once("close", onPrematureSocketClose);
      socket.once("error", onPrematureSocketClose);

      const upgradeRequest: WebSocketUpgradeRequest = Object.freeze({
        headers,
        method: "GET",
        origin: headerAsString(headers["origin"]),
        path: decodedPath,
        protocols: parseRequestedProtocols(headers["sec-websocket-protocol"]),
        query: parseQueryString(queryString),
        queryString,
        raw: req,
        remoteAddress: req.socket.remoteAddress,
        signal: abortController.signal,
        url: rawUrl,
      });

      let settled = false;

      const accept = (
        acceptOptions: WebSocketAcceptOptions = {},
      ): Promise<WebSocketAdapterSocket> => {
        if (settled) {
          return Promise.reject(new Error("WebSocket upgrade already settled."));
        }
        settled = true;
        socket.off("close", onPrematureSocketClose);
        socket.off("error", onPrematureSocketClose);

        if (socket.destroyed || !socket.writable) {
          return Promise.reject(new Error("Client socket closed prior to handshake completion."));
        }

        const selectedProtocol = acceptOptions.protocol;
        if (selectedProtocol !== undefined && !isValidProtocolToken(selectedProtocol)) {
          writeHttpRejection(socket, 400, "Invalid negotiated WebSocket subprotocol.");
          return Promise.reject(new Error("Invalid negotiated WebSocket subprotocol."));
        }

        const acceptKey = computeWebSocketAcceptKey(keyHeader);
        const responseHeaders = [
          "HTTP/1.1 101 Switching Protocols",
          "Upgrade: websocket",
          "Connection: Upgrade",
          `Sec-WebSocket-Accept: ${acceptKey}`,
        ];
        if (selectedProtocol !== undefined) {
          responseHeaders.push(`Sec-WebSocket-Protocol: ${selectedProtocol}`);
        }
        responseHeaders.push("", "");

        try {
          socket.write(responseHeaders.join("\r\n"));
          if (
            "setNoDelay" in socket &&
            typeof (socket as { setNoDelay?: (noDelay?: boolean) => void }).setNoDelay ===
              "function"
          ) {
            (socket as { setNoDelay: (noDelay?: boolean) => void }).setNoDelay(true);
          }
        } catch (cause) {
          socket.destroy();
          return Promise.reject(cause instanceof Error ? cause : new Error(String(cause)));
        }

        const wsSocket = new NodeWebSocketSocket({
          backpressurePolicy: this.#backpressurePolicy,
          closeTimeoutMs: this.#closeHandshakeTimeoutMs,
          head,
          maxBufferedBytes: acceptOptions.maxBufferedBytes ?? this.#maxBufferedBytes,
          maxPayloadBytes: acceptOptions.maxPayloadBytes ?? this.#maxPayloadBytes,
          protocol: selectedProtocol,
          socket,
        });
        this.#activeSockets.add(wsSocket);
        wsSocket.onClose(() => {
          this.#activeSockets.delete(wsSocket);
        });
        return Promise.resolve(wsSocket);
      };

      const reject = (
        statusCode: number,
        message: string,
        extraHeaders?: Readonly<Record<string, string>>,
      ): Promise<void> => {
        if (settled) {
          return Promise.resolve();
        }
        settled = true;
        socket.off("close", onPrematureSocketClose);
        socket.off("error", onPrematureSocketClose);
        writeHttpRejection(socket, statusCode, message, extraHeaders);
        return Promise.resolve();
      };

      Promise.resolve()
        .then(() => onUpgrade(upgradeRequest, accept, reject))
        .catch(() => {
          if (!settled) {
            void reject(500, "Internal Server Error");
          }
        });
    };

    emitter.on("upgrade", handleUpgrade);
    return () => {
      emitter.off?.("upgrade", handleUpgrade);
      emitter.removeListener?.("upgrade", handleUpgrade);
    };
  }

  async close(): Promise<void> {
    const closing = Array.from(this.#activeSockets).map((sock) => sock.close(1001, "Going away"));
    await Promise.allSettled(closing);
    this.#activeSockets.clear();
  }
}

export function createNodeWebSocketAdapter(
  options?: NodeWebSocketAdapterOptions,
): NodeWebSocketAdapter {
  return new NodeWebSocketAdapter(options);
}
