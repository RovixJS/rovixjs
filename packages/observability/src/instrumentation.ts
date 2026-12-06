import { performance } from "node:perf_hooks";

import { getActiveSpan, getCurrentSpan, getTraceContext } from "./context.js";
import {
  SpanKind,
  SpanStatusCode,
  type Counter,
  type Gauge,
  type Histogram,
  type Span,
  type SpanAttributes,
  type SpanOptions,
  type TraceContext,
} from "./contracts.js";
import { redactSecretsInString } from "./redact.js";

import type { MetricsRegistry } from "./metrics.js";
import type { Tracer } from "./tracer.js";

const DEFAULT_OP_DURATION_BOUNDARIES = Object.freeze([
  0.0005, 0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5,
]);

export interface InfrastructureMetrics {
  readonly authFailureCount: Counter;
  readonly cacheErrorCount: Counter;
  readonly cacheHitCount: Counter;
  readonly cacheMissCount: Counter;
  readonly cacheOperationDuration: Histogram;
  readonly rateLimitRejectedCount: Counter;
  readonly redisConnectionState: Gauge;
  readonly redisOperationDuration: Histogram;
  readonly refreshReuseDetectedCount: Counter;
  readonly sessionOperationCount: Counter;

  recordAuthFailure(method: string, reason?: string): void;
  recordCacheHit(cacheName?: string, namespace?: string): void;
  recordCacheMiss(cacheName?: string, namespace?: string): void;
  recordCacheOperation(
    operation: "delete" | "get" | "invalidate" | "set",
    durationMs: number,
    status: "error" | "ok",
    cacheName?: string,
  ): void;
  recordRateLimitRejected(scope?: string): void;
  recordRedisConnectionState(connectionName: string, stateCode: 0 | 1 | 2): void;
  recordRedisOperation(operation: string, durationMs: number, status: "error" | "ok"): void;
  recordRefreshReuseDetected(outcome?: "revoked_family" | "error"): void;
  recordSessionOperation(
    operation: "create" | "destroy" | "get" | "rotate" | "touch",
    outcome: "error" | "hit" | "miss" | "ok",
  ): void;
}

function boundLabel(value: string | undefined, fallback: string): string {
  if (value === undefined || value.trim().length === 0) {
    return fallback;
  }
  const normalized = value.trim().slice(0, 64);
  return normalized.replace(/[^a-zA-Z0-9_.:-]/g, "_");
}

/**
 * Registers bounded-cardinality metrics for Redis, cache, rate limiting, and authentication.
 */
