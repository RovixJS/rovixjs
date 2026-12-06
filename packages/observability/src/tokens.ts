import { createToken, type Token } from "@rovixjs/core";

import type { HealthCheckRegistry } from "./health.js";
import type { InfrastructureMetrics } from "./instrumentation.js";
import type { MetricsRegistry } from "./metrics.js";
import type { ObservabilityManager } from "./middleware.js";
import type { Tracer } from "./tracer.js";

export const OBSERVABILITY_TOKEN: Token<ObservabilityManager> =
  createToken<ObservabilityManager>("observability.manager");

export const TRACER_TOKEN: Token<Tracer> = createToken<Tracer>("observability.tracer");

export const METRICS_TOKEN: Token<MetricsRegistry> =
  createToken<MetricsRegistry>("observability.metrics");

export const HEALTH_REGISTRY_TOKEN: Token<HealthCheckRegistry> = createToken<HealthCheckRegistry>(
  "observability.healthRegistry",
);

export const INFRASTRUCTURE_METRICS_TOKEN: Token<InfrastructureMetrics> =
  createToken<InfrastructureMetrics>("observability.infrastructureMetrics");
