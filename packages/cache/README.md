# `@rovixjs/cache`

Typed cache abstraction, bounded process-local LRU + TTL `MemoryCacheStore`, single-flight stampede protection (`getOrSet`), prefix/tag invalidation, explicit failure policies, and opt-in secure HTTP caching (`httpCache`, `cacheControl`, `computeEtag`) for **RovixJS**.

---

## Quick Start

**File:** `src/cache-quickstart.ts`

```ts
import { MemoryCacheStore, createCache, httpCache } from "@rovixjs/cache";
import { createApp } from "@rovixjs/node";
import { withTestServer } from "@rovixjs/testing";

const store = new MemoryCacheStore({ cleanupIntervalMs: 0, maxEntries: 1000 });
const cache = createCache({ defaultTtl: 60, namespace: "catalog", store });

const app = createApp({
  middleware: [httpCache({ cache, cacheControl: { maxAge: 30, public: true }, ttlSeconds: 30 })],
  observability: false,
  rateLimit: false,
});

app.get("/products/:id", async (ctx) => {
  const id = ctx.getParam("id") ?? "0";
  const product = await cache.getOrSet(`product:${id}`, () => ({ id, name: `Product ${id}` }), {
    tags: ["products"],
    ttlSeconds: 60,
  });
  return ctx.json(product);
});

await withTestServer(app, async ({ client }) => {
  const first = await client.get("/products/42");
  const second = await client.get("/products/42");
  console.log("Cache status:", first.headers["x-cache"], second.headers["x-cache"]);
});

await cache.dispose();
```

---

## Exported API Summary

- **Cache Manager & Feature**: `CacheManager`, `createCache`, `createCacheFeature`, `CACHE_TOKEN`, `CACHE_STORE_TOKEN`.
- **Stores & Serialization**: `MemoryCacheStore`, `createSafeJsonSerializer`, `sanitizeDeserializedValue`, `CacheStore`.
- **HTTP Caching**: `httpCache`, `cacheControl`, `formatCacheControl`, `computeEtag`, `matchesIfNoneMatch`.
- **Errors**: `CacheError`, `CacheConfigurationError`, `CacheSerializationError`, `CacheBackendUnavailableError`.

---

## Full Guides

- [Cache Overview](../../docs/guides/cache-overview.md)
- [In-Memory Caching](../../docs/guides/in-memory-caching.md)
- [Cache Invalidation](../../docs/guides/cache-invalidation.md)
- [HTTP Caching Integration](../../docs/guides/http-caching.md)
