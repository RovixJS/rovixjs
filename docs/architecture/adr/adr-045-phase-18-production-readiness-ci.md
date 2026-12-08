# ADR-045: Phase 18 Production Readiness, Strict Live Infrastructure CI, and Transport/Lifecycle Hardening

- **Status**: Accepted
- **Date**: 2026-12-07
- **Related Requirements**: `VISION-001`–`VISION-010`, `ARCH-001`–`ARCH-010`, `ADR-019`, `ADR-020`, `ADR-023`, `ADR-027`, `ADR-030`, `ADR-042`, `ADR-043`, `ADR-044`

## Context

Phase 17 verified Redis and PostgreSQL integration paths locally via opt-in environment variables (`ROVIX_REDIS_TEST_URL`, `POSTGRES_URL`) while leaving 5 environment-gated tests skipped when external services were absent. Before production release readiness can be asserted, RovixJS requires:

1. Reproducible local Docker test infrastructure (`docker-compose.test.yml`) and GitHub Actions service-container CI (`ci.yml`) executing all live Redis and PostgreSQL tests with an explicit strict mode (`ROVIX_REQUIRE_INFRA_TESTS=1`) that fails rather than silently skipping when infrastructure is missing or unhealthy.
2. Lifecycle, security, and memory-leak hardening across `@rovixjs/node`, `@rovixjs/http`, `@rovixjs/security`, `@rovixjs/websocket`, `@rovixjs/stream`, `@rovixjs/jobs`, `@rovixjs/storage-redis`, and `@rovixjs/storage-postgres`.
3. Empirical verification of distributed worker lease recovery, graceful shutdown under active HTTP keep-alive/WebSocket/SSE/job workloads, supply-chain dependency audits, and package release readiness.

## Decision

1. **Isolated Docker & Strict CI Infrastructure Verification (`ROVIX_REQUIRE_INFRA_TESTS=1`)**:
   - Provide `docker-compose.test.yml` with pinned `redis:8.10.1-alpine` and `postgres:18.6-alpine` images on isolated loopback ports (`16379` / `15432`) with health checks and test-only credentials (documented in `.env.test.example`).
   - Configure `.github/workflows/ci.yml` with live Redis and PostgreSQL service containers, `ROVIX_REQUIRE_INFRA_TESTS=1`, `ROVIX_REDIS_TEST_URL`, `POSTGRES_URL`, and `scripts/verify-infra-results.mjs` so CI fails immediately if any infrastructure test fails or is skipped (`numPendingTests > 0`).
   - Preserve optional opt-in skipping only when `ROVIX_REQUIRE_INFRA_TESTS` is unset so contributors without local Docker can still run unit tests cleanly.

2. **Storage & Worker Lifecycle Hardening**:
   - Guard `RedisManager` and `PostgresStorageManager` against close-during-init races (`this.isClosed` post-await check), coalesce concurrent `connect()` / `close()` calls, bound `BEGIN`/`COMMIT`/`ROLLBACK` queries with `queryTimeoutMs` so broken sockets fail fast and trigger `client.release(true)`, and release cooperative shutdown-aborted jobs in `Worker` without burning attempts or falsely marking aborted jobs completed.

3. **Transport, Security & Memory-Leak Hardening**:
   - Enforce RFC 6455 §5.2 minimal payload length encoding, null-byte WebSocket upgrade path rejection, UTF-8-safe close reason truncation, buffer slab release on small remaining frames, synchronous single-chunk message rate-limit gating, and complete room cleanup in `WebSocketGateway.#cleanupConnection` (eliminating room-set retention after disconnect).
   - Fix `NodeHttpServerImplementation` graceful shutdown for HTTP/1.1 keep-alive connections (`Connection: close` when `closing` + `closeIdleConnections()` once in-flight requests drain) and wire `AbortSignal` mid-shutdown escalation in `app.close(signal)`.
   - Redact embedded credentials/tokens in `@rovixjs/stream` string payloads, sanitize `Last-Event-ID`, coalesce `EventStream.close()`, and update `createJobStreamHandler` polling to detect same-millisecond / frozen-clock state transitions.
   - Harden `csrf()` against malformed percent-encoded cookies (`403` instead of `500`), `cors()` against CR/LF in `Origin`/`Access-Control-Request-Headers`, `createHttpErrorHandler` against unsafe correlation IDs, and `readBodyBuffer` against duplicate or malformed `Content-Length` headers (`400`).

4. **Preserved Delivery & Security Boundaries**:
   - `@rovixjs/jobs` + `RedisQueueStore` remain **at-least-once** (requiring idempotent job handlers).
   - `RedisWebSocketBroker` remains **at-most-once, best-effort, non-durable** Redis Pub/Sub.
   - `RedisSchedulerStore` distributed locking requires synchronized clocks across scheduler instances.
   - Application-layer rate limits and payload caps complement—and do not replace—network/edge WAF DDoS mitigation (`ADR-019`).

## Consequences

- Zero skipped infrastructure tests in Docker-backed local runs and GitHub Actions CI when `ROVIX_REQUIRE_INFRA_TESTS=1` is active.
- Zero breaking changes to public functional or class-based APIs across all 26 packages.
- Production runtime dependency tree remains minimal (`jose` only in `@rovixjs/auth-jwt`, zero known vulnerabilities via `pnpm audit --prod`), while dev-only transitive advisories in `eslint` tooling are explicitly tracked rather than suppressed.
