import { TooManyRequestsError, type HttpRequest } from "@rovixjs-internal/http";
import { MemoryRateLimitStore, rateLimit, securityPreset } from "@rovixjs-internal/security";
import { describe, expect, it } from "vitest";

function createMockRequest(headers: Record<string, string> = {}): HttpRequest {
  return {
    body: (async function* () {})(),
    headers,
    method: "GET",
    signal: new AbortController().signal,
    url: "/api/limited",
    ...{
      raw: {
        socket: {
          remoteAddress: "192.168.1.50",
        },
      },
    },
  };
}

describe("MemoryRateLimitStore", () => {
  it("increments counters and calculates remaining within window", () => {
    const store = new MemoryRateLimitStore();
    try {
      const res1 = store.increment("user-1", 60_000, 5);
      expect(res1.isLimited).toBe(false);
      expect(res1.limit).toBe(5);
      expect(res1.remaining).toBe(4);

      const res2 = store.increment("user-1", 60_000, 5);
      expect(res2.isLimited).toBe(false);
      expect(res2.remaining).toBe(3);

      store.reset("user-1");
      const res3 = store.increment("user-1", 60_000, 5);
      expect(res3.remaining).toBe(4);
    } finally {
      store.dispose();
    }
  });

  it("identifies limited state when exceeding maxRequests", () => {
    const store = new MemoryRateLimitStore();
    try {
      store.increment("user-2", 60_000, 2);
      store.increment("user-2", 60_000, 2);
      const res3 = store.increment("user-2", 60_000, 2);

      expect(res3.isLimited).toBe(true);
      expect(res3.remaining).toBe(0);
    } finally {
      store.dispose();
    }
  });
});

describe("rateLimit middleware", () => {
  it("sets RateLimit headers on successful requests", async () => {
    const store = new MemoryRateLimitStore();
    try {
      const middleware = rateLimit({
        maxRequests: 10,
        store,
        windowMs: 60_000,
      });

      const request = createMockRequest();
      const response = await middleware({ request }, () => Promise.resolve({ statusCode: 200 }));

      expect(response.headers?.["ratelimit-limit"]).toBe("10");
      expect(response.headers?.["ratelimit-remaining"]).toBe("9");
      expect(typeof response.headers?.["ratelimit-reset"]).toBe("string");
    } finally {
      store.dispose();
    }
  });

  it("throws TooManyRequestsError when limit is exceeded", async () => {
    const store = new MemoryRateLimitStore();
    try {
      const middleware = rateLimit({
        maxRequests: 2,
        store,
        windowMs: 60_000,
      });

      const request = createMockRequest();

      await middleware({ request }, () => Promise.resolve({ statusCode: 200 }));
      await middleware({ request }, () => Promise.resolve({ statusCode: 200 }));

      await expect(
        middleware({ request }, () => Promise.resolve({ statusCode: 200 })),
      ).rejects.toThrow(TooManyRequestsError);

      try {
        await middleware({ request }, () => Promise.resolve({ statusCode: 200 }));
      } catch (err) {
        expect(err).toBeInstanceOf(TooManyRequestsError);
        const rateErr = err as TooManyRequestsError;
        expect(rateErr.statusCode).toBe(429);
        expect(rateErr.code).toBe("ROVIX_RATE_LIMITED");
        expect(rateErr.headers?.["retry-after"]).toBeDefined();
      }
    } finally {
      store.dispose();
    }
  });

  it("supports custom keyGenerator (e.g. API token)", async () => {
    const store = new MemoryRateLimitStore();
    try {
      const middleware = rateLimit<{ apiKey: string }>({
        keyGenerator: (ctx) => ctx.apiKey,
        maxRequests: 2,
        store,
      });

      const ctxA = { apiKey: "key-A" };
      const ctxB = { apiKey: "key-B" };

      await middleware(ctxA, () => Promise.resolve({ statusCode: 200 }));
      await middleware(ctxA, () => Promise.resolve({ statusCode: 200 }));

      // Key A is now limited
      await expect(middleware(ctxA, () => Promise.resolve({ statusCode: 200 }))).rejects.toThrow(
        TooManyRequestsError,
      );

      // Key B is completely unaffected
      const resB = await middleware(ctxB, () => Promise.resolve({ statusCode: 200 }));
      expect(resB.statusCode).toBe(200);
    } finally {
      store.dispose();
    }
  });

  it("respects skip predicate function", async () => {
    const store = new MemoryRateLimitStore();
    try {
      const middleware = rateLimit<{ isInternal: boolean }>({
        maxRequests: 1,
        skip: (ctx) => ctx.isInternal,
        store,
      });

      const internalCtx = { isInternal: true };
      await middleware(internalCtx, () => Promise.resolve({ statusCode: 200 }));
      await middleware(internalCtx, () => Promise.resolve({ statusCode: 200 }));
      await middleware(internalCtx, () => Promise.resolve({ statusCode: 200 }));

      // Internal requests never get rate limited
      expect(true).toBe(true);
    } finally {
      store.dispose();
    }
  });
});

describe("securityPreset middleware", () => {
  it("composes security headers, CORS, and rate limiting together", async () => {
    const store = new MemoryRateLimitStore();
    try {
      const preset = securityPreset({
        cors: { origin: "https://trusted.io" },
        headers: { frameOptions: "DENY" },
        rateLimit: { maxRequests: 50, store },
      });

      const request = createMockRequest({ origin: "https://trusted.io" });
      const response = await preset({ request }, () =>
        Promise.resolve({
          body: "preset-success",
          statusCode: 200,
        }),
      );

      expect(response.statusCode).toBe(200);
      expect(response.headers?.["x-frame-options"]).toBe("DENY");
      expect(response.headers?.["x-content-type-options"]).toBe("nosniff");
      expect(response.headers?.["access-control-allow-origin"]).toBe("https://trusted.io");
      expect(response.headers?.["ratelimit-limit"]).toBe("50");
    } finally {
      store.dispose();
    }
  });
});
