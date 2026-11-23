import { createToken, type Token } from "@rovixjs-internal/core";

import type { MetricsRegistry } from "./metrics.js";
import type { ObservabilityManager } from "./middleware.js";
import type { Tracer } from "./tracer.js";

export const OBSERVABILITY_TOKEN: Token<ObservabilityManager> =
  createToken<ObservabilityManager>("observability.manager");

export const TRACER_TOKEN: Token<Tracer> = createToken<Tracer>("observability.tracer");

export const METRICS_TOKEN: Token<MetricsRegistry> =
  createToken<MetricsRegistry>("observability.metrics");
