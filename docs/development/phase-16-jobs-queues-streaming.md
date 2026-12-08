# Phase 16: Background Jobs, Distributed Queues, Scheduling & Real-Time Streaming

- **Date**: 2026-12-07
- **Decision**: [`ADR-043`](../architecture/adr/adr-043-phase-16-jobs-queues-scheduler-streaming.md)
- **Fixture**: [`tests/fixtures/phase16-jobs-integration/`](../../tests/fixtures/phase16-jobs-integration/README.md)

## Delivered Packages & Extensions

1. **`@rovixjs/jobs` (`packages/jobs`)**:
   - Zero third-party runtime dependencies (depends only on `@rovixjs/core`).
   - Functional (`defineJob`, `createJobManager`, `createQueue`, `createWorker`, `createScheduler`) and Class-based DI (`defineJobClass`, `static readonly inject`) parity without decorators or `reflect-metadata`.
   - Standard Schema v1 & custom payload validation, prototype pollution sanitization, secret redaction, bounded `MemoryQueueStore` & `MemorySchedulerStore`, timeout & cancellation handling, exponential/linear/fixed retry backoff with jitter, dead-letter queue management, throttled progress coalescing, and 5-field cron/interval `Scheduler` with IANA timezone support.
2. **`@rovixjs/storage-redis` Extensions (`packages/storage-redis`)**:
   - Atomic Lua-script-backed `RedisQueueStore` (enqueue/idempotency, priority+FIFO ZSET scoring, delayed promotion, atomic reservation & lease tracking, abandoned job recovery, retry scheduling, DLQ routing/retry/purge, cancellation, progress updates) and `RedisSchedulerStore` (`SET NX PX` cluster-safe cron slot coordination).
   - Matching sorted-set & Lua simulation in `InMemoryRedisServer` for deterministic unit and CI testing.
3. **`@rovixjs/stream` (`packages/stream`) & Streaming HTTP Support**:
   - Zero third-party runtime dependencies (`@rovixjs/core`, `@rovixjs/http`).
   - Backward-compatible `HttpResponse.stream` in `@rovixjs/http`, backpressure-aware & abort-safe stream writing in `@rovixjs/node`, cache bypass in `@rovixjs/cache`, trace header preservation in `@rovixjs/observability`, and stream exposure in `@rovixjs/testing`.
   - `EventStream` / `createEventStream`, `sse`, `createSseHandler`, `MemoryEventReplayStore`, `createJobEventBridge`, `createJobStreamHandler`, and `createStreamFeature`.
4. **Observability, CLI, Benchmarks & Integration**:
   - Bounded-cardinality workload metrics and tracing hooks (`createWorkloadMetrics`, `createJobTelemetryHooks`, `createStreamTelemetryHooks`) in `@rovixjs/observability`.
   - CLI generators (`rovix generate job|worker|queue|scheduler`) in `@rovixjs/cli`.
   - Multi-instance integration fixture (`tests/fixtures/phase16-jobs-integration/`), 6 new test suites, 4 new developer guides, and Phase 16 benchmark suite (`benchmarks/suites/phase16-jobs-stream.bench.mjs`).
