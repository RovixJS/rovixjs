# Cache Invalidation

## 1. What It Does

`CacheManager` supports four deterministic invalidation mechanisms:

1. Exact key deletion (`cache.delete(key)`).
2. TTL expiration (`ttlMs` / `ttlSeconds`).
3. Tag-based group invalidation (`cache.invalidateByTag(tag)`).
4. Prefix / namespace clearing (`cache.invalidateByPrefix(prefix)` and `cache.clear()`).

## 2. When to Use It

Use TTLs as a safety bound on every entry, exact `delete` for single-entity mutations, and `tags` when one domain update affects multiple derived views (e.g., list + detail projections).

## 3. Installation

```bash
pnpm add @rovixjs/cache
```

## 4. Complete Example

**File:** `src/cache-invalidation-example.ts`

```ts
import { MemoryCacheStore, createCache } from "@rovixjs/cache";

const cache = createCache({
  namespace: "blog",
  store: new MemoryCacheStore({ cleanupIntervalMs: 0 }),
});

await cache.set("post:1", { title: "Hello" }, { tags: ["posts", "author:7"], ttlSeconds: 300 });
await cache.set("post:list:page1", ["post:1"], { tags: ["posts"], ttlSeconds: 60 });
await cache.set("author:7:bio", { name: "Ada" }, { tags: ["author:7"], ttlSeconds: 300 });

// Updating a post invalidates both the detail key and list projections
const removedPosts = await cache.invalidateByTag("posts");
console.log("Removed post entries:", removedPosts);
console.log("Author bio still cached:", await cache.get("author:7:bio"));

// Namespace isolation ensures clearing one tenant never touches another
const tenantA = cache.namespaced("tenant-a");
const tenantB = cache.namespaced("tenant-b");
await tenantA.set("k", 1);
await tenantB.set("k", 2);
await tenantA.clear();
console.log("Tenant A:", await tenantA.get("k"), "Tenant B:", await tenantB.get("k"));

await cache.dispose();
```

## 5. Failure, Security & Performance Notes

- **Security**: Never authorize access from cached roles/permissions without pairing short TTLs with explicit invalidation or `RevocationStore` checks.
- **Performance**: Prefer tag sets (`deleteByTag`) over `SCAN` prefix scans on large Redis keyspaces when invalidating many related keys frequently.
