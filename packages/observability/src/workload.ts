import { SpanKind, type Counter, type Gauge, type Histogram } from "./contracts.js";
import { traceOperation } from "./instrumentation.js";
import { parseTraceParent } from "./w3c.js";

import type { MetricsRegistry } from "./metrics.js";
import type { Tracer } from "./tracer.js";

const JOB_DURATION_BOUNDARIES = Object.freeze([
  0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60,
]);

function boundWorkloadLabel(value: string | undefined, fallback: string): string {
  if (value === undefined || value.trim().length === 0) {
    return fallback;
  }
  return value
    .trim()
    .slice(0, 64)
    .replace(/[^a-zA-Z0-9_.:-]/g, "_");
}

export interface WorkloadMetrics {
  readonly activeSseConnections: Gauge;
  readonly activeWorkers: Gauge;
  readonly jobsCompletedCount: Counter;
  readonly jobsDeadLetterCount: Counter;
  readonly jobsEnqueuedCount: Counter;
  readonly jobsFailedCount: Counter;
  readonly jobsProcessingDuration: Histogram;
  readonly jobsRetriedCount: Counter;
  readonly jobsWaitingDuration: Histogram;
  readonly queueDepth: Gauge;
  readonly schedulerExecutionCount: Counter;
  readonly streamDeliveryFailuresCount: Counter;

  recordJobCompleted(queue: string, jobName: string, durationMs: number): void;
  recordJobDeadLetter(queue: string, jobName: string): void;
  recordJobEnqueued(queue: string, jobName: string): void;
  recordJobFailed(queue: string, jobName: string, durationMs: number): void;
  recordJobRetried(queue: string, jobName: string): void;
  recordJobWaitingDuration(queue: string, jobName: string, waitingMs: number): void;
  recordQueueDepth(queue: string, depth: number): void;
  recordSchedulerExecution(scheduleName: string, outcome: "enqueued" | "skipped" | "error"): void;
  recordStreamConnectionChange(streamName: string, delta: 1 | -1): void;
  recordStreamDeliveryFailure(reason: string): void;
  recordWorkerActiveChange(queue: string, delta: number): void;
}

/**
 * Registers bounded-cardinality metrics for background jobs, queues, schedulers, and SSE streams.
 * Labels are strictly bounded to queue/job/schedule/reason names (never job IDs or payloads).
 */
