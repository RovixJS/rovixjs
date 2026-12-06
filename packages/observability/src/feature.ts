import { defineFeature, defineProvider, type FeatureDefinition } from "@rovixjs/core";

import {
  HealthCheckRegistry,
  type HealthCheck,
  type RegisterHealthCheckOptions,
} from "./health.js";
import { createInfrastructureMetrics } from "./instrumentation.js";
import { createObservabilityManager, type ObservabilityManager } from "./middleware.js";
import {
  HEALTH_REGISTRY_TOKEN,
  INFRASTRUCTURE_METRICS_TOKEN,
  METRICS_TOKEN,
  OBSERVABILITY_TOKEN,
  TRACER_TOKEN,
} from "./tokens.js";

import type { ObservabilityOptions } from "./contracts.js";

export interface ObservabilityHealthCheckEntry {
  readonly check: HealthCheck;
  readonly options?: RegisterHealthCheckOptions | undefined;
}

export interface ObservabilityFeatureOptions extends ObservabilityOptions {
  readonly name?: string | undefined;
  readonly global?: boolean | undefined;
  readonly manager?: ObservabilityManager | undefined;
  readonly healthRegistry?: HealthCheckRegistry | undefined;
  readonly healthChecks?: readonly (HealthCheck | ObservabilityHealthCheckEntry)[] | undefined;
}

export function createObservabilityFeature(
  options: ObservabilityFeatureOptions = {},
): FeatureDefinition {
  const featureName = options.name ?? "observability";
  const manager = options.manager ?? createObservabilityManager(options);
  const isGlobal = options.global ?? true;
  const healthRegistry = options.healthRegistry ?? new HealthCheckRegistry();
  const infraMetrics = createInfrastructureMetrics(manager.metrics);

  if (options.healthChecks !== undefined) {
    for (const entry of options.healthChecks) {
      if ("check" in entry && "name" in entry && typeof entry.check === "function") {
        healthRegistry.register(entry);
      } else {
        const wrapped = entry as ObservabilityHealthCheckEntry;
        healthRegistry.register(wrapped.check, wrapped.options);
      }
    }
  }

  const managerProvider = defineProvider({
    provide: OBSERVABILITY_TOKEN,
    scope: "singleton",
    useValue: manager,
  });

  const tracerProvider = defineProvider({
    provide: TRACER_TOKEN,
    scope: "singleton",
    useValue: manager.tracer,
  });

  const metricsProvider = defineProvider({
    provide: METRICS_TOKEN,
    scope: "singleton",
    useValue: manager.metrics,
  });

  const healthProvider = defineProvider({
    provide: HEALTH_REGISTRY_TOKEN,
    scope: "singleton",
    useValue: healthRegistry,
  });

  const infraMetricsProvider = defineProvider({
    provide: INFRASTRUCTURE_METRICS_TOKEN,
    scope: "singleton",
    useValue: infraMetrics,
  });

  return defineFeature({
    dependencies: [],
    dispose: async () => {
      try {
        await manager.shutdown();
      } catch {
        // Observability cleanup errors must not bubble
      }
    },
    exports: [
      OBSERVABILITY_TOKEN,
      TRACER_TOKEN,
      METRICS_TOKEN,
      HEALTH_REGISTRY_TOKEN,
      INFRASTRUCTURE_METRICS_TOKEN,
    ],
    global: isGlobal,
    name: featureName,
    providers: [
      managerProvider,
      tracerProvider,
      metricsProvider,
      healthProvider,
      infraMetricsProvider,
    ],
  });
}
