// @ts-check
import { createRouter } from "../../packages/router/dist/index.js";
import { runMicroBenchmark } from "../infrastructure/micro-benchmarker.mjs";

/**
 * Runs the Router Benchmark Suite.
 * @param {{ durationMs?: number, warmupIterations?: number }} [config]
 */
export async function runRouterSuite(config = {}) {
  const { durationMs = 1000, warmupIterations = 500 } = config;
  const results = [];

  // Setup 50-route router table
  const router = createRouter((routes) => {
    // 20 static routes
    for (let i = 1; i <= 20; i++) {
      routes.get(`/api/v1/static/resource-${i}`, () => ({ statusCode: 200, body: "ok" }));
    }
    // 15 single-param routes
    for (let i = 1; i <= 15; i++) {
      routes.get(`/api/v1/entities-${i}/:id`, (ctx) => ({
        statusCode: 200,
        body: ctx.params.id ?? "",
      }));
    }
    // 10 multi-param routes
    for (let i = 1; i <= 10; i++) {
      routes.get(`/api/v1/scope-${i}/:orgId/projects/:projectId/items/:itemId`, (ctx) => ({
        statusCode: 200,
        body: `${ctx.params.orgId}/${ctx.params.projectId}/${ctx.params.itemId}`,
      }));
    }
    // 5 catch-all routes
    for (let i = 1; i <= 5; i++) {
      routes.get(`/static/assets-${i}/*filepath`, (ctx) => ({
        statusCode: 200,
        body: ctx.params.filepath ?? "",
      }));
    }
  });

  // 1. Static route match
  const staticResult = await runMicroBenchmark({
    name: "Router: Static Match (/api/v1/static/resource-10)",
    fn: () => {
      router.match("GET", "/api/v1/static/resource-10");
    },
    durationMs,
    warmupIterations,
  });
  results.push(staticResult);

  // 2. Single parameter route match
  const singleParamResult = await runMicroBenchmark({
    name: "Router: Single Param (/api/v1/entities-5/item_999)",
    fn: () => {
      router.match("GET", "/api/v1/entities-5/item_999");
    },
    durationMs,
    warmupIterations,
  });
  results.push(singleParamResult);

  // 3. Multi parameter route match (3 dynamic segments)
  const multiParamResult = await runMicroBenchmark({
    name: "Router: Multi Param (/scope-5/org_1/projects/prj_2/items/itm_3)",
    fn: () => {
      router.match("GET", "/api/v1/scope-5/org_1/projects/prj_2/items/itm_3");
    },
    durationMs,
    warmupIterations,
  });
  results.push(multiParamResult);

  // 4. Catch-all route match
  const catchAllResult = await runMicroBenchmark({
    name: "Router: Catch-all (/static/assets-3/css/themes/dark.css)",
    fn: () => {
      router.match("GET", "/static/assets-3/css/themes/dark.css");
    },
    durationMs,
    warmupIterations,
  });
  results.push(catchAllResult);

  // 5. Route Table Compilation (50 routes)
  const compileResult = await runMicroBenchmark({
    name: "Router: Compilation (50 routes trie construction)",
    fn: () => {
      createRouter((routes) => {
        for (let i = 1; i <= 20; i++) {
          routes.get(`/api/v1/static/resource-${i}`, () => ({ statusCode: 200, body: "ok" }));
        }
        for (let i = 1; i <= 15; i++) {
          routes.get(`/api/v1/entities-${i}/:id`, (ctx) => ({
            statusCode: 200,
            body: ctx.params.id ?? "",
          }));
        }
        for (let i = 1; i <= 10; i++) {
          routes.get(`/api/v1/scope-${i}/:orgId/projects/:projectId/items/:itemId`, (ctx) => ({
            statusCode: 200,
            body: `${ctx.params.orgId}/${ctx.params.projectId}/${ctx.params.itemId}`,
          }));
        }
        for (let i = 1; i <= 5; i++) {
          routes.get(`/static/assets-${i}/*filepath`, (ctx) => ({
            statusCode: 200,
            body: ctx.params.filepath ?? "",
          }));
        }
      });
    },
    iterations: 200,
    warmupIterations: 20,
  });
  results.push(compileResult);

  return results;
}
