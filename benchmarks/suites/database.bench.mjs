// @ts-check
import { defineProvider, ProviderGraphBuilder } from "../../packages/core/dist/index.js";
import { ResourceManager } from "../../packages/core/dist/resource-manager.js";
import {
  getDatabaseConnectionToken,
  getDatabaseToken,
  redactDatabaseError,
} from "../../packages/database/dist/index.js";
import { runMicroBenchmark } from "../infrastructure/micro-benchmarker.mjs";

/**
 * Runs the Database Adapter Benchmark Suite.
 * @param {{ durationMs?: number, warmupIterations?: number }} [config]
 */
export async function runDatabaseSuite(config = {}) {
  const { durationMs = 1000, warmupIterations = 500 } = config;
  const results = [];

  // Mock database client and connection
  const mockClient = { query: async () => [{ id: 1 }] };
  const mockConnection = {
    client: mockClient,
    close: async () => {},
    healthCheck: async () => ({
      status: "healthy",
      latencyMs: 1.2,
      database: "postgres",
    }),
  };

  const defaultDbToken = getDatabaseToken();
  const namedDbToken = getDatabaseToken("analytics");

  // Compile graph with database providers
  const builder = new ProviderGraphBuilder();
  const { graph } = builder.build({
    providers: [
      defineProvider({
        provide: defaultDbToken,
        useValue: mockClient,
      }),
      defineProvider({
        provide: getDatabaseConnectionToken(),
        useValue: mockConnection,
      }),
      defineProvider({
        provide: namedDbToken,
        useValue: mockClient,
      }),
    ],
  });

  const resources = new ResourceManager();
  await graph.initialize(resources);

  // 1. Database Token Resolution
  const tokenResult = await runMicroBenchmark({
    name: "Database: Token Resolution (getDatabaseToken)",
    fn: () => {
      graph.get(defaultDbToken);
      graph.get(namedDbToken);
    },
    durationMs,
    warmupIterations,
  });
  results.push(tokenResult);

  // 2. Health Check Execution with Latency Sampling
  const conn = graph.get(getDatabaseConnectionToken());
  const healthCheckResult = await runMicroBenchmark({
    name: "Database: Health Check Execution & Latency Sampling",
    fn: async () => {
      // @ts-ignore
      await conn.healthCheck();
    },
    durationMs,
    warmupIterations,
  });
  results.push(healthCheckResult);

  // 3. Error Redaction Overhead
  const sensitiveError = new Error(
    "Failed to connect to postgresql://admin:s3cr3t_pass@db.internal:5432/production",
  );
  const redactResult = await runMicroBenchmark({
    name: "Database: Secret Redaction on Error Diagnostic",
    fn: () => {
      redactDatabaseError(sensitiveError);
    },
    durationMs,
    warmupIterations,
  });
  results.push(redactResult);

  return results;
}
