# ADR-043: Phase 16 Background Jobs, Distributed Queues, Scheduling & Real-Time Streaming

- **Status**: Accepted
- **Date**: 2026-12-07
- **Related Requirements**: `VISION-001`–`VISION-010`, `ARCH-001`–`ARCH-010`, `OPEN-007`, `ADR-001`, `ADR-002`, `ADR-029`, `ADR-035`, `ADR-042`

## Context

Production Node.js applications built with RovixJS need first-class support for background job execution, distributed Redis-backed queues, retries and dead-letter queues, distributed-safe cron/interval scheduling, and real-time Server-Sent Events (SSE) streaming of job progress and application events—while keeping `@rovixjs/core` free of queue/streaming dependencies, supporting both functional and class-based DI without decorators or `reflect-metadata`, and avoiding mandatory external runtime dependencies.

## Decision

1. **Optional Modular Packages & Backward-Compatible HTTP Streaming**:
   - Extend `HttpResponse` in `@rovixjs/http` with an optional `stream?: AsyncIterable<string | Uint8Array>` property (preserving existing `body?: string | Uint8Array` semantics) and implement backpressure-aware (`drain` + abort-raced) stream delivery with `iterator.return()` cleanup in `@rovixjs/node`. Ensure `@rovixjs/cache` (`httpCache`), `@rovixjs/observability`, and `@rovixjs/testing` preserve `stream` cleanly.
   - Add `@rovixjs/jobs` (zero third-party runtime dependencies, depending only on `@rovixjs/core`) providing `defineJob`, `defineJobClass`, `QueueManager`, `JobManager`, `MemoryQueueStore`, `MemorySchedulerStore`, `Worker` (bounded concurrency, lease heartbeats, abandoned job recovery, throttled progress coalescing, graceful shutdown), exponential/linear/fixed retry with jitter and dead-letter queues, zero-dependency 5-field cron/interval `Scheduler`, and `createJobsFeature`.
   - Extend `@rovixjs/storage-redis` with `RedisQueueStore` and `RedisSchedulerStore` using atomic Redis Lua scripts (`eval`) for enqueue/idempotency, delayed promotion, priority+FIFO reservation, lease renewal, abandoned recovery, retry scheduling, dead-letter routing, cancellation, and `SET NX PX` scheduler slot locking, plus deterministic simulation in `InMemoryRedisServer`.
   - Add `@rovixjs/stream` (zero third-party runtime dependencies, depending on `@rovixjs/core` and `@rovixjs/http`) providing `EventStream` / `createEventStream`, `sse`, `createSseHandler`, `createJobEventBridge`, `createJobStreamHandler`, `MemoryEventReplayStore`, and `createStreamFeature`.
   - Extend `@rovixjs/observability` with `createWorkloadMetrics`, `createJobTelemetryHooks`, and `createStreamTelemetryHooks` (bounded-cardinality metrics and W3C traceparent span propagation), and extend `@rovixjs/cli` with `job`, `worker`, `queue`, and `scheduler` generators in functional and class styles.

2. **Delivery Semantics, Security & Reliability Invariants**:
   - Distributed Redis queues provide **at-least-once** delivery; handlers must be idempotent, and `idempotencyKey` supports producer-side deduplication.
   - `MemoryQueueStore` and `MemorySchedulerStore` are explicitly documented as non-durable development/test adapters with bounded history retention.
   - Sensitive fields and credentials in job payloads, logs, errors, and SSE payloads are redacted and sanitized against prototype pollution (`__proto__`, `constructor`, `prototype`).
   - SSE streams require explicit authorization (`authorize` hook) for user/job-scoped streams, enforce bounded per-subscriber buffers and connection limits, and clean up all timers and listeners on disconnect or shutdown.

## Consequences

- Single-instance applications can run background jobs, schedules, and SSE streams with zero third-party runtime dependencies.
- Multi-instance clusters can share durable Redis queue and scheduler coordination by adding `@rovixjs/storage-redis` (with `ioredis` or `node-redis`).
- Existing public APIs across all 23 prior packages remain fully backward-compatible.
