import { performance } from "node:perf_hooks";

import { redactSecretsInString } from "./redact.js";

import type { HttpResponse } from "@rovixjs/http";

export type HealthCheckStatusType = "healthy" | "degraded" | "unavailable" | "unhealthy";

export interface HealthCheckResult {
  readonly details?: Readonly<Record<string, unknown>> | undefined;
  readonly error?: string | undefined;
  readonly latencyMs: number;
  readonly message?: string | undefined;
  readonly name: string;
  readonly status: HealthCheckStatusType;
  readonly timestamp: number;
}

export interface HealthCheck {
  readonly name: string;
  check(signal?: AbortSignal): Promise<HealthCheckResult> | HealthCheckResult;
}

export interface RegisterHealthCheckOptions {
  readonly critical?: boolean | undefined;
  readonly timeoutMs?: number | undefined;
}

export interface RegisteredHealthCheckEntry extends HealthCheckResult {
  readonly critical: boolean;
}

export interface HealthLivenessReport {
  readonly state?: string | undefined;
  readonly status: "alive";
  readonly timestamp: number;
  readonly uptimeSeconds: number;
}

export interface HealthReadinessReport {
  readonly checks: readonly RegisteredHealthCheckEntry[];
  readonly ready: boolean;
  readonly status: HealthCheckStatusType;
  readonly timestamp: number;
}

export interface HealthCheckRegistryOptions {
  readonly defaultTimeoutMs?: number | undefined;
  readonly failOnDegraded?: boolean | undefined;
  readonly stateProvider?: (() => string) | undefined;
}

export interface HealthCheckHandlersOptions {
  readonly exposeDetails?: boolean | undefined;
  readonly failOnDegraded?: boolean | undefined;
}

interface InternalRegisteredCheck {
  readonly check: HealthCheck;
  readonly critical: boolean;
  readonly timeoutMs: number;
}

function sanitizeDetails(
  details: Readonly<Record<string, unknown>> | undefined,
): Readonly<Record<string, unknown>> | undefined {
  if (details === undefined) {
    return undefined;
  }
  const cleaned = Object.create(null) as Record<string, unknown>;
  for (const [key, value] of Object.entries(details)) {
    const lower = key.toLowerCase();
    if (
      lower.includes("password") ||
      lower.includes("secret") ||
      lower.includes("token") ||
      lower.includes("credential") ||
      lower.includes("url") ||
      lower.includes("dsn") ||
      lower.includes("connectionstring")
    ) {
      cleaned[key] = "[REDACTED]";
    } else if (typeof value === "string") {
      cleaned[key] = redactSecretsInString(value);
    } else {
      cleaned[key] = value;
    }
  }
  return Object.freeze(cleaned);
}

async function runSingleCheck(
  entry: InternalRegisteredCheck,
  parentSignal?: AbortSignal,
): Promise<RegisteredHealthCheckEntry> {
  const start = performance.now();
  const controller = new AbortController();
  const onParentAbort = (): void => {
    controller.abort(parentSignal?.reason);
  };

  if (parentSignal !== undefined) {
    if (parentSignal.aborted) {
      controller.abort(parentSignal.reason);
    } else {
      parentSignal.addEventListener("abort", onParentAbort, { once: true });
    }
  }

  let timeoutHandle: NodeJS.Timeout | undefined;

  try {
    const rawResult = await Promise.race([
      Promise.resolve(entry.check.check(controller.signal)),
      new Promise<never>((_resolve, reject) => {
        timeoutHandle = setTimeout(() => {
          const timeoutError = new Error(
            `Health check "${entry.check.name}" timed out after ${String(entry.timeoutMs)}ms.`,
          );
          controller.abort(timeoutError);
          reject(timeoutError);
        }, entry.timeoutMs);
        if (typeof timeoutHandle.unref === "function") {
          timeoutHandle.unref();
        }
      }),
    ]);

    const latencyMs =
      Number.isFinite(rawResult.latencyMs) && rawResult.latencyMs >= 0
        ? rawResult.latencyMs
        : Math.round((performance.now() - start) * 100) / 100;

    return Object.freeze({
      ...(rawResult.details !== undefined ? { details: sanitizeDetails(rawResult.details) } : {}),
      ...(rawResult.error !== undefined ? { error: redactSecretsInString(rawResult.error) } : {}),
      critical: entry.critical,
      latencyMs,
      ...(rawResult.message !== undefined
        ? { message: redactSecretsInString(rawResult.message) }
        : {}),
      name: entry.check.name,
      status: rawResult.status,
      timestamp: rawResult.timestamp,
    });
  } catch (error) {
    const latencyMs = Math.round((performance.now() - start) * 100) / 100;
    const isTimeout = error instanceof Error && error.message.includes("timed out");
    return Object.freeze({
      critical: entry.critical,
      error: error instanceof Error ? redactSecretsInString(error.message) : "Health check failed",
      latencyMs,
      message: isTimeout
        ? `Health check "${entry.check.name}" timed out.`
        : `Health check "${entry.check.name}" failed.`,
      name: entry.check.name,
      status: "unavailable",
      timestamp: Date.now(),
    });
  } finally {
    if (timeoutHandle !== undefined) {
      clearTimeout(timeoutHandle);
    }
    if (parentSignal !== undefined) {
      parentSignal.removeEventListener("abort", onParentAbort);
    }
  }
}

