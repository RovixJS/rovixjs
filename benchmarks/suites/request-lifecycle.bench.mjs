// @ts-check
import { createNodeHttpApplication } from "../../packages/node/dist/index.js";
import { createRouter } from "../../packages/router/dist/index.js";
import { runHttpBenchmark } from "../infrastructure/http-benchmarker.mjs";

/**
 * Runs the Request Lifecycle Benchmark Suite.
 * @param {{ concurrency?: number, durationMs?: number, warmupDurationMs?: number }} [config]
 */
export async function runRequestLifecycleSuite(config = {}) {
  const { concurrency = 20, durationMs = 2000, warmupDurationMs = 500 } = config;
  const results = [];

  const router = createRouter((routes) => {
    routes.use(async (ctx, next) => {
      const res = await next();
      return {
        ...res,
        headers: {
          ...res.headers,
          "x-powered-by": "RovixJS",
        },
      };
    });

    routes.post("/api/v1/orders/:orderId/items", (ctx) => ({
      statusCode: 201,
      headers: {
        "content-type": "application/json",
      },
      body: JSON.stringify({
        orderId: ctx.params.orderId,
        query: ctx.queryString,
        status: "created",
      }),
    }));
  });

  const app = createNodeHttpApplication({
    configuration: { input: {}, validate: (v) => v },
    handler: router.handle,
    http: { host: "127.0.0.1", port: 0 },
  });

  await app.initialize();
  const port = app.address?.port ?? 0;

  try {
    const lifecycleResult = await runHttpBenchmark({
      name: "Request Lifecycle: POST + Params + Query + Middleware + JSON",
      port,
      path: "/api/v1/orders/ord_84920/items?discount=true&channel=web",
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify({ itemId: "item_99", quantity: 2 }),
      concurrency,
      durationMs,
      warmupDurationMs,
    });
    results.push(lifecycleResult);
  } finally {
    await app.shutdown();
  }

  return results;
}
