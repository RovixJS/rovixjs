// @ts-check
import { Agent, request as httpRequest } from "node:http";
import { performance } from "node:perf_hooks";

import {
  calculateLatencyStats,
  computeCpuUtilization,
  computeMemoryDelta,
  sampleCpu,
  sampleMemory,
} from "./stats.mjs";

/**
 * @typedef {Object} HttpBenchmarkOptions
 * @property {string} [name]
 * @property {number} port
 * @property {string} [host]
 * @property {string} [path]
 * @property {string} [method]
 * @property {Record<string, string>} [headers]
 * @property {string|Buffer} [body]
 * @property {number} [concurrency] Concurrent in-flight requests (default: 20)
 * @property {number} [durationMs] Duration in milliseconds (default: 2000)
 * @property {number} [warmupDurationMs] Warmup duration in milliseconds (default: 500)
 */

/**
 * @typedef {Object} HttpBenchmarkResult
 * @property {string} name
 * @property {number} concurrency
 * @property {number} durationMs
 * @property {number} completedRequests
 * @property {number} errorCount
 * @property {number} requestsPerSecond
 * @property {import("./stats.mjs").LatencyStats} latency
 * @property {import("./stats.mjs").MemorySnapshot} memoryBefore
 * @property {import("./stats.mjs").MemorySnapshot} memoryAfter
 * @property {{ heapUsedDeltaKb: number, rssDeltaKb: number }} memoryDelta
 * @property {{ userPercent: number, systemPercent: number, totalPercent: number }} cpu
 */

/**
 * Runs a high-throughput HTTP benchmark against a live server.
 * @param {HttpBenchmarkOptions} options
 * @returns {Promise<HttpBenchmarkResult>}
 */
export async function runHttpBenchmark(options) {
  const {
    name = "HTTP Benchmark",
    port,
    host = "127.0.0.1",
    path = "/",
    method = "GET",
    headers = {},
    body,
    concurrency = 20,
    durationMs = 2000,
    warmupDurationMs = 500,
  } = options;

  const agent = new Agent({
    keepAlive: true,
    maxSockets: concurrency * 2,
    maxFreeSockets: concurrency,
    timeout: 5000,
  });

  const requestOptions = {
    agent,
    host,
    port,
    path,
    method,
    headers: {
      connection: "keep-alive",
      ...headers,
    },
  };

  /**
   * Dispatches a single HTTP request and measures its round-trip latency.
   * @returns {Promise<{ ok: boolean, latencyMs: number }>}
   */
  function dispatchSingleRequest() {
    return new Promise((resolve) => {
      const start = performance.now();
      const req = httpRequest(requestOptions, (res) => {
        // Drain response
        res.on("data", () => {});
        res.on("end", () => {
          const latencyMs = performance.now() - start;
          resolve({ ok: (res.statusCode ?? 500) < 400, latencyMs });
        });
      });

      req.on("error", () => {
        const latencyMs = performance.now() - start;
        resolve({ ok: false, latencyMs });
      });

      if (body !== undefined) {
        req.write(body);
      }
      req.end();
    });
  }

  // --- WARMUP PHASE ---
  if (warmupDurationMs > 0) {
    const warmupEnd = performance.now() + warmupDurationMs;
    const warmupWorkers = Array.from({ length: concurrency }, async () => {
      while (performance.now() < warmupEnd) {
        await dispatchSingleRequest();
      }
    });
    await Promise.all(warmupWorkers);
  }

  // Allow event loop to breathe after warmup
  await new Promise((r) => setTimeout(r, 50));

  // --- MEASUREMENT PHASE ---
  const latencySamples = [];
  let completedRequests = 0;
  let errorCount = 0;

  const memBefore = sampleMemory();
  const cpuStart = sampleCpu();
  const measureStart = performance.now();
  const measureEnd = measureStart + durationMs;

  const workers = Array.from({ length: concurrency }, async () => {
    while (performance.now() < measureEnd) {
      const { ok, latencyMs } = await dispatchSingleRequest();
      completedRequests += 1;
      if (ok) {
        latencySamples.push(latencyMs);
      } else {
        errorCount += 1;
      }
    }
  });

  await Promise.all(workers);
  const actualDurationMs = performance.now() - measureStart;
  const cpuEnd = sampleCpu();
  const memAfter = sampleMemory();

  // Teardown agent
  agent.destroy();

  const rps = completedRequests / (actualDurationMs / 1000);
  const latencyStats = calculateLatencyStats(latencySamples);
  const memDelta = computeMemoryDelta(memBefore, memAfter);
  const cpu = computeCpuUtilization(cpuStart, cpuEnd);

  return {
    name,
    concurrency,
    durationMs: Math.round(actualDurationMs),
    completedRequests,
    errorCount,
    requestsPerSecond: Math.round(rps * 100) / 100,
    latency: latencyStats,
    memoryBefore: memBefore,
    memoryAfter: memAfter,
    memoryDelta: memDelta,
    cpu,
  };
}
