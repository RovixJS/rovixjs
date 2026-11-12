// @ts-check
import { createServer as createNodeServer } from "node:http";

import { createNodeHttpApplication } from "../../packages/node/dist/index.js";
import { createRouter } from "../../packages/router/dist/index.js";
import { runHttpBenchmark } from "../infrastructure/http-benchmarker.mjs";

/**
 * Runs the HTTP Server Benchmark Suite:
 * 1. Native Node.js HTTP Server baseline (http.createServer)
 * 2. RovixJS createNodeHttpApplication (Minimal Route)
 * 3. RovixJS createNodeHttpApplication (Parametric Route + Context)
 *
 * @param {{ concurrency?: number, durationMs?: number, warmupDurationMs?: number }} [config]
 */
export async function runHttpServerSuite(config = {}) {
  const { concurrency = 20, durationMs = 2000, warmupDurationMs = 500 } = config;
  const results = [];

  // --- 1. NATIVE NODE.JS HTTP SERVER BASELINE ---
  const nativeServer = createNodeServer((req, res) => {
    if (req.url === "/api/health") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ status: "ok" }));
      return;
    }
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("Not Found");
  });

  const nativePort = await new Promise((resolve) => {
    nativeServer.listen(0, "127.0.0.1", () => {
      // @ts-ignore
      resolve(nativeServer.address().port);
    });
  });

  try {
    const nativeResult = await runHttpBenchmark({
      name: "Native Node.js (http.createServer)",
      port: nativePort,
      path: "/api/health",
      concurrency,
      durationMs,
      warmupDurationMs,
    });
    results.push(nativeResult);
  } finally {
    await new Promise((resolve) => nativeServer.close(() => resolve(undefined)));
  }

  // --- 2. ROVIXJS HTTP APPLICATION (MINIMAL STATIC ROUTE) ---
  const router = createRouter((routes) => {
    routes.get("/api/health", () => ({
      statusCode: 200,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ status: "ok" }),
    }));
    routes.get("/api/users/:id", (ctx) => ({
      statusCode: 200,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: ctx.params.id, query: ctx.queryString }),
    }));
  });

  const app = createNodeHttpApplication({
    configuration: { input: {}, validate: (v) => v },
    handler: router.handle,
    http: { host: "127.0.0.1", port: 0 },
  });

  await app.initialize();
  const rovixPort = app.address?.port ?? 0;

  try {
    const rovixStaticResult = await runHttpBenchmark({
      name: "RovixJS (Static Route /api/health)",
      port: rovixPort,
      path: "/api/health",
      concurrency,
      durationMs,
      warmupDurationMs,
    });
    results.push(rovixStaticResult);

    // --- 3. ROVIXJS HTTP APPLICATION (DYNAMIC ROUTE WITH PARAMS + QUERY) ---
    const rovixParamResult = await runHttpBenchmark({
      name: "RovixJS (Dynamic /api/users/:id?page=1)",
      port: rovixPort,
      path: "/api/users/user_123?page=1",
      concurrency,
      durationMs,
      warmupDurationMs,
    });
    results.push(rovixParamResult);
  } finally {
    await app.shutdown();
  }

  return results;
}
