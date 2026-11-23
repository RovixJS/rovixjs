import {
  defineFeature,
  defineProvider,
  type FeatureDefinition,
  type ProviderDefinition,
} from "@rovixjs-internal/core";

import { createLogger } from "./logger.js";
import { getLoggerToken, LOGGER_TOKEN, REQUEST_LOGGER_TOKEN } from "./tokens.js";

import type { LoggingFeatureOptions } from "./contracts.js";

export function createLoggingFeature(options: LoggingFeatureOptions = {}): FeatureDefinition {
  const featureName = options.name ?? "logging";
  const loggerInstance = options.logger ?? createLogger(options.options);
  const isGlobal = options.global ?? true;

  const loggerToken = getLoggerToken(featureName === "logging" ? "default" : featureName);

  const singletonProvider = defineProvider({
    provide: loggerToken,
    scope: "singleton",
    useValue: loggerInstance,
  });

  const defaultAliasProvider =
    loggerToken !== LOGGER_TOKEN
      ? [
          defineProvider({
            provide: LOGGER_TOKEN,
            scope: "singleton",
            useExisting: loggerToken,
          }),
        ]
      : [];

  const requestLoggerProvider = defineProvider({
    factory: () => loggerInstance,
    provide: REQUEST_LOGGER_TOKEN,
    scope: "request",
  });

  return defineFeature({
    dispose: async () => {
      try {
        await loggerInstance.flush();
      } catch {
        // Observability cleanup must not throw
      }
    },
    exports: [loggerToken, LOGGER_TOKEN, REQUEST_LOGGER_TOKEN],
    global: isGlobal,
    name: featureName,
    providers: [
      singletonProvider as unknown as ProviderDefinition,
      ...(defaultAliasProvider as unknown as ProviderDefinition[]),
      requestLoggerProvider as unknown as ProviderDefinition,
    ],
  });
}
