// @ts-check
import {
  cors,
  MemoryRateLimitStore,
  rateLimit,
  securityHeaders,
  securityPreset,
} from "../../packages/security/dist/index.js";
import { runMicroBenchmark } from "../infrastructure/micro-benchmarker.mjs";

/**
 * Runs the Security Middleware Benchmark Suite.
 * @param {{ durationMs?: number, warmupIterations?: number }} [config]
 */
export async function runSecuritySuite(config = {}) {
  const { durationMs = 1000, warmupIterations = 500 } = config;
  const results = [];

  const baseResponse = { statusCode: 200, body: "ok", headers: {} };
  const terminal = () => baseResponse;

  const mockContext = {
    request: {
      headers: {
        origin: "https://example.com",
        "x-forwarded-for": "192.168.1.1",
      },
      method: "GET",
      url: "/api/secure",
    },
  };

  // 1. Security Headers Middleware
  const secHeadersMw = securityHeaders();
  const headersResult = await runMicroBenchmark({
    name: "Security: Headers Middleware (10 Standard Headers)",
    fn: async () => {
      await secHeadersMw(mockContext, terminal);
    },
    durationMs,
    warmupIterations,
  });
  results.push(headersResult);

  // 2. CORS Middleware
  const corsMw = cors({
    origin: ["https://example.com"],
    methods: ["GET", "POST"],
  });
  const corsResult = await runMicroBenchmark({
    name: "Security: CORS Middleware (Origin Matching)",
    fn: async () => {
      await corsMw(mockContext, terminal);
    },
    durationMs,
    warmupIterations,
  });
  results.push(corsResult);

  // 3. Sliding Window Rate Limiter
  const store = new MemoryRateLimitStore(300_000);
  const rateLimitMw = rateLimit({
    store,
    maxRequests: 10_000_000,
    windowMs: 60_000,
    keyGenerator: () => "ip_192.168.1.1",
  });

  const rateLimitResult = await runMicroBenchmark({
    name: "Security: Sliding Window Rate Limiter (Memory Store)",
    fn: async () => {
      await rateLimitMw(mockContext, terminal);
    },
    durationMs,
    warmupIterations,
  });
  results.push(rateLimitResult);
  store.dispose();

  // 4. Security Preset (Combined Headers + CORS + Body Limit + Rate Limit)
  const presetStore = new MemoryRateLimitStore(300_000);
  const presetMw = securityPreset({
    cors: { origin: ["https://example.com"] },
    rateLimit: {
      store: presetStore,
      maxRequests: 10_000_000,
      windowMs: 60_000,
      keyGenerator: () => "ip_192.168.1.1",
    },
  });

  const presetResult = await runMicroBenchmark({
    name: "Security: Combined Preset (Headers + CORS + Rate Limit)",
    fn: async () => {
      await presetMw(mockContext, terminal);
    },
    durationMs,
    warmupIterations,
  });
  results.push(presetResult);
  presetStore.dispose();

  return results;
}
