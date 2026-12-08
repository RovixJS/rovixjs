# HTTP Caching Integration

## 1. What It Does

`@rovixjs/cache` provides explicit opt-in HTTP caching middleware (`httpCache`), `Cache-Control` builder middleware (`cacheControl`, `formatCacheControl`), SHA-256 ETag computation (`computeEtag`), and `If-None-Match` (`304 Not Modified`) handling (`matchesIfNoneMatch`).

## 2. When to Use It

Mount `httpCache` explicitly on public, idempotent `GET`/`HEAD` endpoints where response payloads can be safely shared or conditionally revalidated. **Never** cache private or authenticated responses unless explicitly scoped per user.

## 3. Installation

```bash
pnpm add @rovixjs/cache
```

## 4. Safety Rules (What Can and Cannot Be Cached)

- **Automatically bypassed**: `POST`/`PUT`/`PATCH`/`DELETE`, requests with `Cache-Control: no-store` or `no-cache`, requests carrying `Authorization` or `Cookie` (unless `allowAuthenticated: true` + `keyGenerator` or `varyHeaders`), responses with `Set-Cookie`, `Cache-Control: private` or `no-store`, and `Vary: *`.
- **Safe to cache**: Public `GET`/`HEAD` catalog, configuration, health-summary, or static-lookup JSON responses with bounded TTLs and explicit `varyHeaders`.

## 5. Complete Example

**File:** `src/http-cache-example.ts`

```ts
import { MemoryCacheStore, cacheControl, createCache, httpCache } from "@rovixjs/cache";
import { createApp } from "@rovixjs/node";
import { withTestServer } from "@rovixjs/testing";

const cache = createCache({ store: new MemoryCacheStore({ cleanupIntervalMs: 0 }) });
const app = createApp({ observability: false, rateLimit: false });

let originHits = 0;

app.get(
  "/api/catalog",
  {
    middleware: [
      httpCache({
        cache,
        cacheControl: { maxAge: 30, public: true, staleWhileRevalidate: 15 },
        etag: true,
        ttlSeconds: 30,
        varyHeaders: ["accept-encoding"],
      }),
    ],
  },
  (ctx) => {
    originHits += 1;
    return ctx.json({ items: ["keyboard", "mouse"], originHits });
  },
);

app.get(
  "/api/private-profile",
  { middleware: [cacheControl({ noStore: true, private: true })] },
  (ctx) => ctx.json({ user: "alice" }),
);

await withTestServer(app, async ({ client }) => {
  const first = await client.get("/api/catalog");
  const etag = first.headers["etag"];
  const second = await client.get("/api/catalog");
  const revalidated = await client.get("/api/catalog", {
    headers: typeof etag === "string" ? { "if-none-match": etag } : {},
  });
  console.log(
    "Statuses:",
    first.headers["x-cache"],
    second.headers["x-cache"],
    revalidated.statusCode,
  );
});

await cache.dispose();
```

## 6. Failure, Security & Performance Notes

- **Cross-user leak prevention**: `httpCache({ allowAuthenticated: true, cache })` throws at startup if neither `keyGenerator` nor `varyHeaders` is configured.
- **Performance**: `304 Not Modified` avoids serializing and transmitting response bodies when client ETags match.
