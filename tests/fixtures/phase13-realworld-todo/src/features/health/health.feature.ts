import { type FeatureDefinition } from "@rovixjs/core";
import { createDatabaseHealthCheck, getDatabaseConnectionToken } from "@rovixjs/database";
import { defineFeature } from "@rovixjs/node";
import { createPrometheusMetricsHandler, type ObservabilityManager } from "@rovixjs/observability";

export function createHealthFeature(
  observabilityManager?: ObservabilityManager,
): FeatureDefinition {
  const dbConnToken = getDatabaseConnectionToken("default");

  return defineFeature({
    name: "health",
    routes(routes, container) {
      routes.get("/health/live", (ctx) =>
        ctx.json({
          status: "ok",
          timestamp: Date.now(),
        }),
      );

      routes.get("/health/ready", async (ctx) => {
        if (!container.has(dbConnToken)) {
          return ctx.json({ database: "unconfigured", status: "ready", timestamp: Date.now() });
        }
        const connection = container.get(dbConnToken);
        const health = await createDatabaseHealthCheck(connection).check();
        const ready = health.status === "healthy";
        return ctx.json(
          {
            database: health,
            status: ready ? "ready" : "degraded",
            timestamp: Date.now(),
          },
          ready ? 200 : 503,
        );
      });

      if (observabilityManager !== undefined) {
        routes.get("/metrics", createPrometheusMetricsHandler(observabilityManager.metrics));
      }
    },
  });
}
