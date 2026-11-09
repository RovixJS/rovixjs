import type { RovixDiagnostic } from "./errors.js";

export type CoreLogLevel = "debug" | "error" | "info" | "warn";

export interface CoreLogEvent {
  readonly diagnostic?: RovixDiagnostic;
  readonly event: string;
  readonly resource?: string;
  readonly state?: string;
}

/**
 * Minimal structured boundary implemented by Pino or another logger adapter.
 * It intentionally does not define a full logging API.
 */
export interface CoreLogger {
  debug?(event: CoreLogEvent): void;
  error?(event: CoreLogEvent): void;
  info?(event: CoreLogEvent): void;
  warn?(event: CoreLogEvent): void;
}

export function emitCoreLog(
  logger: CoreLogger | undefined,
  level: CoreLogLevel,
  event: CoreLogEvent,
): void {
  try {
    logger?.[level]?.(Object.freeze({ ...event }));
  } catch {
    // Observability must not change lifecycle correctness.
  }
}
