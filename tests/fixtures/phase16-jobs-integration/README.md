# Phase 16 — Background Jobs, Distributed Queues, Scheduling & Real-Time Streaming Fixture

Demonstrates a realistic multi-instance RovixJS workload architecture:

- API endpoint (`POST /api/reports`) enqueuing owner-scoped report jobs
- Distributed Redis-backed queue (`RedisQueueStore`) and distributed cron scheduler (`RedisSchedulerStore`)
- Multi-worker processing with configurable concurrency, retries, exponential backoff, and dead-letter queue
- Real-time SSE job progress and completion streaming (`createJobStreamHandler` + `EventStream`) with ownership authorization
- Observability (`/metrics` Prometheus exposition + `HealthCheckRegistry` liveness/readiness)
- Graceful shutdown draining workers, schedulers, SSE streams, and Redis connections
