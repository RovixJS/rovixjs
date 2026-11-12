// @ts-check
import { performance } from "node:perf_hooks";

/**
 * @typedef {Object} LatencyStats
 * @property {number} count
 * @property {number} minMs
 * @property {number} maxMs
 * @property {number} meanMs
 * @property {number} medianMs
 * @property {number} p95Ms
 * @property {number} p99Ms
 * @property {number} stdDevMs
 */

/**
 * @typedef {Object} MemorySnapshot
 * @property {number} rssBytes
 * @property {number} heapTotalBytes
 * @property {number} heapUsedBytes
 * @property {number} externalBytes
 * @property {number} arrayBuffersBytes
 * @property {number} rssMb
 * @property {number} heapUsedMb
 */

/**
 * @typedef {Object} CpuSnapshot
 * @property {NodeJS.CpuUsage} usage
 * @property {number} timestamp
 */

/**
 * Calculates statistical latency metrics from high-resolution microsecond/millisecond samples.
 * @param {number[]} samples Latency values in milliseconds
 * @returns {LatencyStats}
 */
export function calculateLatencyStats(samples) {
  if (samples.length === 0) {
    return {
      count: 0,
      minMs: 0,
      maxMs: 0,
      meanMs: 0,
      medianMs: 0,
      p95Ms: 0,
      p99Ms: 0,
      stdDevMs: 0,
    };
  }

  // Fast numerical sort for percentile lookup
  const sorted = Float64Array.from(samples).sort();
  const count = sorted.length;
  let sum = 0;

  for (let i = 0; i < count; i++) {
    sum += sorted[i];
  }

  const meanMs = sum / count;

  let varianceSum = 0;
  for (let i = 0; i < count; i++) {
    const diff = sorted[i] - meanMs;
    varianceSum += diff * diff;
  }
  const stdDevMs = Math.sqrt(varianceSum / count);

  const minMs = sorted[0];
  const maxMs = sorted[count - 1];

  const p50Index = Math.min(Math.floor(count * 0.5), count - 1);
  const p95Index = Math.min(Math.floor(count * 0.95), count - 1);
  const p99Index = Math.min(Math.floor(count * 0.99), count - 1);

  return {
    count,
    minMs: round4(minMs),
    maxMs: round4(maxMs),
    meanMs: round4(meanMs),
    medianMs: round4(sorted[p50Index]),
    p95Ms: round4(sorted[p95Index]),
    p99Ms: round4(sorted[p99Index]),
    stdDevMs: round4(stdDevMs),
  };
}

/**
 * Samples current process memory usage.
 * @returns {MemorySnapshot}
 */
export function sampleMemory() {
  const mem = process.memoryUsage();
  return {
    rssBytes: mem.rss,
    heapTotalBytes: mem.heapTotal,
    heapUsedBytes: mem.heapUsed,
    externalBytes: mem.external,
    arrayBuffersBytes: mem.arrayBuffers,
    rssMb: round2(mem.rss / (1024 * 1024)),
    heapUsedMb: round2(mem.heapUsed / (1024 * 1024)),
  };
}

/**
 * Computes memory delta between two snapshots.
 * @param {MemorySnapshot} before
 * @param {MemorySnapshot} after
 */
export function computeMemoryDelta(before, after) {
  const heapUsedDeltaKb = (after.heapUsedBytes - before.heapUsedBytes) / 1024;
  const rssDeltaKb = (after.rssBytes - before.rssBytes) / 1024;
  return {
    heapUsedDeltaKb: round2(heapUsedDeltaKb),
    rssDeltaKb: round2(rssDeltaKb),
  };
}

/**
 * Starts CPU usage tracking.
 * @returns {CpuSnapshot}
 */
export function sampleCpu() {
  return {
    usage: process.cpuUsage(),
    timestamp: performance.now(),
  };
}

/**
 * Computes CPU utilization percentage across duration.
 * @param {CpuSnapshot} start
 * @param {CpuSnapshot} [end]
 * @returns {{ userPercent: number, systemPercent: number, totalPercent: number }}
 */
export function computeCpuUtilization(start, end = sampleCpu()) {
  const cpuDelta = process.cpuUsage(start.usage); // microsecond usage { user, system }
  const elapsedMs = Math.max(1, end.timestamp - start.timestamp);
  const elapsedMicros = elapsedMs * 1000;

  const userPercent = (cpuDelta.user / elapsedMicros) * 100;
  const systemPercent = (cpuDelta.system / elapsedMicros) * 100;
  const totalPercent = userPercent + systemPercent;

  return {
    userPercent: round2(userPercent),
    systemPercent: round2(systemPercent),
    totalPercent: round2(totalPercent),
  };
}

function round2(val) {
  return Math.round(val * 100) / 100;
}

function round4(val) {
  return Math.round(val * 10000) / 10000;
}
