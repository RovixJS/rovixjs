import {
  BadRequestError,
  PayloadTooLargeError,
  RequestTimeoutError,
  type HttpRequest,
} from "@rovixjs-internal/http";
import {
  readBody,
  readJsonBody,
  readTextBody,
  requestTimeout,
  resolveClientIp,
  resolveClientProtocol,
} from "@rovixjs-internal/security";
import { describe, expect, it } from "vitest";

function createMockStream(chunks: Uint8Array[]): AsyncIterable<Uint8Array> {
  return {
    [Symbol.asyncIterator]() {
      let index = 0;
      return {
        next() {
          if (index < chunks.length) {
            const value = chunks[index];
            index += 1;
            return Promise.resolve({ done: false, value: value ?? new Uint8Array() });
          }
          return Promise.resolve({ done: true as const, value: undefined });
        },
      };
    },
  };
}

function createMockRequest(
  options: {
    bodyChunks?: Uint8Array[];
    headers?: Record<string, string>;
    socketIp?: string;
  } = {},
): HttpRequest {
  return {
    body: createMockStream(options.bodyChunks ?? []),
    headers: options.headers ?? {},
    method: "POST",
    raw: {
      socket: {
        encrypted: false,
        remoteAddress: options.socketIp ?? "127.0.0.1",
      },
    },
    signal: new AbortController().signal,
    url: "/api/upload",
  } as unknown as HttpRequest;
}

describe("Proxy Trust & Client Identity", () => {
  it("ignores X-Forwarded-For when trustProxy is false (default)", () => {
    const request = createMockRequest({
      headers: { "x-forwarded-for": "203.0.113.195, 70.41.3.18" },
      socketIp: "10.0.0.1",
    });

    const ip = resolveClientIp(request, false);
    expect(ip).toBe("10.0.0.1");
  });

  it("trusts first hop when trustProxy is true", () => {
    const request = createMockRequest({
      headers: { "x-forwarded-for": "203.0.113.195, 70.41.3.18" },
      socketIp: "10.0.0.1",
    });

    const ip = resolveClientIp(request, true);
    expect(ip).toBe("203.0.113.195");
  });

  it("trusts last N hops when trustProxy is a number", () => {
    const request = createMockRequest({
      headers: { "x-forwarded-for": "Client, Proxy1, Proxy2" },
      socketIp: "10.0.0.1",
    });

    const ip1 = resolveClientIp(request, 1);
    expect(ip1).toBe("Proxy2");

    const ip2 = resolveClientIp(request, 2);
    expect(ip2).toBe("Proxy1");

    const ip3 = resolveClientIp(request, 3);
    expect(ip3).toBe("Client");
  });

  it("traverses hops right-to-left using CIDR / IP allowlists", () => {
    const request = createMockRequest({
      headers: { "x-forwarded-for": "198.51.100.1, 10.0.0.2, 10.0.0.3" },
      socketIp: "10.0.0.4",
    });

    // 10.0.0.0/8 is trusted internal proxy subnet
    const ip = resolveClientIp(request, ["10.0.0.0/8"]);
    expect(ip).toBe("198.51.100.1");
  });

  it("resolves protocol correctly based on trustProxy", () => {
    const request = createMockRequest({
      headers: { "x-forwarded-proto": "https" },
      socketIp: "10.0.0.1",
    });

    // Untrusted proxy ignores x-forwarded-proto
    expect(resolveClientProtocol(request, false)).toBe("http");

    // Trusted proxy respects x-forwarded-proto
    expect(resolveClientProtocol(request, true)).toBe("https");
  });
});

describe("Request Limits & Body Parsing", () => {
  it("reads and buffers request body under maxBytes limit", async () => {
    const chunk1 = Buffer.from("Hello ");
    const chunk2 = Buffer.from("World!");
    const request = createMockRequest({ bodyChunks: [chunk1, chunk2] });

    const buffer = await readBody(request, { maxBytes: 1024 });
    expect(buffer.toString("utf8")).toBe("Hello World!");
  });

  it("throws PayloadTooLargeError when streaming body exceeds maxBytes", async () => {
    const chunk1 = Buffer.alloc(500, "a");
    const chunk2 = Buffer.alloc(600, "b");
    const request = createMockRequest({ bodyChunks: [chunk1, chunk2] });

    await expect(readBody(request, { maxBytes: 1000 })).rejects.toThrow(PayloadTooLargeError);

    try {
      await readBody(request, { maxBytes: 1000 });
    } catch (err) {
      expect((err as PayloadTooLargeError).statusCode).toBe(413);
      expect((err as PayloadTooLargeError).code).toBe("ROVIX_BODY_TOO_LARGE");
    }
  });

  it("checks Content-Length header upfront and rejects early", async () => {
    const request = createMockRequest({
      headers: { "content-length": "2000" },
    });

    await expect(readBody(request, { maxBytes: 1000 })).rejects.toThrow(PayloadTooLargeError);
  });

  it("reads text body with custom encoding", async () => {
    const request = createMockRequest({
      bodyChunks: [Buffer.from("Sample text")],
    });
    const text = await readTextBody(request);
    expect(text).toBe("Sample text");
  });

  it("parses valid JSON with readJsonBody", async () => {
    const request = createMockRequest({
      bodyChunks: [Buffer.from(JSON.stringify({ age: 30, name: "Alice" }))],
    });

    const parsed = await readJsonBody<{ age: number; name: string }>(request);
    expect(parsed).toEqual({ age: 30, name: "Alice" });
  });

  it("strips prototype pollution keys (__proto__, constructor, prototype)", async () => {
    const maliciousJson = JSON.stringify({
      __proto__: { isAdmin: true },
      name: "Bob",
    });
    const request = createMockRequest({
      bodyChunks: [Buffer.from(maliciousJson)],
    });

    const parsed = await readJsonBody<Record<string, unknown>>(request);
    expect(parsed["name"]).toBe("Bob");
    expect(parsed["__proto__"]).toBeUndefined();
    expect(({} as Record<string, unknown>)["isAdmin"]).toBeUndefined();
  });

  it("throws BadRequestError on empty body or invalid JSON", async () => {
    const emptyRequest = createMockRequest({ bodyChunks: [] });
    await expect(readJsonBody(emptyRequest)).rejects.toThrow(BadRequestError);

    const invalidJsonRequest = createMockRequest({
      bodyChunks: [Buffer.from("{not-valid-json}")],
    });
    await expect(readJsonBody(invalidJsonRequest)).rejects.toThrow(BadRequestError);
  });
});

describe("requestTimeout middleware", () => {
  it("passes through when downstream completes before timeout", async () => {
    const middleware = requestTimeout(200);
    const response = await middleware({}, async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      return { statusCode: 200 };
    });

    expect(response.statusCode).toBe(200);
  });

  it("throws RequestTimeoutError when downstream takes too long", async () => {
    const middleware = requestTimeout(30);

    await expect(
      middleware({}, async () => {
        await new Promise((resolve) => setTimeout(resolve, 100));
        return { statusCode: 200 };
      }),
    ).rejects.toThrow(RequestTimeoutError);
  });
});