export function createWorkloadMetrics(registry: MetricsRegistry): WorkloadMetrics {
  const jobsEnqueuedCount = registry.createCounter("rovix.jobs.enqueued.count", {
    description: "Total number of background jobs enqueued.",
  });
  const jobsCompletedCount = registry.createCounter("rovix.jobs.completed.count", {
    description: "Total number of background jobs completed.",
  });
  const jobsFailedCount = registry.createCounter("rovix.jobs.failed.count", {
    description: "Total number of background job execution failures.",
  });
  const jobsRetriedCount = registry.createCounter("rovix.jobs.retried.count", {
    description: "Total number of background job retry attempts scheduled.",
  });
  const jobsDeadLetterCount = registry.createCounter("rovix.jobs.dead_letter.count", {
    description: "Total number of background jobs moved to the dead-letter queue.",
  });
  const activeWorkers = registry.createGauge("rovix.jobs.active_workers", {
    description: "Current number of active job executions across workers.",
  });
  const queueDepth = registry.createGauge("rovix.jobs.queue.depth", {
    description: "Observed queue depth (waiting + delayed).",
  });
  const jobsProcessingDuration = registry.createHistogram("rovix.jobs.processing.duration", {
    boundaries: JOB_DURATION_BOUNDARIES,
    description: "Duration of job handler execution in seconds.",
    unit: "s",
  });
  const jobsWaitingDuration = registry.createHistogram("rovix.jobs.waiting.duration", {
    boundaries: JOB_DURATION_BOUNDARIES,
    description: "Queue waiting duration before job start in seconds.",
    unit: "s",
  });
  const schedulerExecutionCount = registry.createCounter("rovix.scheduler.execution.count", {
    description: "Total number of scheduler trigger evaluations.",
  });
  const activeSseConnections = registry.createGauge("rovix.stream.connections.active", {
    description: "Current number of active SSE stream subscriptions.",
  });
  const streamDeliveryFailuresCount = registry.createCounter(
    "rovix.stream.delivery.failures.count",
    {
      description: "Total number of SSE stream delivery or backpressure failures.",
    },
  );

  return Object.freeze({
    activeSseConnections,
    activeWorkers,
    jobsCompletedCount,
    jobsDeadLetterCount,
    jobsEnqueuedCount,
    jobsFailedCount,
    jobsProcessingDuration,
    jobsRetriedCount,
    jobsWaitingDuration,
    queueDepth,
    schedulerExecutionCount,
    streamDeliveryFailuresCount,

    recordJobCompleted(queue: string, jobName: string, durationMs: number): void {
      const q = boundWorkloadLabel(queue, "default");
      const j = boundWorkloadLabel(jobName, "unknown");
      jobsCompletedCount.add(1, { job: j, queue: q });
      jobsProcessingDuration.record(Math.max(0, durationMs) / 1000, {
        job: j,
        queue: q,
        status: "ok",
      });
    },

    recordJobDeadLetter(queue: string, jobName: string): void {
      jobsDeadLetterCount.add(1, {
        job: boundWorkloadLabel(jobName, "unknown"),
        queue: boundWorkloadLabel(queue, "default"),
      });
    },

    recordJobEnqueued(queue: string, jobName: string): void {
      jobsEnqueuedCount.add(1, {
        job: boundWorkloadLabel(jobName, "unknown"),
        queue: boundWorkloadLabel(queue, "default"),
      });
    },

    recordJobFailed(queue: string, jobName: string, durationMs: number): void {
      const q = boundWorkloadLabel(queue, "default");
      const j = boundWorkloadLabel(jobName, "unknown");
      jobsFailedCount.add(1, { job: j, queue: q });
      jobsProcessingDuration.record(Math.max(0, durationMs) / 1000, {
        job: j,
        queue: q,
        status: "error",
      });
    },

    recordJobRetried(queue: string, jobName: string): void {
      jobsRetriedCount.add(1, {
        job: boundWorkloadLabel(jobName, "unknown"),
        queue: boundWorkloadLabel(queue, "default"),
      });
    },

    recordJobWaitingDuration(queue: string, jobName: string, waitingMs: number): void {
      jobsWaitingDuration.record(Math.max(0, waitingMs) / 1000, {
        job: boundWorkloadLabel(jobName, "unknown"),
        queue: boundWorkloadLabel(queue, "default"),
      });
    },

    recordQueueDepth(queue: string, depth: number): void {
      queueDepth.set(Math.max(0, depth), { queue: boundWorkloadLabel(queue, "default") });
    },

    recordSchedulerExecution(
      scheduleName: string,
      outcome: "enqueued" | "skipped" | "error",
    ): void {
      schedulerExecutionCount.add(1, {
        outcome,
        schedule: boundWorkloadLabel(scheduleName, "unknown"),
      });
    },

    recordStreamConnectionChange(streamName: string, delta: 1 | -1): void {
      activeSseConnections.add(delta, { stream: boundWorkloadLabel(streamName, "default") });
    },

    recordStreamDeliveryFailure(reason: string): void {
      streamDeliveryFailuresCount.add(1, { reason: boundWorkloadLabel(reason, "unknown") });
    },

    recordWorkerActiveChange(queue: string, delta: number): void {
      activeWorkers.add(delta, { queue: boundWorkloadLabel(queue, "default") });
    },
  });
}

/**
 * Creates structural `JobTelemetryHooks` compatible with `@rovixjs/jobs` without adding a
 * hard dependency between `@rovixjs/observability` and `@rovixjs/jobs`.
 */
