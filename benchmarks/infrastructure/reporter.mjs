// @ts-check
import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

/**
 * Renders a clean Markdown/terminal table of benchmark results.
 * @param {string} suiteName
 * @param {Array<import("./http-benchmarker.mjs").HttpBenchmarkResult | import("./micro-benchmarker.mjs").MicroBenchmarkResult>} results
 */
export function formatConsoleTable(suiteName, results) {
  const lines = [];
  lines.push(`\n=== SUITE: ${suiteName.toUpperCase()} ===\n`);

  const headers = [
    "Benchmark",
    "Throughput (ops/s / RPS)",
    "Mean Latency",
    "p50 (Med)",
    "p95",
    "p99",
    "Heap (MB)",
  ];
  const colWidths = [34, 25, 14, 12, 12, 12, 10];

  const headerRow = headers.map((h, i) => h.padEnd(colWidths[i])).join(" | ");
  const separatorRow = colWidths.map((w) => "-".repeat(w)).join("-|-");

  lines.push(headerRow);
  lines.push(separatorRow);

  for (const r of results) {
    const throughput =
      "requestsPerSecond" in r
        ? `${r.requestsPerSecond.toLocaleString()} rps`
        : `${r.operationsPerSecond.toLocaleString()} ops/s`;
    const mean = `${r.latency.meanMs} ms`;
    const p50 = `${r.latency.medianMs} ms`;
    const p95 = `${r.latency.p95Ms} ms`;
    const p99 = `${r.latency.p99Ms} ms`;
    const heap = `${r.memoryAfter.heapUsedMb} MB`;

    const row = [
      r.name.padEnd(colWidths[0]),
      throughput.padEnd(colWidths[1]),
      mean.padEnd(colWidths[2]),
      p50.padEnd(colWidths[3]),
      p95.padEnd(colWidths[4]),
      p99.padEnd(colWidths[5]),
      heap.padEnd(colWidths[6]),
    ].join(" | ");

    lines.push(row);
  }

  lines.push("\n");
  const output = lines.join("\n");
  console.log(output);
  return output;
}

/**
 * Saves machine-readable JSON output.
 * @param {string} filePath
 * @param {Record<string, unknown>} payload
 */
export async function saveJsonReport(filePath, payload) {
  await mkdir(dirname(filePath), { recursive: true });
  await writeFile(filePath, JSON.stringify(payload, null, 2), "utf8");
}