function computeAggregateStatus(
  results: readonly RegisteredHealthCheckEntry[],
): HealthCheckStatusType {
  if (results.length === 0) {
    return "healthy";
  }

  let hasCriticalFailure = false;
  let hasNonCriticalFailureOrDegraded = false;

  for (const item of results) {
    const isFailure = item.status === "unhealthy" || item.status === "unavailable";
    if (isFailure && item.critical) {
      hasCriticalFailure = true;
    } else if (isFailure || item.status === "degraded") {
      hasNonCriticalFailureOrDegraded = true;
    }
  }

  if (hasCriticalFailure) {
    return "unhealthy";
  }
  if (hasNonCriticalFailureOrDegraded) {
    return "degraded";
  }
  return "healthy";
}

/**
 * Aggregated health-check registry separating liveness and readiness diagnostics
 * across databases, Redis, caches, telemetry exporters, and custom dependencies.
 */
export class HealthCheckRegistry {
  readonly #checks = new Map<string, InternalRegisteredCheck>();
  readonly #defaultTimeoutMs: number;
  readonly #failOnDegraded: boolean;
  readonly #stateProvider: (() => string) | undefined;

  constructor(options: HealthCheckRegistryOptions = {}) {
    this.#defaultTimeoutMs = Math.max(50, Math.trunc(options.defaultTimeoutMs ?? 3000));
    this.#failOnDegraded = options.failOnDegraded ?? false;
    this.#stateProvider = options.stateProvider;
  }

  register(check: HealthCheck, options: RegisterHealthCheckOptions = {}): this {
    if (typeof check.name !== "string" || check.name.trim().length === 0) {
      throw new TypeError("Health check must declare a non-empty name.");
    }
    const timeoutMs = Math.max(50, Math.trunc(options.timeoutMs ?? this.#defaultTimeoutMs));
    this.#checks.set(check.name, {
      check,
      critical: options.critical ?? true,
      timeoutMs,
    });
    return this;
  }

  unregister(name: string): boolean {
    return this.#checks.delete(name);
  }

  list(): readonly string[] {
    return Object.freeze([...this.#checks.keys()]);
  }

  checkLiveness(): HealthLivenessReport {
    const state = this.#stateProvider?.();
    return Object.freeze({
      ...(state !== undefined ? { state } : {}),
      status: "alive",
      timestamp: Date.now(),
      uptimeSeconds: Math.round(process.uptime() * 100) / 100,
    });
  }

  async checkReadiness(
    signal?: AbortSignal,
    failOnDegraded = this.#failOnDegraded,
  ): Promise<HealthReadinessReport> {
    const entries = [...this.#checks.values()];
    const results = await Promise.all(entries.map((entry) => runSingleCheck(entry, signal)));
    const status = computeAggregateStatus(results);
    const ready = status === "healthy" || (status === "degraded" && !failOnDegraded);

    return Object.freeze({
      checks: Object.freeze(results),
      ready,
      status,
      timestamp: Date.now(),
    });
  }
}

export function createHealthRegistry(
  options: HealthCheckRegistryOptions = {},
): HealthCheckRegistry {
  return new HealthCheckRegistry(options);
}

export function createHealthCheck(
  name: string,
  probe: (
    signal?: AbortSignal,
  ) =>
    | Promise<Omit<HealthCheckResult, "latencyMs" | "name" | "timestamp"> | HealthCheckStatusType>
    | Omit<HealthCheckResult, "latencyMs" | "name" | "timestamp">
    | HealthCheckStatusType,
): HealthCheck {
  return Object.freeze({
    name,
    async check(signal?: AbortSignal): Promise<HealthCheckResult> {
      const start = performance.now();
      const result = await probe(signal);
      const latencyMs = Math.round((performance.now() - start) * 100) / 100;
      if (typeof result === "string") {
        return Object.freeze({
          latencyMs,
          name,
          status: result,
          timestamp: Date.now(),
        });
      }
      return Object.freeze({
        ...result,
        latencyMs,
        name,
        timestamp: Date.now(),
      });
    },
  });
}

/**
 * Fast, non-blocking HTTP liveness handler (`GET /health/live`).
 * Never blocks on external infrastructure dependencies.
 */
export function createLivenessHandler(
  registryOrOptions?: HealthCheckRegistry | (() => string),
): () => HttpResponse {
  const registry =
    registryOrOptions instanceof HealthCheckRegistry
      ? registryOrOptions
      : new HealthCheckRegistry({
          ...(typeof registryOrOptions === "function" ? { stateProvider: registryOrOptions } : {}),
        });

  return () => {
    const report = registry.checkLiveness();
    return Object.freeze({
      body: JSON.stringify(report),
      headers: Object.freeze({
        "cache-control": "no-store",
        "content-type": "application/json; charset=utf-8",
      }),
      statusCode: 200,
    });
  };
}

/**
 * HTTP readiness handler (`GET /health/ready`).
 * By default (`exposeDetails: false`), hides internal infrastructure details, hostnames,
 * and error strings so public probes do not leak topology.
 */
export function createReadinessHandler(
  registry: HealthCheckRegistry,
  options: HealthCheckHandlersOptions = {},
): (context?: { readonly request?: { readonly signal?: AbortSignal } }) => Promise<HttpResponse> {
  const exposeDetails = options.exposeDetails ?? process.env["NODE_ENV"] !== "production";

  return async (context) => {
    const report = await registry.checkReadiness(context?.request?.signal, options.failOnDegraded);

    const body = exposeDetails
      ? report
      : {
          checks: report.checks.map((c) => ({
            critical: c.critical,
            name: c.name,
            status: c.status,
          })),
          ready: report.ready,
          status: report.status,
          timestamp: report.timestamp,
        };

    return Object.freeze({
      body: JSON.stringify(body),
      headers: Object.freeze({
        "cache-control": "no-store",
        "content-type": "application/json; charset=utf-8",
      }),
      statusCode: report.ready ? 200 : 503,
    });
  };
}
