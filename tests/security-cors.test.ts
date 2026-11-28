import { cors } from "@rovixjs-internal/security";
import { describe, expect, it } from "vitest";

import type { HttpRequest, HttpResponse } from "@rovixjs-internal/http";

function createMockRequest(headers: Record<string, string>, method = "GET"): HttpRequest {
  return {
    body: (async function* () {})(),
    headers,
    method,
    signal: new AbortController().signal,
    url: "/api/data",
  };
}

describe("CORS middleware", () => {
  it("throws TypeError when wildcard origin '*' is used with credentials: true", () => {
    expect(() => cors({ credentials: true, origin: "*" })).toThrow(TypeError);
    expect(() => cors({ credentials: true })).toThrow(TypeError); // Default origin is "*"
  });

  it("handles simple allowed CORS request", async () => {
    const middleware = cors({
      credentials: true,
      origin: "https://app.example.com",
    });

    const request = createMockRequest({ origin: "https://app.example.com" });
    const response: HttpResponse = await middleware({ request }, () =>
      Promise.resolve({
        body: "ok",
        statusCode: 200,
      }),
    );

    expect(response.statusCode).toBe(200);
    expect(response.headers?.["access-control-allow-origin"]).toBe("https://app.example.com");
    expect(response.headers?.["access-control-allow-credentials"]).toBe("true");
    expect(response.headers?.["vary"]).toBe("Origin");
  });

  it("omits CORS headers when origin is not allowed", async () => {
    const middleware = cors({
      origin: "https://trusted.com",
    });

    const request = createMockRequest({ origin: "https://malicious.com" });
    const response: HttpResponse = await middleware({ request }, () =>
      Promise.resolve({
        body: "ok",
        statusCode: 200,
      }),
    );

    expect(response.headers?.["access-control-allow-origin"]).toBeUndefined();
  });

  it("matches origins using array of allowed domains", async () => {
    const middleware = cors({
      origin: ["https://site1.com", "https://site2.com"],
    });

    const req1 = createMockRequest({ origin: "https://site2.com" });
    const res1 = await middleware({ request: req1 }, () => Promise.resolve({ statusCode: 200 }));
    expect(res1.headers?.["access-control-allow-origin"]).toBe("https://site2.com");

    const req2 = createMockRequest({ origin: "https://site3.com" });
    const res2 = await middleware({ request: req2 }, () => Promise.resolve({ statusCode: 200 }));
    expect(res2.headers?.["access-control-allow-origin"]).toBeUndefined();
  });

  it("matches origins using RegExp", async () => {
    const middleware = cors({
      origin: /\.example\.com$/,
    });

    const req = createMockRequest({ origin: "https://sub.example.com" });
    const res = await middleware({ request: req }, () => Promise.resolve({ statusCode: 200 }));
    expect(res.headers?.["access-control-allow-origin"]).toBe("https://sub.example.com");
  });

  it("matches origins using async predicate function", async () => {
    const middleware = cors({
      origin: (origin) => Promise.resolve(origin.endsWith(".partner.io")),
    });

    const req = createMockRequest({ origin: "https://corp.partner.io" });
    const res = await middleware({ request: req }, () => Promise.resolve({ statusCode: 200 }));
    expect(res.headers?.["access-control-allow-origin"]).toBe("https://corp.partner.io");
  });

  it("handles OPTIONS preflight requests without executing downstream handler", async () => {
    const middleware = cors({
      allowedHeaders: ["Content-Type", "Authorization"],
      credentials: true,
      maxAge: 86400,
      methods: ["GET", "POST", "PUT"],
      origin: "https://app.example.com",
    });

    const request = createMockRequest(
      {
        "access-control-request-headers": "authorization, content-type",
        "access-control-request-method": "POST",
        origin: "https://app.example.com",
      },
      "OPTIONS",
    );

    let downstreamCalled = false;
    const response = await middleware({ request }, () => {
      downstreamCalled = true;
      return Promise.resolve({ statusCode: 200 });
    });

    expect(downstreamCalled).toBe(false);
    expect(response.statusCode).toBe(204);
    expect(response.headers?.["access-control-allow-origin"]).toBe("https://app.example.com");
    expect(response.headers?.["access-control-allow-credentials"]).toBe("true");
    expect(response.headers?.["access-control-allow-methods"]).toBe("GET, POST, PUT");
    expect(response.headers?.["access-control-allow-headers"]).toBe("Content-Type, Authorization");
    expect(response.headers?.["access-control-max-age"]).toBe("86400");
  });

  it("exposes configured response headers via access-control-expose-headers", async () => {
    const middleware = cors({
      exposedHeaders: ["x-custom-token", "x-correlation-id"],
      origin: "https://app.example.com",
    });

    const request = createMockRequest({ origin: "https://app.example.com" });
    const response = await middleware({ request }, () => Promise.resolve({ statusCode: 200 }));

    expect(response.headers?.["access-control-expose-headers"]).toBe(
      "x-custom-token, x-correlation-id",
    );
  });
});
