# Redis Integration

## 1. What It Does

`@rovixjs/storage-redis` provides `RedisManager`, connection lifecycle management, bounded retries, command timeouts, TLS configuration, key-prefix isolation, credential redaction, health checks, and `createRedisFeature` for DI integration.

## 2. When to Use It

Use `@rovixjs/storage-redis` whenever multiple application instances share sessions, refresh tokens, revocations, rate limits, cache entries, or locks.

## 3. Installation

```bash
pnpm add @rovixjs/storage-redis ioredis
```

## 4. Configuration

```dotenv
REDIS_URL=rediss://default:replace-me@redis.internal:6379/0
REDIS_KEY_PREFIX=myapp:
```

- `connectTimeoutMs` (default `5000`), `commandTimeoutMs` (default `3000`), `shutdownTimeoutMs` (default `5000`).
- `maxReconnectAttempts` (default `10`) with exponential backoff (`retryBaseDelayMs`, `retryMaxDelayMs`) prevents infinite reconnect storms.
- `tls: true` or custom CA/cert/key options for encrypted connections.

## 5. Complete Functional & Class Examples

**File:** `src/redis-integration-example.ts`

```ts
import { createApp } from "@rovixjs/node";
import {
  REDIS_MANAGER_TOKEN,
  RedisManager,
  createInMemoryRedisServer,
  createRedisClient,
  createRedisFeature,
} from "@rovixjs/storage-redis";
import { withTestServer } from "@rovixjs/testing";

class RedisDiagnostics {
  static readonly inject = [REDIS_MANAGER_TOKEN] as const;
  readonly #redis: RedisManager;

  constructor(redis: RedisManager) {
    this.#redis = redis;
  }

  check() {
    return this.#redis.ping();
  }
}

const server = createInMemoryRedisServer();
const manager = createRedisClient({
  client: server.createClient(),
  commandTimeoutMs: 1000,
  keyPrefix: "svc:",
  name: "cache-primary",
});

const app = createApp({
  features: [createRedisFeature({ manager })],
  observability: false,
  providers: [RedisDiagnostics],
  rateLimit: false,
  routes: (routes, container) => {
    routes.get("/health/redis", async (ctx) => {
      const diag = container?.get(RedisDiagnostics);
      const status = await diag?.check();
      return ctx.json(status, status?.status === "healthy" ? 200 : 503);
    });
  },
});

await withTestServer(app, async ({ client }) => {
  const res = await client.get("/health/redis");
  console.log("Redis health:", res.statusCode, res.json());
});
```

## 6. Failure, Security, Performance & Production Notes

- **Failure behavior**: Unreachable Redis returns `{ status: "unavailable" }` from `.ping()`; commands throw `RedisCommandError` with redacted details.
- **Security**: Never log raw `REDIS_URL`; `redactRedisSecrets` masks passwords in `redis://:password@host` and `redis://user:password@host`.
- **Performance**: Share one `RedisManager` pool per application instance; avoid creating connections per request.
- **Testing**: Pass `createInMemoryRedisServer().createClient()` in unit tests or `url: process.env["REDIS_URL"]` against live Redis.
