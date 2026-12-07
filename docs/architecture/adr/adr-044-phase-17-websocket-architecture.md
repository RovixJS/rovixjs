# ADR-044: WebSocket Architecture and Real-Time Transport Boundaries

- **Status**: Accepted
- **Date**: 2026-12-07
- **Related Requirements**: `VISION-001`–`VISION-010`, `ARCH-001`–`ARCH-010`, `ADR-001`, `ADR-002`, `ADR-019`, `ADR-029`, `ADR-035`, `ADR-042`, `ADR-043`

## Context

Phase 16 introduced background jobs (`@rovixjs/jobs`), Redis-backed queues and schedulers (`@rovixjs/storage-redis`), and unidirectional Server-Sent Events streaming (`@rovixjs/stream`). Production applications also require bidirectional real-time communication over WebSockets without introducing heavy third-party framework abstractions, mandatory decorators, `reflect-metadata`, global connection registries, or coupling between `@rovixjs/core`, `@rovixjs/http`, and a specific WebSocket library.

At the same time, the distributed storage and job infrastructure introduced in Phases 15–16 requires explicit verification and hardening for real Redis Lua `cjson` round-tripping, TTL-expired ZSET index pruning, and PostgreSQL pool error handling.

## Decision

1. **Modular `@rovixjs/websocket` Package & Adapter Isolation**:
   - Introduce `@rovixjs/websocket` depending solely on `@rovixjs/core` and `@rovixjs/http` (zero third-party runtime dependencies), with optional peer integration for `@rovixjs/jobs` (`createJobWebSocketBridge`).
   - Isolate transport framing and HTTP upgrade mechanics behind the `WebSocketAdapter` and `WebSocketAdapterSocket` contracts. Ship a built-in, zero-dependency RFC 6455 transport adapter (`NodeWebSocketAdapter` / `createNodeWebSocketAdapter`) built directly on Node.js built-ins (`node:crypto`, `node:stream`, `node:http`).
   - Extend `HttpServerAdapter` in `@rovixjs/http` with an optional `onBeforeClose` hook and expose `HTTP_SERVER_ADAPTER_TOKEN` (`Symbol.for("rovix.http.server")`) from `createNodeHttpApplication` so `createWebSocketFeature` automatically binds HTTP upgrades and drains active WebSocket connections (`1001 Going Away`) before `http.Server.close()` waits on keep-alive sockets.

2. **Hybrid Functional & Class DI Parity**:
   - Provide `defineWebSocketHandler(...)` for functional handlers and `defineWebSocketClass(...)` (supporting `static readonly inject = [...] as const` and `request` or `singleton` scoping) for class-based DI handlers without decorators or reflection.
   - Manage connections explicitly per `WebSocketGateway` instance without hidden global mutable singletons.

3. **Security & Backpressure Defaults (Fail-Closed)**:
   - Enforce upgrade-time origin validation (`allowedOrigins`, `requireOrigin`), `authenticate` / `requireAuth` (`401`), `authorize` (`403`), global and per-key connection limits (`503` / `429`), and bounded upgrade timeouts (`408`).
   - Enforce RFC 6455 masking, `RSV = 0`, control frame bounds, strict UTF-8 validation (`1007`), and `maxPayloadBytes` (`1009`) prior to payload buffering, alongside prototype-pollution stripping (`__proto__`, `constructor`, `prototype`), Standard Schema v1 / custom payload validation, per-connection message rate limits, bounded `maxBufferedBytes` with configurable backpressure policies (`"close-slow" | "drop" | "wait"`), and credential/token redaction.

4. **Clear Boundary Between SSE (`@rovixjs/stream`) and WebSocket (`@rovixjs/websocket`)**:
   - `@rovixjs/stream` remains dedicated to server-to-client HTTP streaming, `Last-Event-ID` replay, and lightweight progress endpoints.
   - `@rovixjs/websocket` handles bidirectional RFC 6455 messaging, rooms, and optional cross-instance fan-out. Both share bounded-cardinality observability conventions and coexist on the same `createApp()` server.

5. **Distributed Event Delivery Semantics (`RedisWebSocketBroker`)**:
   - `RedisWebSocketBroker` provides cross-instance room fan-out over Redis Pub/Sub with **at-most-once, best-effort, non-durable** delivery semantics. Messages published while a subscriber is disconnected are not persisted or replayed. Durable workflows continue to use `@rovixjs/jobs` + `RedisQueueStore` (**at-least-once** delivery with idempotent handlers).

6. **Observability & Developer Tooling**:
   - Extend `@rovixjs/observability` with `createWebSocketMetrics` and `createWebSocketTelemetryHooks` tracking bounded-cardinality metrics (active/total connections, rejections, messages received/sent, processing failures, connection duration, abnormal disconnects, backpressure events) with zero connection IDs or sensitive payloads in labels.
   - Extend `@rovixjs/cli` with `rovix generate websocket <name>` (`ws` alias) in functional and class styles.

7. **Redis & PostgreSQL Production Hardening**:
   - Isolate mutable job metadata from immutable `payload` and `result` JSON keys in `RedisQueueStore` so Redis Lua `cjson.decode`/`cjson.encode` never corrupts empty arrays `[]` inside user payloads or results; add `cleanupExpired()` ZSET pruning and `maxDeadLetterHistory` enforcement during abandoned-job recovery.
   - Ensure `RedisManager.connect()` waits for `"ready"` when a client is `"connecting"` and detaches listeners on `close()`.
   - Attach pool `"error"` listeners and differentiate `ROLLBACK` failures from application query errors in `PostgresStorageManager`.

## Consequences

- RovixJS gains RFC 6455 WebSocket support with zero third-party runtime dependencies, clean `createApp()` lifecycle integration, and full functional/class DI parity.
- External WebSocket libraries can be plugged in via `WebSocketAdapter` without modifying gateway, security, DI, or user handler code.
- Live Redis and PostgreSQL integration suites remain explicitly gated by `ROVIX_REDIS_TEST_URL` and `POSTGRES_URL` so ordinary unit tests require zero external infrastructure while CI and production environments can run full multi-instance verification.