export function createJobTelemetryHooks(
  workloadMetrics: WorkloadMetrics,
  tracer?: Tracer,
): {
  onCompleted(queue: string, jobName: string, durationMs: number): void;
  onDeadLetter(queue: string, jobName: string): void;
  onEnqueued(queue: string, jobName: string): void;
  onFailed(queue: string, jobName: string, durationMs: number): void;
  onQueueDepth(queue: string, depth: number): void;
  onRetried(queue: string, jobName: string): void;
  onSchedulerExecution(scheduleName: string, outcome: "enqueued" | "skipped" | "error"): void;
  onWorkerActiveChange(queue: string, _workerId: string, delta: number): void;
  withJobSpan<T>(
    operation: "enqueue" | "process" | "schedule",
    attributes: {
      readonly jobId?: string | undefined;
      readonly jobName: string;
      readonly queue: string;
      readonly traceparent?: string | undefined;
    },
    fn: () => Promise<T>,
  ): Promise<T>;
} {
  return {
    onCompleted(queue, jobName, durationMs) {
      workloadMetrics.recordJobCompleted(queue, jobName, durationMs);
    },
    onDeadLetter(queue, jobName) {
      workloadMetrics.recordJobDeadLetter(queue, jobName);
    },
    onEnqueued(queue, jobName) {
      workloadMetrics.recordJobEnqueued(queue, jobName);
    },
    onFailed(queue, jobName, durationMs) {
      workloadMetrics.recordJobFailed(queue, jobName, durationMs);
    },
    onQueueDepth(queue, depth) {
      workloadMetrics.recordQueueDepth(queue, depth);
    },
    onRetried(queue, jobName) {
      workloadMetrics.recordJobRetried(queue, jobName);
    },
    onSchedulerExecution(scheduleName, outcome) {
      workloadMetrics.recordSchedulerExecution(scheduleName, outcome);
    },
    onWorkerActiveChange(queue, _workerId, delta) {
      workloadMetrics.recordWorkerActiveChange(queue, delta);
    },
    async withJobSpan<T>(
      operation: "enqueue" | "process" | "schedule",
      attributes: {
        readonly jobId?: string | undefined;
        readonly jobName: string;
        readonly queue: string;
        readonly traceparent?: string | undefined;
      },
      fn: () => Promise<T>,
    ): Promise<T> {
      if (tracer === undefined) {
        return fn();
      }
      const parent = parseTraceParent(attributes.traceparent);
      return traceOperation(
        tracer,
        `jobs.${operation} ${boundWorkloadLabel(attributes.jobName, "job")}`,
        async () => fn(),
        {
          attributes: {
            "messaging.destination.name": boundWorkloadLabel(attributes.queue, "default"),
            "messaging.operation": operation,
            "rovix.job.name": boundWorkloadLabel(attributes.jobName, "unknown"),
          },
          kind: operation === "process" ? SpanKind.CONSUMER : SpanKind.PRODUCER,
          ...(parent !== undefined ? { parent } : {}),
        },
      );
    },
  };
}

/**
 * Creates structural `StreamTelemetryHooks` compatible with `@rovixjs/stream`.
 */
export function createStreamTelemetryHooks(
  workloadMetrics: WorkloadMetrics,
  streamName = "default",
): {
  onConnectionClosed(): void;
  onConnectionOpened(): void;
  onDeliveryFailure(reason: string): void;
} {
  return {
    onConnectionClosed() {
      workloadMetrics.recordStreamConnectionChange(streamName, -1);
    },
    onConnectionOpened() {
      workloadMetrics.recordStreamConnectionChange(streamName, 1);
    },
    onDeliveryFailure(reason: string) {
      workloadMetrics.recordStreamDeliveryFailure(reason);
    },
  };
}

export interface WebSocketMetrics {
  readonly abnormalDisconnectsCount: Counter;
  readonly activeConnections: Gauge;
  readonly backpressureCount: Counter;
  readonly connectionDuration: Histogram;
  readonly connectionRejectionsCount: Counter;
  readonly messageFailuresCount: Counter;
  readonly messagesReceivedCount: Counter;
  readonly messagesSentCount: Counter;
  readonly totalConnectionsCount: Counter;

  recordBackpressure(route: string, policy: string): void;
  recordConnectionAccepted(route: string): void;
  recordConnectionClosed(route: string, durationMs: number, code: number, abnormal: boolean): void;
  recordConnectionRejected(route: string, reason: string): void;
  recordMessageFailed(route: string, reason: string): void;
  recordMessageReceived(route: string, kind: "text" | "binary"): void;
  recordMessageSent(route: string, kind: "text" | "binary"): void;
}

/**
 * Registers bounded-cardinality metrics for WebSocket connections, messages,
 * rejections, abnormal disconnects, connection durations, and backpressure events.
 * Labels are strictly bounded to normalized route patterns, kinds, and reason codes
 * (never connection IDs, user IDs, or message payloads).
 */
