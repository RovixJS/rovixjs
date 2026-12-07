# Production Redis Verification

## 1. What RovixJS Verifies in `@rovixjs/storage-redis`

`@rovixjs/storage-redis` powers distributed rate limiting, refresh-token rotation, session management, revocation checks, key-value/caching, `RedisQueueStore`, and `RedisSchedulerStore`.

Phase 17 hardened and verified the following production behaviors:

1. **Pending Connection Await**: `RedisManager.connect()` waits for `"ready"` even when the underlying `ioredis` client is mid-handshake (`"connecting"` or `"connect"`), preventing premature command dispatch, and `close()` detaches all registered event listeners cleanly.
2. **Lua `cjson` Payload & Result Isolation**: `RedisQueueStore` stores immutable job payloads in `${base}:payload:${id}` and results in `${base}:result:${id}` as raw JSON strings outside Lua `cjson` table re-encoding. This guarantees empty arrays (`[]`), nested empty objects, and optional fields round-trip identically without Lua table ambiguity.
3. **Bounded Expired Job Cleanup**: `RedisQueueStore.cleanupExpired()` trims finished job records and payloads whose retention window has elapsed, preventing unbounded Redis memory growth under sustained job throughput.
4. **Atomic Refresh Family Creation**: `RedisRefreshTokenStore` initializes token families with `SET ... PX ... NX` so concurrent rotations never reset family metadata or TTLs.
5. **Distributed Scheduler Mutual Exclusion**: `RedisSchedulerStore.acquireLock()` uses atomic `SET NX PX` with token-checked Lua release (`if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) else return 0 end`).
6. **At-Least-Once Delivery Semantics**: Workers reserve leased jobs atomically; if a worker crashes mid-job without renewing its lease, `recoverAbandoned()` re-queues the job or moves it to the Dead-Letter Queue (`dead-letter`) once attempts reach `maxAttempts`. Handlers must remain idempotent or use deterministic `idempotencyKey` deduplication.

## 2. Deterministic Multi-Instance Verification

Unit and local integration tests exercise these semantics using `createInMemoryRedisServer()` without requiring external services.

**File:** `src/redis-verification-example.ts`

```ts
import {
  createInMemoryRedisServer,
  createRedisClient,
  RedisQueueStore,
  RedisSchedulerStore,
} from "@rovixjs/storage-redis";

const server = createInMemoryRedisServer();
const managerA = createRedisClient({ client: server.createClient(), keyPrefix: "ver:" });
const managerB = createRedisClient({ client: server.createClient(), keyPrefix: "ver:" });
await managerA.connect();
await managerB.connect();

let nowMs = 1_700_000_000_000;
const queueA = new RedisQueueStore({ manager: managerA, clock: () => nowMs, keyPrefix: "q:" });
const queueB = new RedisQueueStore({ manager: managerB, clock: () => nowMs, keyPrefix: "q:" });

// 1. Payload with empty arrays stays intact across enqueue -> reserve -> get
const enqueued = await queueA.enqueue({
  id: "job_sync_1",
  queue: "default",
  name: "sync",
  payload: { items: [], tags: [] },
  priority: 0,
  maxAttempts: 2,
  metadata: {},
  scheduledForMs: nowMs,
  createdAtMs: nowMs,
});
const claimed = await queueB.reserve("default", "worker-b", 1000, nowMs);
if (claimed === undefined || !Array.isArray((claimed.payload as { items: unknown[] }).items)) {
  throw new Error("Expected array payload to survive Redis Lua round-trip");
}

// 2. Abandoned lease expires and is recovered once
nowMs += 2000;
const recovered = await queueA.recoverAbandonedJobs("default", nowMs);
if (recovered.length !== 1 || recovered[0]?.id !== enqueued.id) {
  throw new Error("Expected expired job lease to be requeued");
}

// 3. Scheduler run slot lock prevents dual firing across instances
const schedulerA = new RedisSchedulerStore({ manager: managerA, keyPrefix: "sched:" });
const schedulerB = new RedisSchedulerStore({ manager: managerB, keyPrefix: "sched:" });
const acquiredA = await schedulerA.tryAcquireRunSlot(
  "daily-digest",
  "2026-12-07T00:00Z",
  "s-a",
  5000,
);
const acquiredB = await schedulerB.tryAcquireRunSlot(
  "daily-digest",
  "2026-12-07T00:00Z",
  "s-b",
  5000,
);
if (!acquiredA || acquiredB) {
  throw new Error("Expected strict mutual exclusion on scheduler run slot");
}

await managerA.close();
await managerB.close();
```

## 3. Running Against Live Redis (Docker & Strict CI Mode)

Start the isolated Phase 18 test infrastructure with Docker Compose:

```bash
docker compose -f docker-compose.test.yml up -d --wait
```

Execute the live Redis & PostgreSQL integration suite with strict verification (`ROVIX_REQUIRE_INFRA_TESTS=1` ensures missing or unreachable infrastructure fails immediately instead of skipping):

```bash
ROVIX_REQUIRE_INFRA_TESTS=1 ROVIX_REDIS_TEST_URL=redis://127.0.0.1:16379/0 POSTGRES_URL=postgresql://rovix_test:rovix_test_password@127.0.0.1:15432/rovix_test pnpm test:infra
```

Tear down the isolated containers when finished:

```bash
docker compose -f docker-compose.test.yml down -v --remove-orphans
```

If `ROVIX_REQUIRE_INFRA_TESTS` is unset and `ROVIX_REDIS_TEST_URL` is absent, live Redis tests skip explicitly while deterministic Lua/in-memory conformance tests continue to run.

Phase 18 also hardened `RedisManager` against concurrent `connect()` calls, close-during-init races (`isClosed` cleanup), and `undefined` job payload normalization in `RedisQueueStore.enqueue()`.

## 4. Related Documentation

- [Redis Integration](./redis-integration.md)
- [Queues, Workers & Retries](./queues-and-workers.md)
- [Distributed Real-Time Architecture](./distributed-realtime.md)
