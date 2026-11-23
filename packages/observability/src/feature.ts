import {
  defineFeature,
  defineProvider,
  type FeatureDefinition,
  type ProviderDefinition,
} from "@rovixjs-internal/core";

import { createObservabilityManager, type ObservabilityManager } from "./middleware.js";
import { METRICS_TOKEN, OBSERVABILITY_TOKEN, TRACER_TOKEN } from "./tokens.js";

import type { ObservabilityOptions } from "./contracts.js";

export interface ObservabilityFeatureOptions extends ObservabilityOptions {
  readonly name?: string | undefined;
  readonly global?: boolean | undefined;
  readonly manager?: ObservabilityManager | undefined;
}

export function createObservabilityFeature(
  options: ObservabilityFeatureOptions = {},
): FeatureDefinition {
  const featureName = options.name ?? "observability";
  const manager = options.manager ?? createObservabilityManager(options);
  const isGlobal = options.global ?? true;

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

  return defineFeature({
    dependencies: [],
    dispose: async () => {
      try {
        await manager.shutdown();
      } catch {
        // Observability cleanup errors must not bubble
      }
    },
    exports: [OBSERVABILITY_TOKEN, TRACER_TOKEN, METRICS_TOKEN],
    global: isGlobal,
    name: featureName,
    providers: [
      managerProvider as unknown as ProviderDefinition,
      tracerProvider as unknown as ProviderDefinition,
      metricsProvider as unknown as ProviderDefinition,
    ],
  });
}
