import type {
  ClassConstructor,
  CoreLogEvent,
  CoreLogger,
  FeatureDefinition,
  FeatureOverride,
  InferInjectedValues,
  ProviderOverride,
  ProviderScope,
  ProviderToken,
} from "@rovixjs/core";

/**
 * Log severity levels supported by {@link CoreLogger}.
 */
export type TestLogLevel = "debug" | "error" | "info" | "warn";

/**
 * Deterministic injectable clock for testing time-dependent components without
 * mutating global timers or `Date`.
 */
export interface FakeClock {
  advanceBy(ms: number): number;
  date(): Date;
  isoString(): string;
  now(): number;
  reset(): number;
  setTime(epochOrDate: number | Date): number;
}

/**
 * Create a {@link FakeClock} starting at `initialTime` (defaults to `2026-01-01T00:00:00.000Z`).
 */
export function createFakeClock(initialTime: number | Date = Date.UTC(2026, 0, 1)): FakeClock {
  const initialMs = initialTime instanceof Date ? initialTime.getTime() : initialTime;
  if (!Number.isFinite(initialMs)) {
    throw new RangeError("FakeClock initial time must be a finite number or valid Date.");
  }

  let currentMs = initialMs;

  return {
    advanceBy(ms: number): number {
      if (!Number.isFinite(ms) || ms < 0) {
        throw new RangeError("FakeClock.advanceBy(ms) requires a finite non-negative number.");
      }
      currentMs += ms;
      return currentMs;
    },
    date(): Date {
      return new Date(currentMs);
    },
    isoString(): string {
      return new Date(currentMs).toISOString();
    },
    now(): number {
      return currentMs;
    },
    reset(): number {
      currentMs = initialMs;
      return currentMs;
    },
    setTime(epochOrDate: number | Date): number {
      const nextMs = epochOrDate instanceof Date ? epochOrDate.getTime() : epochOrDate;
      if (!Number.isFinite(nextMs)) {
        throw new RangeError("FakeClock.setTime() requires a finite number or valid Date.");
      }
      currentMs = nextMs;
      return currentMs;
    },
  };
}

/**
 * Structured log entry captured by {@link TestLogger}.
 */
export interface CapturedLogEntry {
  readonly event: CoreLogEvent;
  readonly level: TestLogLevel;
  readonly timestamp: number;
}

/**
 * In-memory {@link CoreLogger} implementation for asserting lifecycle and diagnostic logs.
 */
export interface TestLogger extends CoreLogger {
  readonly entries: readonly CapturedLogEntry[];
  byEvent(eventName: string): readonly CapturedLogEntry[];
  byLevel(level: TestLogLevel): readonly CapturedLogEntry[];
  clear(): void;
  find(predicate: (entry: CapturedLogEntry) => boolean): CapturedLogEntry | undefined;
  hasEvent(eventName: string): boolean;
}

/**
 * Options for {@link createTestLogger}.
 */
export interface CreateTestLoggerOptions {
  readonly clock?: (() => number) | undefined;
  readonly forwardTo?: CoreLogger | undefined;
}

/**
 * Create an in-memory {@link TestLogger} compatible with Core `logger` options.
 */
export function createTestLogger(options: CreateTestLoggerOptions = {}): TestLogger {
  const entries: CapturedLogEntry[] = [];
  const clock = options.clock ?? Date.now;
  const forwardTo = options.forwardTo;

  const record = (level: TestLogLevel, event: CoreLogEvent): void => {
    entries.push(
      Object.freeze({
        event: Object.freeze({ ...event }),
        level,
        timestamp: clock(),
      }),
    );

    try {
      if (level === "debug") {
        forwardTo?.debug?.(event);
      } else if (level === "info") {
        forwardTo?.info?.(event);
      } else if (level === "warn") {
        forwardTo?.warn?.(event);
      } else {
        forwardTo?.error?.(event);
      }
    } catch {
      // Forwarding diagnostics must not alter test logger behavior.
    }
  };

  return {
    get entries(): readonly CapturedLogEntry[] {
      return Object.freeze([...entries]);
    },
    byEvent(eventName: string): readonly CapturedLogEntry[] {
      return Object.freeze(entries.filter((entry) => entry.event.event === eventName));
    },
    byLevel(level: TestLogLevel): readonly CapturedLogEntry[] {
      return Object.freeze(entries.filter((entry) => entry.level === level));
    },
    clear(): void {
      entries.length = 0;
    },
    debug(event: CoreLogEvent): void {
      record("debug", event);
    },
    error(event: CoreLogEvent): void {
      record("error", event);
    },
    find(predicate: (entry: CapturedLogEntry) => boolean): CapturedLogEntry | undefined {
      return entries.find(predicate);
    },
    hasEvent(eventName: string): boolean {
      return entries.some((entry) => entry.event.event === eventName);
    },
    info(event: CoreLogEvent): void {
      record("info", event);
    },
    warn(event: CoreLogEvent): void {
      record("warn", event);
    },
  };
}

/**
 * Type-safe helper to create a value {@link ProviderOverride}.
 */
export function overrideValue<T>(token: ProviderToken<T>, useValue: T): ProviderOverride<T> {
  return Object.freeze({
    action: "replace" as const,
    token,
    useValue,
  });
}

/**
 * Type-safe helper to create a class {@link ProviderOverride}.
 */
export function overrideClass<T>(
  token: ProviderToken<T>,
  useClass: ClassConstructor<T>,
  options: {
    readonly inject?: readonly ProviderToken[] | undefined;
    readonly scope?: ProviderScope | undefined;
  } = {},
): ProviderOverride<T> {
  const staticInject = (useClass as unknown as Record<string, unknown>)["inject"] as
    readonly ProviderToken[] | undefined;
  const inject = options.inject ?? staticInject;

  return Object.freeze({
    action: "replace" as const,
    ...(inject !== undefined ? { inject: Object.freeze([...inject]) } : {}),
    ...(options.scope !== undefined ? { scope: options.scope } : {}),
    token,
    useClass,
  });
}

/**
 * Type-safe helper to create a factory {@link ProviderOverride}.
 */
export function overrideFactory<T, const TTokens extends readonly ProviderToken[] = readonly []>(
  token: ProviderToken<T>,
  factory: (...dependencies: InferInjectedValues<TTokens>) => Promise<T> | T,
  options: {
    readonly inject?: TTokens | undefined;
    readonly scope?: ProviderScope | undefined;
  } = {},
): ProviderOverride<T> {
  return Object.freeze({
    action: "replace" as const,
    factory: factory as (...dependencies: readonly unknown[]) => Promise<T> | T,
    ...(options.inject !== undefined ? { inject: Object.freeze([...options.inject]) } : {}),
    ...(options.scope !== undefined ? { scope: options.scope } : {}),
    token,
  });
}

/**
 * Helper to create a disable {@link FeatureOverride}.
 */
export function disableFeature(feature: string): FeatureOverride {
  return Object.freeze({
    action: "disable" as const,
    feature,
  });
}

/**
 * Helper to create a replacement {@link FeatureOverride}.
 */
export function replaceFeature(feature: string, replacement: FeatureDefinition): FeatureOverride {
  return Object.freeze({
    action: "replace" as const,
    feature,
    with: replacement,
  });
}