export function createWebSocketMetrics(registry: MetricsRegistry): WebSocketMetrics {
  const activeConnections = registry.createGauge("rovix.websocket.connections.active", {
    description: "Current number of active WebSocket connections.",
  });
  const totalConnectionsCount = registry.createCounter("rovix.websocket.connections.total", {
    description: "Total number of accepted WebSocket connections.",
  });
  const connectionRejectionsCount = registry.createCounter("rovix.websocket.connections.rejected", {
    description: "Total number of rejected WebSocket upgrade attempts.",
  });
  const messagesReceivedCount = registry.createCounter("rovix.websocket.messages.received", {
    description: "Total number of WebSocket messages received.",
  });
  const messagesSentCount = registry.createCounter("rovix.websocket.messages.sent", {
    description: "Total number of WebSocket messages sent.",
  });
  const messageFailuresCount = registry.createCounter("rovix.websocket.messages.failed", {
    description: "Total number of WebSocket message processing or validation failures.",
  });
  const connectionDuration = registry.createHistogram("rovix.websocket.connection.duration", {
    boundaries: JOB_DURATION_BOUNDARIES,
    description: "WebSocket connection lifetime duration in seconds.",
    unit: "s",
  });
  const abnormalDisconnectsCount = registry.createCounter("rovix.websocket.disconnects.abnormal", {
    description: "Total number of abnormal WebSocket disconnections.",
  });
  const backpressureCount = registry.createCounter("rovix.websocket.backpressure.count", {
    description: "Total number of WebSocket backpressure events.",
  });

  return Object.freeze({
    abnormalDisconnectsCount,
    activeConnections,
    backpressureCount,
    connectionDuration,
    connectionRejectionsCount,
    messageFailuresCount,
    messagesReceivedCount,
    messagesSentCount,
    totalConnectionsCount,

    recordBackpressure(route: string, policy: string): void {
      backpressureCount.add(1, {
        policy: boundWorkloadLabel(policy, "unknown"),
        route: boundWorkloadLabel(route, "/ws"),
      });
    },

    recordConnectionAccepted(route: string): void {
      const normalized = boundWorkloadLabel(route, "/ws");
      activeConnections.add(1, { route: normalized });
      totalConnectionsCount.add(1, { route: normalized });
    },

    recordConnectionClosed(
      route: string,
      durationMs: number,
      code: number,
      abnormal: boolean,
    ): void {
      const normalized = boundWorkloadLabel(route, "/ws");
      activeConnections.add(-1, { route: normalized });
      connectionDuration.record(Math.max(0, durationMs) / 1000, {
        abnormal: abnormal ? "true" : "false",
        route: normalized,
      });
      if (abnormal) {
        abnormalDisconnectsCount.add(1, {
          code: String(code),
          route: normalized,
        });
      }
    },

    recordConnectionRejected(route: string, reason: string): void {
      connectionRejectionsCount.add(1, {
        reason: boundWorkloadLabel(reason, "unknown"),
        route: boundWorkloadLabel(route, "<unknown>"),
      });
    },

    recordMessageFailed(route: string, reason: string): void {
      messageFailuresCount.add(1, {
        reason: boundWorkloadLabel(reason, "unknown"),
        route: boundWorkloadLabel(route, "/ws"),
      });
    },

    recordMessageReceived(route: string, kind: "text" | "binary"): void {
      messagesReceivedCount.add(1, {
        kind,
        route: boundWorkloadLabel(route, "/ws"),
      });
    },

    recordMessageSent(route: string, kind: "text" | "binary"): void {
      messagesSentCount.add(1, {
        kind,
        route: boundWorkloadLabel(route, "/ws"),
      });
    },
  });
}

/**
 * Creates structural `WebSocketTelemetryHooks` compatible with `@rovixjs/websocket`
 * without introducing a hard dependency between `@rovixjs/observability` and `@rovixjs/websocket`.
 */
export function createWebSocketTelemetryHooks(wsMetrics: WebSocketMetrics): {
  onBackpressure(route: string, policy: "close-slow" | "drop" | "wait"): void;
  onConnectionAccepted(route: string): void;
  onConnectionClosed(route: string, durationMs: number, code: number, abnormal: boolean): void;
  onConnectionRejected(route: string, reason: string): void;
  onMessageFailed(route: string, reason: string): void;
  onMessageReceived(route: string, kind: "text" | "binary", _bytes: number): void;
  onMessageSent(route: string, kind: "text" | "binary", _bytes: number): void;
} {
  return {
    onBackpressure(route, policy) {
      wsMetrics.recordBackpressure(route, policy);
    },
    onConnectionAccepted(route) {
      wsMetrics.recordConnectionAccepted(route);
    },
    onConnectionClosed(route, durationMs, code, abnormal) {
      wsMetrics.recordConnectionClosed(route, durationMs, code, abnormal);
    },
    onConnectionRejected(route, reason) {
      wsMetrics.recordConnectionRejected(route, reason);
    },
    onMessageFailed(route, reason) {
      wsMetrics.recordMessageFailed(route, reason);
    },
    onMessageReceived(route, kind) {
      wsMetrics.recordMessageReceived(route, kind);
    },
    onMessageSent(route, kind) {
      wsMetrics.recordMessageSent(route, kind);
    },
  };
}
