export type {
  OpenTelemetryOptions,
  OtelActiveSpanHandle,
  OtelApiModule,
  OtelAttributes,
  OtelAttributeValue,
  OtelContextLike,
  OtelCounterLike,
  OtelHistogramLike,
  OtelHttpInstruments,
  OtelMeterLike,
  OtelMeterProviderLike,
  OtelSpanContextLike,
  OtelSpanLike,
  OtelSpanOptionsLike,
  OtelSpanStatusLike,
  OtelTracerLike,
  OtelTracerProviderLike,
  OtelUpDownCounterLike,
} from "./contracts.js";

export { OtelConfigurationError, OtelTelemetryError } from "./errors.js";

export {
  createOtelTelemetry,
  loadOtelApi,
  openTelemetry,
  OtelSpanBridgeExporter,
  OtelTelemetryManager,
} from "./bridge.js";

export { OTEL_TELEMETRY_TOKEN } from "./tokens.js";

export { createOtelTelemetryFeature, type OtelTelemetryFeatureOptions } from "./feature.js";
