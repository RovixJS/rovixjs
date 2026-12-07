import { createHash } from "node:crypto";

import { WebSocketProtocolError } from "./errors.js";

export const WEBSOCKET_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

export const RFC6455_OPCODES = Object.freeze({
  BINARY: 0x2,
  CLOSE: 0x8,
  CONTINUATION: 0x0,
  PING: 0x9,
  PONG: 0xa,
  TEXT: 0x1,
});

const SEC_WEBSOCKET_KEY_REGEX = /^[A-Za-z0-9+/]{22}==$/;
const TOKEN_CHAR_REGEX = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;

export function isValidWebSocketKey(key: string): boolean {
  return SEC_WEBSOCKET_KEY_REGEX.test(key);
}

export function computeWebSocketAcceptKey(secWebSocketKey: string): string {
  return createHash("sha1").update(`${secWebSocketKey}${WEBSOCKET_GUID}`, "utf8").digest("base64");
}

export function parseRequestedProtocols(
  header: string | readonly string[] | undefined,
): readonly string[] {
  if (header === undefined) {
    return Object.freeze([]);
  }
  const raw: string = typeof header === "string" ? header : header.join(",");
  const parts = raw
    .split(",")
    .map((part: string) => part.trim())
    .filter((part: string) => part.length > 0 && TOKEN_CHAR_REGEX.test(part));
  return Object.freeze(parts);
}

export function isValidProtocolToken(protocol: string): boolean {
  return protocol.length > 0 && protocol.length <= 128 && TOKEN_CHAR_REGEX.test(protocol);
}

export function isValidCloseCode(code: number): boolean {
  if (!Number.isInteger(code)) {
    return false;
  }
  if (code >= 1000 && code <= 1003) {
    return true;
  }
  if (code >= 1007 && code <= 1011) {
    return true;
  }
  if (code >= 3000 && code <= 4999) {
    return true;
  }
  return false;
}

export function encodeRfc6455Frame(opcode: number, payload: Uint8Array, fin = true): Buffer {
  const length = payload.byteLength;
  let headerBytes = 2;
  if (length >= 126 && length <= 65_535) {
    headerBytes = 4;
  } else if (length > 65_535) {
    headerBytes = 10;
  }

  const frame = Buffer.allocUnsafe(headerBytes + length);
  frame[0] = (fin ? 0x80 : 0x00) | (opcode & 0x0f);

  if (length < 126) {
    frame[1] = length;
  } else if (length <= 65_535) {
    frame[1] = 126;
    frame.writeUInt16BE(length, 2);
  } else {
    frame[1] = 127;
    const high = Math.floor(length / 0x1_0000_0000);
    const low = length >>> 0;
    frame.writeUInt32BE(high, 2);
    frame.writeUInt32BE(low, 6);
  }

  if (length > 0) {
    frame.set(payload, headerBytes);
  }
  return frame;
}

export function encodeRfc6455CloseFrame(code?: number, reason = ""): Buffer {
  if (code === undefined) {
    return encodeRfc6455Frame(RFC6455_OPCODES.CLOSE, new Uint8Array(0), true);
  }
  const safeCode = isValidCloseCode(code) ? code : 1000;
  // RFC 6455 control frame payload limit is 125 bytes (2-byte code + <=123-byte UTF-8 reason)
  let reasonBuf = Buffer.from(reason, "utf8");
  if (reasonBuf.length > 123) {
    let end = 123;
    // Back up past UTF-8 continuation bytes (10xxxxxx) so multi-byte codepoints are never split
    while (end > 0 && ((reasonBuf[end] ?? 0) & 0xc0) === 0x80) {
      end -= 1;
    }
    reasonBuf = reasonBuf.subarray(0, end);
  }
  const payload = Buffer.allocUnsafe(2 + reasonBuf.length);
  payload.writeUInt16BE(safeCode, 0);
  if (reasonBuf.length > 0) {
    reasonBuf.copy(payload, 2);
  }
  return encodeRfc6455Frame(RFC6455_OPCODES.CLOSE, payload, true);
}

export interface Rfc6455ParserCallbacks {
  onBinary(data: Uint8Array): void;
  onClose(code: number, reason: string): void;
  onPing(data: Uint8Array): void;
  onPong(data: Uint8Array): void;
  onProtocolError(error: WebSocketProtocolError): void;
  onText(data: string): void;
}

/**
 * Incremental RFC 6455 server-side frame parser enforcing masking, RSV=0,
 * control frame bounds, strict UTF-8 decoding, fragmentation state, and
 * bounded payload sizes prior to buffering.
 */
