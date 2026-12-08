# Phase 17 Development Report — Production Infrastructure Verification & WebSocket Foundation

**Branch:** `dev`  
**Decision Record:** [ADR-044](../architecture/adr/adr-044-phase-17-websocket-architecture.md)  
**Scope:** Infrastructure hardening & verification for `@rovixjs/storage-redis`, `@rovixjs/storage-postgres`, `@rovixjs/jobs`, and `@rovixjs/stream`; plus modular WebSocket foundation (`@rovixjs/websocket`), WebSocket metrics in `@rovixjs/observability`, HTTP upgrade lifecycle integration (`@rovixjs/http`, `@rovixjs/node`), CLI scaffolding (`@rovixjs/cli`), benchmarks, and documentation guides.

---

## 1. Workstreams Delivered

### Workstream A & B — Storage & Jobs Hardening

- **`@rovixjs/storage-redis`**:
  - `RedisManager.connect()` waits for `"ready"` even when the underlying client starts in `"connecting"` or `"connect"` state, and `close()` detaches registered listeners cleanly.
  - `RedisRefreshTokenStore` initializes token families atomically via `SET ... PX ... NX`.
  - `RedisQueueStore` isolates immutable payloads (`${base}:payload:${id}`) and results (`${base}:result:${id}`) outside Lua `cjson` table re-encoding so empty arrays `[]` and nested shapes round-trip intact, adds `cleanupExpired()` (`REDIS_QUEUE_CLEANUP_EXPIRED_LUA`), adds `REDIS_QUEUE_GET_LUA`, and bounds DLQ growth via `maxDlq`.
  - `createInMemoryRedisServer()` (`@rovixjs/storage-redis/testing`) mirrors these Lua semantics plus Pub/Sub (`publish`, `subscribe`, `unsubscribe`, `persist`) for deterministic multi-instance testing.
- **`@rovixjs/storage-postgres`**:
  - `PostgresStorageManager` accepts optional `CoreLogger`, registers a defensive pool `"error"` listener (detached on `close()`), and fixes `transaction()` so `client.release(rollbackFailed)` only discards pooled clients when `ROLLBACK` itself fails rather than on application errors.

### Workstream C, D & E — Modular `@rovixjs/websocket` & Distributed Coexistence

- Zero runtime third-party dependencies (`node:http`, `node:crypto`, `node:stream` only; internal workspace deps `@rovixjs/core`, `@rovixjs/http`, optional peer `@rovixjs/jobs`).
- **Adapter isolation**: `WebSocketAdapter`, `WebSocketAdapterSocket`, and `NodeWebSocketAdapter` implementing RFC 6455 handshake, frame parsing/encoding, ping/pong, close negotiation, masked payload validation, and payload bounds.
- **Hybrid handler API**: `defineWebSocketHandler` (functional) and `defineWebSocketClass` (`static readonly inject`) managed by `WebSocketGateway` and `createWebSocketFeature`.
- **Security controls (fail-closed)**: origin allowlist/predicate matching, `authenticate`, `authorize`, `maxConnections` / `maxConnectionsPerIp`, `maxPayloadBytes`, Standard Schema / function message validation, sliding message rate limits, bounded backpressure (`disconnect` / `drop` / `reject`), secret redaction, and safe close codes.
- **Lifecycle & SSE coexistence**: `@rovixjs/http` defines `HTTP_SERVER_ADAPTER_TOKEN` and `onBeforeClose` hook contract; `@rovixjs/node` executes `beforeClose` hooks prior to `http.Server.close()`, draining active WebSockets cleanly alongside `@rovixjs/stream` SSE routes without merging packages.
- **Distributed Pub/Sub & Jobs Bridge**: `MemoryWebSocketBroker`, `RedisWebSocketBroker` (best-effort, at-most-once, non-durable Pub/Sub with echo suppression via `instanceId`), and `JobWebSocketBridge`.

### Workstream F, G, H, I — Telemetry, CLI, Benchmarks & Docs

- **`@rovixjs/observability`**: `createWebSocketMetrics(registry)` and `createWebSocketTelemetryHooks(wsMetrics)` providing 9 bounded-cardinality Prometheus/OTLP metrics (`active_connections`, `connections_total`, `rejections_total`, `messages_received_total`, `messages_sent_total`, `failures_total`, `connection_duration_ms`, `abnormal_disconnects_total`, `backpressure_events_total`).
- **`@rovixjs/cli`**: Added `rovix generate websocket <name>` (alias `ws`) supporting `--style functional|class` and path-traversal/reserved-device guards.
- **Benchmarks**: Added `benchmarks/suites/phase17-websocket.bench.mjs` integrated into `benchmarks/runner.mjs`.
- **Documentation**: Created `ADR-044` and 7 guides covering fundamentals, security, testing, SSE coexistence, distributed real-time semantics, Redis verification, and PostgreSQL verification.

---

## 2. Live Infrastructure Scope & Verification Boundary

Live external daemons (`ROVIX_REDIS_TEST_URL` and `POSTGRES_URL`) are strictly opt-in so ordinary developer test runs remain dependency-free. Where a live Redis or live authenticated PostgreSQL instance is not configured in the local test environment:

- Deterministic unit, Lua-contract, multi-instance in-memory Redis, pool-mock PostgreSQL transaction/error, real loopback HTTP upgrade WebSocket, SSE coexistence, and CLI `tsc` fixture suites verify framework behavior deterministically.
- Environment-gated live TCP tests in `tests/infra-verification.test.ts` remain explicitly skipped (`2 skipped`) unless `ROVIX_REDIS_TEST_URL` / `POSTGRES_URL` are supplied.
