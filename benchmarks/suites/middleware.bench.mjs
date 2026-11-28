// @ts-check
import { composeMiddleware } from "../../packages/http/dist/index.js";
import { runMicroBenchmark } from "../infrastructure/micro-benchmarker.mjs";

/**
 * Runs the Middleware Benchmark Suite.
 * @param {{ durationMs?: number, warmupIterations?: number }} [config]
 */
export async function runMiddlewareSuite(config = {}) {
  const { durationMs = 1000, warmupIterations = 500 } = config;
  const results = [];

  const context = {
    method: "GET",
    url: "/api/test",
    headers: {},
  };

  const terminal = () => ({
    statusCode: 200,
    body: "ok",
    headers: {},
  });

  // 1. Single middleware layer
  const singleMiddleware = [
    async (ctx, next) => {
      ctx.headers["x-trace-id"] = "trace-123";
      return next();
    },
  ];
  const dispatchSingle = composeMiddleware(singleMiddleware, terminal);

  const singleResult = await runMicroBenchmark({
    name: "Middleware: 1 Layer (Header Stamping)",
    fn: async () => {
      await dispatchSingle(context);
    },
    durationMs,
    warmupIterations,
  });
  results.push(singleResult);

  // 2. Five middleware layers
  const fiveMiddleware = Array.from({ length: 5 }, (_, i) => async (ctx, next) => {
    ctx.headers[`x-layer-${i}`] = `val-${i}`;
    return next();
  });
  const dispatchFive = composeMiddleware(fiveMiddleware, terminal);

  const fiveResult = await runMicroBenchmark({
    name: "Middleware: 5 Layers (Sequential Chaining)",
    fn: async () => {
      await dispatchFive(context);
    },
    durationMs,
    warmupIterations,
  });
  results.push(fiveResult);

  // 3. Ten middleware layers
  const tenMiddleware = Array.from({ length: 10 }, (_, i) => async (ctx, next) => {
    ctx.headers[`x-layer-${i}`] = `val-${i}`;
    return next();
  });
  const dispatchTen = composeMiddleware(tenMiddleware, terminal);

  const tenResult = await runMicroBenchmark({
    name: "Middleware: 10 Layers (Deep Chaining)",
    fn: async () => {
      await dispatchTen(context);
    },
    durationMs,
    warmupIterations,
  });
  results.push(tenResult);

  // 4. Short-circuiting middleware (returns early without next())
  const shortCircuitMiddleware = [
    async () => ({
      statusCode: 401,
      body: "Unauthorized",
      headers: {},
    }),
    ...tenMiddleware,
  ];
  const dispatchShortCircuit = composeMiddleware(shortCircuitMiddleware, terminal);

  const shortCircuitResult = await runMicroBenchmark({
    name: "Middleware: Short-Circuit (Rejection at Layer 1)",
    fn: async () => {
      await dispatchShortCircuit(context);
    },
    durationMs,
    warmupIterations,
  });
  results.push(shortCircuitResult);

  return results;
}
