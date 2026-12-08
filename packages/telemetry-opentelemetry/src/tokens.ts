import { createToken, type Token } from "@rovixjs/core";

import type { OtelTelemetryManager } from "./bridge.js";

export const OTEL_TELEMETRY_TOKEN: Token<OtelTelemetryManager> =
  createToken<OtelTelemetryManager>("otel.telemetryManager");
