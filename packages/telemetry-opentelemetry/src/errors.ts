import { RovixError } from "@rovixjs/core";

export class OtelTelemetryError extends RovixError {
  constructor(code: string, message: string, cause?: unknown) {
    super(code, message, {
      category: "resource",
      cause,
    });
  }
}

export class OtelConfigurationError extends OtelTelemetryError {}
