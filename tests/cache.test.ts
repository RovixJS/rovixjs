import {
  CACHE_STORE_TOKEN,
  CACHE_TOKEN,
  CacheManager,
  CacheSerializationError,
  MemoryCacheStore,
  cacheControl,
  computeEtag,
  createCache,
  createCacheFeature,
  createSafeJsonSerializer,
  formatCacheControl,
  httpCache,
  matchesIfNoneMatch,
  type CacheStore,
} from "@rovixjs/cache";
import { createApp, defineFeature } from "@rovixjs/node";
import { createFakeClock, withTestApplication } from "@rovixjs/testing";
import { afterEach, describe, expect, it, vi } from "vitest";

describe("@rovixjs/cache", () => {
  const storesToDispose: Array<{ dispose(): Promise<void> | void }> = [];

  afterEach(async () => {
    while (storesToDispose.length > 0) {
      await storesToDispose.pop()?.dispose();
    }
  });

  describe("MemoryCacheStore & Serializer", () => {
    it("stores, reads, expires via TTL, and tracks LRU eviction", () => {
      const clock = createFakeClock(10_000);
      const store = new MemoryCacheStore({
        cleanupIntervalMs: 0,
        clock: () => clock.now(),
        maxEntries: 2,
      });
      storesToDispose.push(store);

      expect(store.isDistributed).toBe(false);

      store.set("a", { count: 1 }, { tags: ["t1"], ttlMs: 500 });
      store.set("b", { count: 2 }, { tags: ["t1", "t2"] });

      // Access "a" so "b" becomes least recently used
      expect(store.get("a")).toEqual({ count: 1 });

      // Inserting "c" evicts "b" (LRU)
      store.set("c", { count: 3 });
      expect(store.get("b")).toBeUndefined();
      expect(store.get("a")).toEqual({ count: 1 });
      expect(store.get("c")).toEqual({ count: 3 });

      // Advance clock past "a" TTL
      clock.advanceBy(600);
      expect(store.get("a")).toBeUndefined();
      expect(store.has("a")).toBe(false);

      const stats = store.getStats();
      expect(stats.evictions).toBe(1);
      expect(stats.expirations).toBe(1);
      expect(stats.hits).toBe(3);
    });

    it("clones values by default to prevent caller mutation leaks and supports prefix/tag invalidation", () => {
      const store = new MemoryCacheStore({ cleanupIntervalMs: 0 });
      storesToDispose.push(store);

      const original = { items: [1, 2] };
      store.set("users:1", original, { tags: ["users", "org:acme"] });
      original.items.push(999);

      const retrieved = store.get("users:1") as { items: number[] } | undefined;
      expect(retrieved).toEqual({ items: [1, 2] });
      retrieved?.items.push(888);
      expect(store.get("users:1")).toEqual({ items: [1, 2] });

      store.set("users:2", { ok: true }, { tags: ["users"] });
      store.set("posts:1", { ok: true }, { tags: ["posts"] });

      expect(store.deleteByTag("users")).toBe(2);
      expect(store.get("users:1")).toBeUndefined();
      expect(store.get("users:2")).toBeUndefined();
      expect(store.get("posts:1")).toEqual({ ok: true });

      store.set("posts:2", { ok: true });
      expect(store.deleteByPrefix("posts:")).toBe(2);
      expect(store.get("posts:1")).toBeUndefined();
      expect(store.get("posts:2")).toBeUndefined();
    });

    it("rejects unsafe or unserializable JSON payloads and strips prototype pollution keys", () => {
      const serializer = createSafeJsonSerializer<Record<string, unknown>>();
      const circular: Record<string, unknown> = {};
      circular["self"] = circular;

      expect(() => serializer.serialize(circular)).toThrow(CacheSerializationError);
      expect(() => serializer.serialize({ fn: () => 1 })).toThrow(CacheSerializationError);
      expect(() => serializer.deserialize("{invalid-json")).toThrow(CacheSerializationError);

      const parsed = serializer.deserialize(
        '{"safe":"ok","__proto__":{"polluted":true},"nested":{"constructor":{"x":1},"a":2}}',
      );
      expect(parsed["safe"]).toBe("ok");
      expect(Object.prototype.hasOwnProperty.call(parsed, "__proto__")).toBe(false);
      expect((parsed as { polluted?: unknown }).polluted).toBeUndefined();
      expect((parsed["nested"] as Record<string, unknown>)["a"]).toBe(2);
    });
  });

  describe("CacheManager, Stampede Protection & Failure Policies", () => {
    it("isolates namespaces, validates keys, and coalesces concurrent getOrSet misses", async () => {
      const store = new MemoryCacheStore({ cleanupIntervalMs: 0 });
      const cache = createCache({
        defaultTtl: 60,
        keyPrefix: "svc",
        namespace: "catalog",
        store,
      });
      storesToDispose.push(cache);

      await expect(cache.get("")).rejects.toThrow(/non-empty/);
      await expect(cache.get("bad key\n")).rejects.toThrow(/control characters/);

      let factoryCalls = 0;
      const factory = async () => {
        factoryCalls += 1;
        await new Promise((resolve) => setTimeout(resolve, 25));
        return { price: 42 };
      };

      const results = await Promise.all(
        Array.from({ length: 10 }, () => cache.getOrSet("sku:1", factory)),
      );
      expect(factoryCalls).toBe(1);
      for (const r of results) {
        expect(r).toEqual({ price: 42 });
      }

      // Namespace isolation
      const tenantA = cache.namespaced("tenantA");
      const tenantB = cache.namespaced("tenantB");
      await tenantA.set("config", { theme: "dark" });
      expect(await tenantB.get("config")).toBeUndefined();
      expect(await tenantA.get("config")).toEqual({ theme: "dark" });

      // Errors in factory do not poison cache or leave stuck inFlight promise
      await expect(
        cache.getOrSet("sku:fail", () => {
          throw new Error("db error");
        }),
      ).rejects.toThrow("db error");
      const recovered = await cache.getOrSet("sku:fail", () => ({ price: 99 }));
      expect(recovered).toEqual({ price: 99 });
    });

    it("honors fail-open and throw failure policies explicitly", async () => {
      const brokenStore: CacheStore = {
        delete: () => {
          throw new Error("redis down");
        },
        get: () => {
          throw new Error("redis down");
        },
        isDistributed: true,
        name: "broken",
        set: () => {
          throw new Error("redis down");
        },
      };

      const onError = vi.fn();
      const failOpenCache = createCache({
        onError,
        readFailurePolicy: "fail-open",
        store: brokenStore,
        writeFailurePolicy: "fail-open",
      });

      expect(await failOpenCache.get("k1")).toBeUndefined();
      await expect(failOpenCache.set("k1", "v1")).resolves.toBeUndefined();
      expect(await failOpenCache.delete("k1")).toBe(false);
      expect(onError).toHaveBeenCalledTimes(3);

      const strictCache = createCache({
        readFailurePolicy: "throw",
        store: brokenStore,
        writeFailurePolicy: "throw",
      });
      await expect(strictCache.get("k1")).rejects.toThrow(/Cache read failed/);
      await expect(strictCache.set("k1", "v1")).rejects.toThrow(/Cache write failed/);
      await expect(strictCache.delete("k1")).rejects.toThrow(/Cache delete failed/);
    });

    it("integrates with functional and class-based DI via createCacheFeature", async () => {
      class ProductCacheService {
        static readonly inject = [CacheManager] as const;
        readonly cache: CacheManager;
        constructor(cache: CacheManager) {
          this.cache = cache;
        }
      }

      const store = new MemoryCacheStore({ cleanupIntervalMs: 0 });
      const productsFeature = defineFeature({
        name: "products",
        providers: [ProductCacheService],
        routes(routes, container) {
          routes.get("/products/:id", async (ctx) => {
            const svc = container.get(ProductCacheService);
            const fromToken = container.get(CACHE_TOKEN);
            expect(svc.cache).toBe(fromToken);
            expect(container.has(CACHE_STORE_TOKEN)).toBe(true);

            const id = ctx.getParam("id");
            const item = await svc.cache.getOrSet(`product:${id}`, () => ({
              id,
              name: `Item ${id}`,
            }));
            return ctx.json(item);
          });
        },
      });

      await withTestApplication(
        {
          features: [createCacheFeature({ store }), productsFeature],
        },
        async ({ client }) => {
          const res = await client.get("/products/7");
          expect(res.statusCode).toBe(200);
          expect(res.json()).toEqual({ id: "7", name: "Item 7" });
        },
      );
    });
  });

  describe("HTTP Cache Middleware, ETag, Vary & Auth Isolation", () => {
    it("formats Cache-Control headers and computes/matches ETags", () => {
      expect(
        formatCacheControl({
          mustRevalidate: true,
          public: true,
          sMaxAge: 120,
          staleWhileRevalidate: 30,
        }),
      ).toBe("public, s-maxage=120, stale-while-revalidate=30, must-revalidate");

      const tag = computeEtag('{"hello":"world"}');
      expect(tag.startsWith('"')).toBe(true);
      expect(matchesIfNoneMatch(tag, tag)).toBe(true);
      expect(matchesIfNoneMatch(`W/${tag}`, tag)).toBe(true);
      expect(matchesIfNoneMatch("*", tag)).toBe(true);
      expect(matchesIfNoneMatch('"other"', tag)).toBe(false);
    });

    it("prevents caching authenticated requests, Set-Cookie, private/no-store, and respects Vary + 304", async () => {
      const cache = createCache({
        store: new MemoryCacheStore({ cleanupIntervalMs: 0 }),
      });
      storesToDispose.push(cache);

      // Misconfiguration guard: allowAuthenticated without keyGenerator/varyHeaders throws
      expect(() => httpCache({ allowAuthenticated: true, cache })).toThrow(
        /keyGenerator or varyHeaders/,
      );

      let hitsToOrigin = 0;
      const app = createApp({
        middleware: [
          httpCache({
            cache,
            cacheControl: { maxAge: 60, public: true },
            etag: true,
            ttlSeconds: 60,
            varyHeaders: ["accept-language"],
          }),
        ],
        observability: false,
        routes: (routes) => {
          routes.get("/catalog", (ctx) => {
            hitsToOrigin += 1;
            const lang = ctx.request.headers["accept-language"] ?? "en";
            return ctx.json({ hitsToOrigin, lang });
          });
          routes.get("/private", (ctx) => {
            hitsToOrigin += 1;
            return ctx.json(
              { secret: true },
              { headers: { "cache-control": "private, no-store" } },
            );
          });
          routes.get("/cookie-setter", (ctx) => {
            hitsToOrigin += 1;
            return ctx.json({ ok: true }, { headers: { "set-cookie": "sid=abc; HttpOnly" } });
          });
          routes.post("/catalog", (ctx) => {
            hitsToOrigin += 1;
            return ctx.json({ created: true }, 201);
          });
        },
      });

      await app.initialize();
      try {
        // 1. First GET /catalog -> MISS, caches response
        const res1 = await app.handle({
          body: (async function* () {})(),
          headers: { "accept-language": "en" },
          method: "GET",
          signal: new AbortController().signal,
          url: "/catalog",
        });
        expect(res1.statusCode).toBe(200);
        expect(res1.headers?.["x-cache"]).toBe("MISS");
        const etag = String(res1.headers?.["etag"]);
        expect(etag.length).toBeGreaterThan(5);

        // 2. Second GET /catalog -> HIT
        const res2 = await app.handle({
          body: (async function* () {})(),
          headers: { "accept-language": "en" },
          method: "GET",
          signal: new AbortController().signal,
          url: "/catalog",
        });
        expect(res2.statusCode).toBe(200);
        expect(res2.headers?.["x-cache"]).toBe("HIT");
        expect(hitsToOrigin).toBe(1);

        // 3. Conditional request with If-None-Match -> 304 Not Modified
        const res304 = await app.handle({
          body: (async function* () {})(),
          headers: { "accept-language": "en", "if-none-match": etag },
          method: "GET",
          signal: new AbortController().signal,
          url: "/catalog",
        });
        expect(res304.statusCode).toBe(304);
        expect(res304.body).toBeUndefined();

        // 4. Different Vary header ("fr") misses and caches separately
        const resFr = await app.handle({
          body: (async function* () {})(),
          headers: { "accept-language": "fr" },
          method: "GET",
          signal: new AbortController().signal,
          url: "/catalog",
        });
        expect(resFr.headers?.["x-cache"]).toBe("MISS");
        expect(JSON.parse(String(resFr.body))).toEqual({ hitsToOrigin: 2, lang: "fr" });

        // 5. Authenticated request with Authorization or Cookie bypasses shared cache
        const resAuth = await app.handle({
          body: (async function* () {})(),
          headers: { "accept-language": "en", authorization: "Bearer user-jwt" },
          method: "GET",
          signal: new AbortController().signal,
          url: "/catalog",
        });
        expect(resAuth.headers?.["x-cache"]).toBe("BYPASS");
        expect(hitsToOrigin).toBe(3);

        // 6. Cache-Control: private/no-store and Set-Cookie responses are NEVER cached
        const resPriv = await app.handle({
          body: (async function* () {})(),
          headers: {},
          method: "GET",
          signal: new AbortController().signal,
          url: "/private",
        });
        expect(resPriv.headers?.["x-cache"]).toBe("BYPASS");

        const resCookie = await app.handle({
          body: (async function* () {})(),
          headers: {},
          method: "GET",
          signal: new AbortController().signal,
          url: "/cookie-setter",
        });
        expect(resCookie.headers?.["x-cache"]).toBe("BYPASS");

        // 7. POST bypasses cache
        const resPost = await app.handle({
          body: (async function* () {})(),
          headers: {},
          method: "POST",
          signal: new AbortController().signal,
          url: "/catalog",
        });
        expect(resPost.headers?.["x-cache"]).toBe("BYPASS");
      } finally {
        await app.shutdown();
      }
    });

    it("supports cacheControl middleware without overwriting explicit handler directives", async () => {
      await withTestApplication(
        {
          middleware: [cacheControl({ maxAge: 30, public: true })],
          routes: (routes) => {
            routes.get("/public", (ctx) => ctx.json({ ok: true }));
            routes.get("/override", (ctx) =>
              ctx.json({ secret: true }, { headers: { "cache-control": "no-store" } }),
            );
          },
        },
        async ({ client }) => {
          const pub = await client.get("/public");
          expect(pub.headers["cache-control"]).toBe("public, max-age=30");
          const ov = await client.get("/override");
          expect(ov.headers["cache-control"]).toBe("no-store");
        },
      );
    });
  });
});
