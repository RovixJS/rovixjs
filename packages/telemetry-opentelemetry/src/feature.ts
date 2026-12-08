import {
  defineFeature,
  defineProvider,
  type FeatureDefinition,
  type ProviderToken,
} from "@rovixjs/core";

import { createOtelTelemetry, OtelTelemetryManager } from "./bridge.js";
import { OTEL_TELEMETRY_TOKEN } from "./tokens.js";

import type { OpenTelemetryOptions } from "./contracts.js";

export interface OtelTelemetryFeatureOptions extends OpenTelemetryOptions {
  readonly global?: boolean | undefined;
  readonly manager?: OtelTelemetryManager | undefined;
  readonly name?: string | undefined;
}

/**
 * Registers `OtelTelemetryManager` in a RovixJS feature with startup initialization.
 */
export function createOtelTelemetryFeature(
  options: OtelTelemetryFeatureOptions = {},
): FeatureDefinition {
  const manager = options.manager ?? createOtelTelemetry(options);
  const exportsList: ProviderToken[] = [OTEL_TELEMETRY_TOKEN, OtelTelemetryManager];

  return defineFeature({
    exports: exportsList,
    global: options.global ?? true,
    name: options.name ?? "telemetry-opentelemetry",
    providers: [
      defineProvider({
        initialize: async () => {
          await manager.initialize();
        },
        provide: OTEL_TELEMETRY_TOKEN,
        scope: "singleton",
        useValue: manager,
      }),
      defineProvider({
        provide: OtelTelemetryManager,
        scope: "singleton",
        useValue: manager,
      }),
    ],
  });
}