export class Rfc6455FrameParser {
  readonly #callbacks: Rfc6455ParserCallbacks;
  readonly #maxPayloadBytes: number;
  readonly #utf8Decoder = new TextDecoder("utf-8", { fatal: true });

  #buffer: Buffer = Buffer.alloc(0);
  #closed = false;
  #fragmentedOpcode: number | undefined;
  #fragments: Buffer[] = [];
  #fragmentedBytes = 0;

  constructor(maxPayloadBytes: number, callbacks: Rfc6455ParserCallbacks) {
    this.#maxPayloadBytes = Math.max(64, Math.trunc(maxPayloadBytes));
    this.#callbacks = callbacks;
  }

  feed(chunk: Uint8Array): void {
    if (this.#closed || chunk.byteLength === 0) {
      return;
    }

    const nextBuf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    this.#buffer = this.#buffer.length === 0 ? nextBuf : Buffer.concat([this.#buffer, nextBuf]);

    while (this.#buffer.length >= 2) {
      const b0 = this.#buffer.readUInt8(0);
      const b1 = this.#buffer.readUInt8(1);

      const fin = (b0 & 0x80) !== 0;
      const rsv = b0 & 0x70;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      const len7 = b1 & 0x7f;

      if (rsv !== 0) {
        this.#fail(new WebSocketProtocolError("Non-zero RSV bits are not negotiated.", 1002));
        return;
      }

      if (!masked) {
        this.#fail(new WebSocketProtocolError("Client WebSocket frames must be masked.", 1002));
        return;
      }

      const isControl = (opcode & 0x08) !== 0;
      if (
        opcode !== RFC6455_OPCODES.CONTINUATION &&
        opcode !== RFC6455_OPCODES.TEXT &&
        opcode !== RFC6455_OPCODES.BINARY &&
        opcode !== RFC6455_OPCODES.CLOSE &&
        opcode !== RFC6455_OPCODES.PING &&
        opcode !== RFC6455_OPCODES.PONG
      ) {
        this.#fail(
          new WebSocketProtocolError(
            `Unsupported WebSocket opcode 0x${opcode.toString(16)}.`,
            1002,
          ),
        );
        return;
      }

      if (isControl) {
        if (!fin) {
          this.#fail(new WebSocketProtocolError("Control frames must not be fragmented.", 1002));
          return;
        }
        if (len7 > 125) {
          this.#fail(new WebSocketProtocolError("Control frame payload exceeds 125 bytes.", 1002));
          return;
        }
      }

      let offset = 2;
      let payloadLength = len7;

      if (len7 === 126) {
        if (this.#buffer.length < 4) {
          return;
        }
        payloadLength = this.#buffer.readUInt16BE(2);
        if (payloadLength < 126) {
          this.#fail(
            new WebSocketProtocolError(
              "WebSocket frame uses non-minimal 16-bit extended payload length.",
              1002,
            ),
          );
          return;
        }
        offset = 4;
      } else if (len7 === 127) {
        if (this.#buffer.length < 10) {
          return;
        }
        const high = this.#buffer.readUInt32BE(2);
        const low = this.#buffer.readUInt32BE(6);
        if (high > 0x1fffff) {
          this.#fail(new WebSocketProtocolError("WebSocket payload exceeds 53-bit limit.", 1009));
          return;
        }
        payloadLength = high * 0x1_0000_0000 + low;
        if (payloadLength <= 65_535) {
          this.#fail(
            new WebSocketProtocolError(
              "WebSocket frame uses non-minimal 64-bit extended payload length.",
              1002,
            ),
          );
          return;
        }
        offset = 10;
      }

      if (payloadLength > this.#maxPayloadBytes) {
        this.#fail(
          new WebSocketProtocolError(
            `WebSocket frame length ${String(payloadLength)} exceeds maxPayloadBytes (${String(this.#maxPayloadBytes)}).`,
            1009,
          ),
        );
        return;
      }

      if (!isControl && this.#fragmentedOpcode !== undefined) {
        if (opcode !== RFC6455_OPCODES.CONTINUATION) {
          this.#fail(
            new WebSocketProtocolError(
              "Expected continuation frame during fragmented message.",
              1002,
            ),
          );
          return;
        }
        if (this.#fragmentedBytes + payloadLength > this.#maxPayloadBytes) {
          this.#fail(
            new WebSocketProtocolError(
              `Fragmented WebSocket message exceeds maxPayloadBytes (${String(this.#maxPayloadBytes)}).`,
              1009,
            ),
          );
          return;
        }
      } else if (!isControl && opcode === RFC6455_OPCODES.CONTINUATION) {
        this.#fail(new WebSocketProtocolError("Unexpected WebSocket continuation frame.", 1002));
        return;
      }

      const maskOffset = offset;
      const totalFrameBytes = maskOffset + 4 + payloadLength;
      if (this.#buffer.length < totalFrameBytes) {
        return;
      }

      const mask0 = this.#buffer[maskOffset] ?? 0;
      const mask1 = this.#buffer[maskOffset + 1] ?? 0;
      const mask2 = this.#buffer[maskOffset + 2] ?? 0;
      const mask3 = this.#buffer[maskOffset + 3] ?? 0;
      const payloadStart = maskOffset + 4;

      const payload = Buffer.allocUnsafe(payloadLength);
      for (let i = 0; i < payloadLength; i += 1) {
        const maskedByte = this.#buffer[payloadStart + i] ?? 0;
        const m = i & 3;
        const maskByte = m === 0 ? mask0 : m === 1 ? mask1 : m === 2 ? mask2 : mask3;
        payload[i] = maskedByte ^ maskByte;
      }

      if (this.#buffer.length === totalFrameBytes) {
        this.#buffer = Buffer.alloc(0);
      } else {
        const remaining = this.#buffer.subarray(totalFrameBytes);
        // Copy small slices out of large slabs so consumed frames do not pin large Buffers in memory
        this.#buffer =
          this.#buffer.buffer.byteLength > 65_536 && remaining.length < 4096
            ? Buffer.from(remaining)
            : remaining;
      }

      if (opcode === RFC6455_OPCODES.CLOSE) {
        this.#handleCloseFrame(payload);
        return;
      }
      if (opcode === RFC6455_OPCODES.PING) {
        this.#callbacks.onPing(payload);
        continue;
      }
      if (opcode === RFC6455_OPCODES.PONG) {
        this.#callbacks.onPong(payload);
        continue;
      }

      if (opcode === RFC6455_OPCODES.TEXT || opcode === RFC6455_OPCODES.BINARY) {
        if (fin) {
          this.#dispatchDataMessage(opcode, payload);
        } else {
          this.#fragmentedOpcode = opcode;
          this.#fragments = [payload];
          this.#fragmentedBytes = payload.length;
        }
        continue;
      } else {
        this.#fragments.push(payload);
        this.#fragmentedBytes += payload.length;
        if (fin) {
          const assembledOpcode = this.#fragmentedOpcode;
          const assembled =
            this.#fragments.length === 1
              ? (this.#fragments[0] ?? Buffer.alloc(0))
              : Buffer.concat(this.#fragments, this.#fragmentedBytes);
          this.#fragmentedOpcode = undefined;
          this.#fragments = [];
          this.#fragmentedBytes = 0;
          if (assembledOpcode !== undefined) {
            this.#dispatchDataMessage(assembledOpcode, assembled);
          }
        }
      }
    }
  }

  #dispatchDataMessage(opcode: number, payload: Buffer): void {
    if (opcode === RFC6455_OPCODES.BINARY) {
      this.#callbacks.onBinary(new Uint8Array(payload));
      return;
    }

    try {
      const text = this.#utf8Decoder.decode(payload);
      this.#callbacks.onText(text);
    } catch (cause) {
      this.#fail(new WebSocketProtocolError("Invalid UTF-8 in WebSocket text frame.", 1007, cause));
    }
  }

  #handleCloseFrame(payload: Buffer): void {
    this.#closed = true;
    if (payload.length === 0) {
      this.#callbacks.onClose(1005, "");
      return;
    }
    if (payload.length === 1) {
      this.#callbacks.onProtocolError(
        new WebSocketProtocolError("Close frame payload cannot be 1 byte.", 1002),
      );
      return;
    }
    const code = payload.readUInt16BE(0);
    if (!isValidCloseCode(code)) {
      this.#callbacks.onProtocolError(
        new WebSocketProtocolError(`Invalid WebSocket close code ${String(code)}.`, 1002),
      );
      return;
    }
    let reason = "";
    if (payload.length > 2) {
      try {
        reason = this.#utf8Decoder.decode(payload.subarray(2));
      } catch (cause) {
        this.#callbacks.onProtocolError(
          new WebSocketProtocolError("Invalid UTF-8 in WebSocket close reason.", 1007, cause),
        );
        return;
      }
    }
    this.#callbacks.onClose(code, reason);
  }

  #fail(error: WebSocketProtocolError): void {
    this.#closed = true;
    this.#buffer = Buffer.alloc(0);
    this.#fragments = [];
    this.#fragmentedOpcode = undefined;
    this.#fragmentedBytes = 0;
    this.#callbacks.onProtocolError(error);
  }
}
