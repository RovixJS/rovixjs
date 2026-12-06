// @ts-check
import {
  CacheManager,
  MemoryCacheStore,
  computeEtag,
  httpCache,
} from "../../packages/cache/dist/index.js";
import {
  HealthCheckRegistry,
  MetricsRegistry,
  createHealthCheck,
  createInfrastructureMetrics,
  formatPrometheus,
} from "../../packages/observability/dist/index.js";
import {
  RedisCacheStore,
  RedisRefreshTokenStore,
  createInMemoryRedisServer,
  createRedisClient,
} from "../../packages/storage-redis/dist/index.js";
import { runMicroBenchmark } from "../infrastructure/micro-benchmarker.mjs";

/**
 * Runs Phase 15 Cache, Distributed Redis & Observability Micro-Benchmarks.
 * @param {{ durationMs?: number, warmupIterations?: number }} [config]
 */
export async function runPhase15InfraSuite(config = {}) {
  const { durationMs = 1000, warmupIterations = 500 } = config;
  const results = [];

  // 1. MemoryCacheStore Hit
  const memStore = new MemoryCacheStore({ cleanupIntervalMs: 0, cloneValues: false });
  const memCache = new CacheManager({ store: memStore });
  await memCache.set("product:1", { id: 1, name: "Widget" }, { ttlSeconds: 60 });

  results.push(
    await runMicroBenchmark({
      durationMs,
      fn: async () => {
        await memCache.get("product:1");
      },
      name: "Phase 15: MemoryCacheStore Hit (Zero Clone)",
      warmupIterations,
    }),
  );

  // 2. HTTP Cache Middleware Hit + ETag
  const httpCacheMw = httpCache({ cache: memCache, etag: true, ttlSeconds: 60 });
  const mockCtx = {
    request: {
      body: (async function* () {})(),
      headers: {},
      method: "GET",
      signal: new AbortController().signal,
      url: "/api/catalog/1",
    },
  };
  const originHandler = () =>
    Promise.resolve({
      body: JSON.stringify({ id: 1, items: ["a", "b"] }),
      headers: { "content-type": "application/json" },
      statusCode: 200,
    });
  await httpCacheMw(mockCtx, originHandler);

  results.push(
    await runMicroBenchmark({
      durationMs,
      fn: async () => {
        await httpCacheMw(mockCtx, originHandler);
      },
      name: "Phase 15: httpCache Middleware Hit",
      warmupIterations,
    }),
  );

  // 3. ETag SHA-256 Computation
  const samplePayload = JSON.stringify({ id: 1, name: "Widget", tags: ["a", "b", "c"] });
  results.push(
    await runMicroBenchmark({
      durationMs,
      fn: () => {
        computeEtag(samplePayload);
      },
      name: "Phase 15: ETag SHA-256 Computation",
      warmupIterations,
    }),
  );

  // 4. Redis Cache & Refresh Token Rotation (InMemoryRedisServer protocol simulation)
  const server = createInMemoryRedisServer();
  const redisMgr = createRedisClient({ client: server.createClient(), keyPrefix: "bench:" });
  const redisCache = new RedisCacheStore({ manager: redisMgr });
  await redisCache.set("k1", { ok: true }, { ttlMs: 60_000 });

  results.push(
    await runMicroBenchmark({
      durationMs,
      fn: async () => {
        await redisCache.get("k1");
      },
      name: "Phase 15: RedisCacheStore Hit (Simulated Protocol)",
      warmupIterations,
    }),
  );

  const rtStore = new RedisRefreshTokenStore({ manager: redisMgr });
  results.push(
    await runMicroBenchmark({
      durationMs,
      fn: async () => {
        await rtStore.getTokenByHash("nonexistent");
      },
      name: "Phase 15: RedisRefreshTokenStore Lookup",
      warmupIterations,
    }),
  );

  // 5. InfrastructureMetrics + HealthRegistry
  const registry = new MetricsRegistry();
  const infraMetrics = createInfrastructureMetrics(registry);
  results.push(
    await runMicroBenchmark({
      durationMs,
      fn: () => {
        infraMetrics.recordCacheHit("shared", "catalog");
        infraMetrics.recordRedisOperation("get", 0.5, "ok");
      },
      name: "Phase 15: InfrastructureMetrics Recording",
      warmupIterations,
    }),
  );

  results.push(
    await runMicroBenchmark({
      durationMs,
      fn: () => {
        formatPrometheus(registry);
      },
      name: "Phase 15: Prometheus Exposition Formatting",
      warmupIterations,
    }),
  );

  const healthReg = new HealthCheckRegistry();
  healthReg.register(createHealthCheck("redis", () => "healthy"));
  results.push(
    await runMicroBenchmark({
      durationMs,
      fn: async () => {
        await healthReg.checkReadiness();
      },
      name: "Phase 15: HealthCheckRegistry Readiness Probe",
      warmupIterations,
    }),
  );

  await memCache.dispose();
  await redisMgr.close();
  return results;
}
