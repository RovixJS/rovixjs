# In-Memory Caching

## 1. What It Does

`MemoryCacheStore` provides a bounded, zero-dependency LRU + TTL cache backed by a `Map` with periodic unref'd expiration sweeping, caller-isolation value cloning (`cloneValues: true`), tag indexing, and health checks.

## 2. When to Use It

Use `MemoryCacheStore` for unit tests, single-process development, or strictly process-local caches. **Do not** rely on `MemoryCacheStore` for shared state across multiple Node.js instances or cluster workers.

## 3. Installation

```bash
pnpm add @rovixjs/cache
```

## 4. Configuration & Working Example

**File:** `src/in-memory-cache-example.ts`

```ts
import { MemoryCacheStore, createCache } from "@rovixjs/cache";

const store = new MemoryCacheStore({
  cleanupIntervalMs: 30_000,
  cloneValues: true,
  maxEntries: 1_000,
});

const cache = createCache({ defaultTtlMs: 5_000, store });

await cache.set("user:1:prefs", { locale: "en-US" }, { tags: ["user:1"] });
const prefs = await cache.get<{ locale: string }>("user:1:prefs");
console.log("Cached prefs:", prefs);
console.log("Health:", (await cache.ping()).status);
console.log("Stats:", store.getStats());

await cache.dispose();
```

## 5. Failure, Security & Performance Notes

- **Memory growth**: Always keep `maxEntries` bounded (`default: 10_000`) to prevent OOM under high cardinality keys.
- **Mutation isolation**: Keep `cloneValues: true` unless values are frozen/immutable and microsecond-level hot-path throughput requires `cloneValues: false`.
- **Multi-instance caveat**: Entries written to `MemoryCacheStore` are invisible to peer Node.js processes.
