// @ts-check
import { performance } from "node:perf_hooks";

import {
  calculateLatencyStats,
  computeCpuUtilization,
  computeMemoryDelta,
  sampleCpu,
  sampleMemory,
} from "./stats.mjs";

/**
 * @typedef {Object} MicroBenchmarkOptions
 * @property {string} name
 * @property {() => void | Promise<void>} fn
 * @property {() => void | Promise<void>} [beforeEach]
 * @property {number} [iterations] Number of iterations (if specified)
 * @property {number} [durationMs] Duration in milliseconds (default: 1000 if iterations not specified)
 * @property {number} [warmupIterations] Warmup cycles (default: 1000)
 */

/**
 * @typedef {Object} MicroBenchmarkResult
 * @property {string} name
 * @property {number} iterations
 * @property {number} durationMs
 * @property {number} operationsPerSecond
 * @property {import("./stats.mjs").LatencyStats} latency
 * @property {import("./stats.mjs").MemorySnapshot} memoryBefore
 * @property {import("./stats.mjs").MemorySnapshot} memoryAfter
 * @property {{ heapUsedDeltaKb: number, rssDeltaKb: number }} memoryDelta
 * @property {{ userPercent: number, systemPercent: number, totalPercent: number }} cpu
 */

/**
 * Executes a micro-benchmark for a function.
 * @param {MicroBenchmarkOptions} options
 * @returns {Promise<MicroBenchmarkResult>}
 */
export async function runMicroBenchmark(options) {
  const {
    name,
    fn,
    beforeEach,
    iterations,
    durationMs = iterations ? 0 : 1000,
    warmupIterations = 500,
  } = options;

  // Determine if async
  const testSample = fn();
  const isAsync =
    testSample !== null && typeof testSample === "object" && typeof testSample.then === "function";
  if (isAsync) {
    await testSample;
  }

  // --- WARMUP PHASE ---
  for (let i = 0; i < warmupIterations; i++) {
    if (beforeEach) {
      const b = beforeEach();
      if (b && typeof b.then === "function") await b;
    }
    const res = fn();
    if (res && typeof res.then === "function") await res;
  }

  // Optional GC trigger if exposed
  // @ts-ignore
  if (typeof global.gc === "function") {
    // @ts-ignore
    global.gc();
  }

  // --- MEASUREMENT PHASE ---
  const latencySamples = [];
  const memBefore = sampleMemory();
  const cpuStart = sampleCpu();
  const measureStart = performance.now();
  let count = 0;

  if (iterations !== undefined && iterations > 0) {
    // Fixed iterations mode
    if (isAsync) {
      for (let i = 0; i < iterations; i++) {
        if (beforeEach) {
          const b = beforeEach();
          if (b && typeof b.then === "function") await b;
        }
        const opStart = performance.now();
        await fn();
        const opEnd = performance.now();
        latencySamples.push(opEnd - opStart);
        count++;
      }
    } else {
      for (let i = 0; i < iterations; i++) {
        if (beforeEach) beforeEach();
        const opStart = performance.now();
        fn();
        const opEnd = performance.now();
        latencySamples.push(opEnd - opStart);
        count++;
      }
    }
  } else {
    // Timed mode (durationMs)
    const targetEnd = measureStart + durationMs;
    if (isAsync) {
      while (performance.now() < targetEnd) {
        if (beforeEach) {
          const b = beforeEach();
          if (b && typeof b.then === "function") await b;
        }
        const opStart = performance.now();
        await fn();
        const opEnd = performance.now();
        latencySamples.push(opEnd - opStart);
        count++;
      }
    } else {
      while (performance.now() < targetEnd) {
        if (beforeEach) beforeEach();
        const opStart = performance.now();
        fn();
        const opEnd = performance.now();
        latencySamples.push(opEnd - opStart);
        count++;
      }
    }
  }

  const actualDurationMs = performance.now() - measureStart;
  const cpuEnd = sampleCpu();
  const memAfter = sampleMemory();

  const opsPerSec = count / (actualDurationMs / 1000);
  const latencyStats = calculateLatencyStats(latencySamples);
  const memDelta = computeMemoryDelta(memBefore, memAfter);
  const cpu = computeCpuUtilization(cpuStart, cpuEnd);

  return {
    name,
    iterations: count,
    durationMs: Math.round(actualDurationMs),
    operationsPerSecond: Math.round(opsPerSec * 100) / 100,
    latency: latencyStats,
    memoryBefore: memBefore,
    memoryAfter: memAfter,
    memoryDelta: memDelta,
    cpu,
  };
}