export function createInfrastructureMetrics(registry: MetricsRegistry): InfrastructureMetrics {
  const redisOperationDuration = registry.createHistogram("rovix.redis.operation.duration", {
    boundaries: DEFAULT_OP_DURATION_BOUNDARIES,
    description: "Duration of Redis commands in seconds.",
    unit: "s",
  });
  const redisConnectionState = registry.createGauge("rovix.redis.connection.state", {
    description: "Redis connection readiness state (0=unavailable, 1=degraded, 2=healthy).",
  });
  const cacheHitCount = registry.createCounter("rovix.cache.hit.count", {
    description: "Total number of cache hits.",
  });
  const cacheMissCount = registry.createCounter("rovix.cache.miss.count", {
    description: "Total number of cache misses.",
  });
  const cacheErrorCount = registry.createCounter("rovix.cache.error.count", {
    description: "Total number of cache operation errors.",
  });
  const cacheOperationDuration = registry.createHistogram("rovix.cache.operation.duration", {
    boundaries: DEFAULT_OP_DURATION_BOUNDARIES,
    description: "Duration of cache operations in seconds.",
    unit: "s",
  });
  const rateLimitRejectedCount = registry.createCounter("rovix.rate_limit.rejected.count", {
    description: "Total number of requests rejected by rate limiting.",
  });
  const authFailureCount = registry.createCounter("rovix.auth.failure.count", {
    description: "Total number of authentication failures.",
  });
  const refreshReuseDetectedCount = registry.createCounter("rovix.auth.refresh_reuse.count", {
    description: "Total number of refresh-token reuse / replay detections.",
  });
  const sessionOperationCount = registry.createCounter("rovix.auth.session.operation.count", {
    description: "Total number of session store operations.",
  });

  return Object.freeze({
    authFailureCount,
    cacheErrorCount,
    cacheHitCount,
    cacheMissCount,
    cacheOperationDuration,
    rateLimitRejectedCount,
    redisConnectionState,
    redisOperationDuration,
    refreshReuseDetectedCount,
    sessionOperationCount,

    recordAuthFailure(method: string, reason = "unauthorized"): void {
      authFailureCount.add(1, {
        method: boundLabel(method, "unknown"),
        reason: boundLabel(reason, "unauthorized"),
      });
    },

    recordCacheHit(cacheName = "default", namespace = "default"): void {
      cacheHitCount.add(1, {
        cache: boundLabel(cacheName, "default"),
        namespace: boundLabel(namespace, "default"),
      });
    },

    recordCacheMiss(cacheName = "default", namespace = "default"): void {
      cacheMissCount.add(1, {
        cache: boundLabel(cacheName, "default"),
        namespace: boundLabel(namespace, "default"),
      });
    },

    recordCacheOperation(
      operation: "delete" | "get" | "invalidate" | "set",
      durationMs: number,
      status: "error" | "ok",
      cacheName = "default",
    ): void {
      const safeName = boundLabel(cacheName, "default");
      cacheOperationDuration.record(Math.max(0, durationMs) / 1000, {
        cache: safeName,
        operation,
        status,
      });
      if (status === "error") {
        cacheErrorCount.add(1, {
          cache: safeName,
          operation,
        });
      }
    },

    recordRateLimitRejected(scope = "global"): void {
      rateLimitRejectedCount.add(1, {
        scope: boundLabel(scope, "global"),
      });
    },

    recordRedisConnectionState(connectionName: string, stateCode: 0 | 1 | 2): void {
      redisConnectionState.set(stateCode, {
        connection: boundLabel(connectionName, "default"),
      });
    },

    recordRedisOperation(operation: string, durationMs: number, status: "error" | "ok"): void {
      redisOperationDuration.record(Math.max(0, durationMs) / 1000, {
        operation: boundLabel(operation, "command"),
        status,
      });
    },

    recordRefreshReuseDetected(outcome: "revoked_family" | "error" = "revoked_family"): void {
      refreshReuseDetectedCount.add(1, { outcome });
    },

    recordSessionOperation(
      operation: "create" | "destroy" | "get" | "rotate" | "touch",
      outcome: "error" | "hit" | "miss" | "ok",
    ): void {
      sessionOperationCount.add(1, { operation, outcome });
    },
  });
}

export interface TraceOperationOptions {
  readonly attributes?: SpanAttributes | undefined;
  readonly kind?: SpanKind | undefined;
  readonly parent?: TraceContext | undefined;
  readonly target?: object | undefined;
}

/**
 * Executes an operation within a child span parented to an explicit context,
 * request target, or active AsyncLocalStorage span.
 */
export async function traceOperation<T>(
  tracer: Tracer,
  name: string,
  fn: (span: Span) => Promise<T> | T,
  options: TraceOperationOptions = {},
): Promise<T> {
  const parent =
    options.parent ??
    (options.target !== undefined
      ? (getActiveSpan(options.target)?.spanContext ?? getTraceContext(options.target))
      : undefined) ??
    getCurrentSpan()?.spanContext;

  const spanOptions: SpanOptions = {
    ...(options.attributes !== undefined ? { attributes: { ...options.attributes } } : {}),
    kind: options.kind ?? SpanKind.INTERNAL,
    ...(parent !== undefined ? { parent } : {}),
  };

  const start = performance.now();
  return tracer.startActiveSpan(
    name,
    async (span) => {
      try {
        const result = await fn(span);
        if (span.status.code === SpanStatusCode.UNSET) {
          span.setStatus({ code: SpanStatusCode.OK });
        }
        return result;
      } catch (error) {
        span.recordException(error);
        span.setStatus({
          code: SpanStatusCode.ERROR,
          message:
            error instanceof Error ? redactSecretsInString(error.message) : "Operation failed",
        });
        throw error;
      } finally {
        span.setAttribute(
          "operation.duration_ms",
          Math.round((performance.now() - start) * 100) / 100,
        );
      }
    },
    spanOptions,
    parent,
  );
}
