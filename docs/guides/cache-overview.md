# Cache Overview

## 1. What It Does

`@rovixjs/cache` provides a typed, store-agnostic caching abstraction (`CacheManager`, `createCache`, `CacheStore`) with namespace isolation, TTL expiration, single-flight stampede protection (`getOrSet`), prefix/tag invalidation, explicit failure policies, and opt-in HTTP caching (`httpCache`).

## 2. When to Use It

- Use `MemoryCacheStore` for single-instance development, testing, or immutable reference data that does not require cross-instance consistency.
- Use `RedisCacheStore` (`@rovixjs/storage-redis`) when multiple instances must share cached values and invalidations.

## 3. Installation

```bash
pnpm add @rovixjs/cache
# Optional distributed Redis backend:
pnpm add @rovixjs/storage-redis ioredis
```

## 4. Complete Functional & Class Examples

**File:** `src/cache-overview-example.ts`

```ts
import {
  CACHE_TOKEN,
  CacheManager,
  MemoryCacheStore,
  createCache,
  createCacheFeature,
} from "@rovixjs/cache";
import { createApp } from "@rovixjs/node";
import { withTestServer } from "@rovixjs/testing";

class SettingsService {
  static readonly inject = [CACHE_TOKEN] as const;
  readonly #cache: CacheManager;

  constructor(cache: CacheManager) {
    this.#cache = cache;
  }

  getFeatureFlags() {
    return this.#cache.getOrSet("flags:global", () => ({ darkMode: true, maxUploadMb: 10 }), {
      tags: ["settings"],
      ttlSeconds: 120,
    });
  }
}

const cache = createCache({
  defaultTtl: 60,
  namespace: "app",
  readFailurePolicy: "fail-open",
  store: new MemoryCacheStore({ cleanupIntervalMs: 0, maxEntries: 500 }),
  writeFailurePolicy: "fail-open",
});

const app = createApp({
  features: [createCacheFeature({ manager: cache })],
  observability: false,
  providers: [SettingsService],
  rateLimit: false,
  routes: (routes, container) => {
    routes.get("/flags", async (ctx) => {
      const flags = await container?.get(SettingsService).getFeatureFlags();
      return ctx.json(flags);
    });
  },
});

await withTestServer(app, async ({ client }) => {
  const res = await client.get("/flags");
  console.log("Flags:", res.statusCode, res.json(), "Stats:", cache.getStats());
});
```

## 5. Failure, Security & Performance Notes

- **Failure policies**: `readFailurePolicy` and `writeFailurePolicy` default to `"fail-open"` with `onError` callbacks; switch to `"throw"` where stale/missed writes must abort the operation.
- **Security**: `createSafeJsonSerializer` rejects circular references, functions, and prototype-pollution keys (`__proto__`, `constructor`, `prototype`).
- **Performance**: `getOrSet` coalesces concurrent misses for the same key into one factory execution (`stampedeProtection: true`).
