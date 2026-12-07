// @ts-check
import { parseArgs } from "node:util";

import { formatConsoleTable, saveJsonReport } from "./infrastructure/reporter.mjs";
import { runArchitectureSuite } from "./suites/architecture.bench.mjs";
import { runDatabaseSuite } from "./suites/database.bench.mjs";
import { runDiSuite } from "./suites/di.bench.mjs";
import { runHttpServerSuite } from "./suites/http-server.bench.mjs";
import { runMiddlewareSuite } from "./suites/middleware.bench.mjs";
import { runPhase15InfraSuite } from "./suites/phase15-infra.bench.mjs";
import { runPhase16JobsStreamSuite } from "./suites/phase16-jobs-stream.bench.mjs";
import { runPhase17WebSocketSuite } from "./suites/phase17-websocket.bench.mjs";
import { runRequestLifecycleSuite } from "./suites/request-lifecycle.bench.mjs";
import { runRouterSuite } from "./suites/router.bench.mjs";
import { runSecuritySuite } from "./suites/security.bench.mjs";
import { runValidationSuite } from "./suites/validation.bench.mjs";

const { values: flags } = parseArgs({
  options: {
    suite: { type: "string", short: "s", default: "all" },
    concurrency: { type: "string", short: "c", default: "20" },
    duration: { type: "string", short: "d", default: "1500" },
    warmup: { type: "string", short: "w", default: "500" },
    quick: { type: "boolean", short: "q", default: false },
    json: { type: "string", default: "benchmarks/results/latest.json" },
  },
  strict: false,
});

const isQuick = flags.quick === true;
const concurrency = parseInt(String(flags.concurrency), 10) || 20;
const durationMs = isQuick ? 500 : parseInt(String(flags.duration), 10) || 1500;
const warmupDurationMs = isQuick ? 200 : parseInt(String(flags.warmup), 10) || 500;
const warmupIterations = isQuick ? 100 : 500;
const targetSuite = String(flags.suite).toLowerCase();

console.log("================================================================================");
console.log("                   ROVIXJS BENCHMARK & PERFORMANCE SUITE                        ");
console.log("================================================================================");
console.log(`Node.js Runtime : ${process.version} (${process.platform} ${process.arch})`);
console.log(`Mode            : ${isQuick ? "Quick Feedback" : "Full Precision"}`);
console.log(`Concurrency     : ${concurrency} connections`);
console.log(`Duration        : ${durationMs} ms per test (warmup: ${warmupDurationMs} ms)`);
console.log(`Target Suite    : ${targetSuite}`);
console.log("================================================================================\n");

/** @type {Record<string, unknown>} */
const allReportData = {
  timestamp: new Date().toISOString(),
  environment: {
    nodeVersion: process.version,
    platform: process.platform,
    arch: process.arch,
    pid: process.pid,
  },
  suites: {},
};

async function main() {
  const suitesToRun = [
    {
      id: "http",
      name: "HTTP Server & Native Node Comparison",
      run: () => runHttpServerSuite({ concurrency, durationMs, warmupDurationMs }),
    },
    {
      id: "router",
      name: "Router Resolution & Trie Matching",
      run: () => runRouterSuite({ durationMs, warmupIterations }),
    },
    {
      id: "middleware",
      name: "Middleware Chaining & Execution",
      run: () => runMiddlewareSuite({ durationMs, warmupIterations }),
    },
    {
      id: "lifecycle",
      name: "Full Request Lifecycle (HTTP Socket)",
      run: () => runRequestLifecycleSuite({ concurrency, durationMs, warmupDurationMs }),
    },
    {
      id: "arch",
      name: "Architecture: Functional vs Class-based Controllers",
      run: () => runArchitectureSuite({ durationMs, warmupIterations }),
    },
    {
      id: "di",
      name: "Dependency Injection Resolution & Scopes",
      run: () => runDiSuite({ durationMs, warmupIterations }),
    },
    {
      id: "validation",
      name: "Input Validation & Standard Schema v1",
      run: () => runValidationSuite({ durationMs, warmupIterations }),
    },
    {
      id: "security",
      name: "Security Middleware & Rate Limiting",
      run: () => runSecuritySuite({ durationMs, warmupIterations }),
    },
    {
      id: "database",
      name: "Database Adapters & Health Checks",
      run: () => runDatabaseSuite({ durationMs, warmupIterations }),
    },
    {
      id: "infra",
      name: "Phase 15: Distributed Storage, Cache & Observability",
      run: () => runPhase15InfraSuite({ durationMs, warmupIterations }),
    },
    {
      id: "jobs",
      name: "Phase 16: Background Jobs, Queues, Scheduler & SSE Streaming",
      run: () => runPhase16JobsStreamSuite({ durationMs, warmupIterations }),
    },
    {
      id: "websocket",
      name: "Phase 17: WebSocket Foundation & RFC 6455 Transport",
      run: () => runPhase17WebSocketSuite({ durationMs, warmupIterations }),
    },
  ];

  for (const suite of suitesToRun) {
    if (targetSuite !== "all" && targetSuite !== suite.id) {
      continue;
    }

    try {
      const results = await suite.run();
      formatConsoleTable(suite.name, results);
      allReportData.suites[suite.id] = {
        name: suite.name,
        results,
      };
    } catch (err) {
      console.error(`Error executing suite "${suite.id}":`, err);
    }
  }

  if (flags.json) {
    const jsonPath = String(flags.json);
    await saveJsonReport(jsonPath, allReportData);
    console.log(`Machine-readable benchmark report saved to: ${jsonPath}\n`);
  }
}

main().catch((err) => {
  console.error("Fatal benchmark runner failure:", err);
  process.exit(1);
});
