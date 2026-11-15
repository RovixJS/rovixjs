# RovixJS Website Integration Guide

**Status:** Authoritative Architectural Guide  
**Applies to:** RovixJS Official Website (`RovixJS/rovixjs-website`)  
**Target Domain:** https://rovixjs.com  
**Date:** 2026-11-15  
**Related Audit:** [docs/audits/WEBSITE_COMPATIBILITY_AUDIT.md](../audits/WEBSITE_COMPATIBILITY_AUDIT.md)  
**Related Specifications:** [WEBSITE_API_CONTRACT.md](./WEBSITE_API_CONTRACT.md), [WEBSITE_DEVELOPMENT_PLAN.md](./WEBSITE_DEVELOPMENT_PLAN.md)

---

## 1. Executive Summary & Topology Decoupling

Following the architectural audit completed in `docs/audits/WEBSITE_COMPATIBILITY_AUDIT.md`, the RovixJS Official Website is maintained as a completely decoupled repository and standalone deployment:

| Attribute        | Framework Repository                                                              | Website Repository                                                                |
| :--------------- | :-------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------- |
| **Repository**   | `RovixJS/rovixjs`                                                                 | `RovixJS/rovixjs-website`                                                         |
| **Local Path**   | `C:/Users/TONMOY/Documents/rovixjs`                                               | `C:/Users/TONMOY/Documents/rovixjs-website`                                       |
| **Mission**      | Core engine, DI, HTTP adapter, router, security, database adapters, developer CLI | Official site, documentation engine, React 19 SSR, interactive CLI simulator, SEO |
| **Runtime Role** | Upstream library provider (`@rovixjs-internal/*` -> `@rovixjs/*`)                 | Production consumer application powered by RovixJS HTTP & Router                  |
| **Deployment**   | npm registry release (Phase 13)                                                   | Containerized Node.js service at `https://rovixjs.com`                            |

### Architectural Decoupling Principles

1. **Clean Separation of Concerns:**  
   The framework monorepo remains pure, lightweight, and focused on framework contracts. The website repo manages UI components, documentation markdown, search indexing, CSS stylesheets, client bundles, and production SEO.
2. **Zero Framework Contamination:**  
   React, Vite, Tailwind CSS, and frontend bundlers are strictly excluded from the framework repository. The framework monorepo has zero React runtime dependencies.
3. **Dogfooding & Validation:**  
   The website serves as the ultimate real-world consumer of RovixJS HTTP, routing, security, and lifecycle packages, validating public APIs before broad community release.

---

## 2. Framework Package Distribution Strategy

Before public npm registry publishing (Phase 13), the website repository consumes RovixJS framework packages. We have evaluated three distribution strategies:

### Strategy Comparison

```
+---------------------------------------------------------------------------------------+
| Distribution Strategy Matrix                                                          |
+--------------------------+-----------------------+------------------+-----------------+
| Strategy                 | Offline Reliability   | CI/CD Portability| Release Parity  |
+--------------------------+-----------------------+------------------+-----------------+
| A: Packed Tarballs       | 100% (Self-contained) | 100% (Zero auth) | 100% (Identical)|
| B: Git Dependencies      | 0% (Network-bound)    | Moderate (Git SSH| Low (Build step)|
| C: Public npm Registry   | High (Registry-bound) | High (Standard)  | Target (Final)  |
+--------------------------+-----------------------+------------------+-----------------+
```

### Strategy A: Packed Local Tarballs (Recommended Baseline)

The website repository consumes framework packages as `.packages/*.tgz` tarballs packed directly from framework builds via `pnpm pack`.

#### Advantages

- **100% Self-Contained:** The website repository builds and runs anywhere, offline, in any container or CI runner, without requiring access to the sibling framework workspace or private npm tokens.
- **Identical Package Semantics:** Simulates exact npm publishing semantics (package manifests, `exports` mapping, bundle files, bundled types, `.npmignore` filtering).
- **Zero Symlink Hazards:** Completely eliminates monorepo symlink traps, duplicate React instance errors, and module resolution ambiguities.

#### Implementation in `rovixjs-website/package.json`

```json
{
  "name": "rovixjs-website",
  "version": "1.0.0",
  "private": true,
  "type": "module",
  "dependencies": {
    "@rovixjs-internal/core": "file:.packages/rovixjs-internal-core-0.0.0.tgz",
    "@rovixjs-internal/http": "file:.packages/rovixjs-internal-http-0.0.0.tgz",
    "@rovixjs-internal/router": "file:.packages/rovixjs-internal-router-0.0.0.tgz",
    "@rovixjs-internal/node": "file:.packages/rovixjs-internal-node-0.0.0.tgz",
    "@rovixjs-internal/security": "file:.packages/rovixjs-internal-security-0.0.0.tgz"
  }
}
```

#### Framework Packaging Script (`scripts/pack-for-website.mjs`)

Run from the framework root (`c:/Users/TONMOY/Documents/rovixjs`):

```js
import { execSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";

const packages = ["core", "http", "router", "node", "security"];
const targetDir = resolve("..", "rovixjs-website", ".packages");

if (!existsSync(targetDir)) {
  mkdirSync(targetDir, { recursive: true });
}

for (const pkg of packages) {
  const pkgDir = resolve("packages", pkg);
  console.log(`Packing @rovixjs-internal/${pkg}...`);
  const output = execSync("pnpm pack --pack-destination " + targetDir, {
    cwd: pkgDir,
    encoding: "utf8",
  }).trim();
  console.log(`  -> ${output}`);
}
console.log("Successfully packed all framework packages for rovixjs-website.");
```

### Strategy C: Smooth Migration to Official npm Packages (Phase 13)

When RovixJS reaches Phase 13 and publishes to npm under `@rovixjs/*`, migrating the website repository requires **zero code changes**. Only the dependency declarations in `package.json` are updated:

```json
{
  "dependencies": {
    "@rovixjs/core": "^0.1.0",
    "@rovixjs/http": "^0.1.0",
    "@rovixjs/router": "^0.1.0",
    "@rovixjs/node": "^0.1.0",
    "@rovixjs/security": "^0.1.0"
  }
}
```

---

## 3. Website Development Environment & Tech Stack

### Runtime & Tooling Requirements

- **Node.js:** `>= 20.18.0` LTS (Node.js 22 LTS recommended).
- **Package Manager:** `pnpm` `>= 9.0.0`.
- **TypeScript:** `5.7.x` with `moduleResolution: "NodeNext"`, `strict: true`.

### Production Dependencies

| Package                      | Version          | Purpose                                                  |
| :--------------------------- | :--------------- | :------------------------------------------------------- |
| `@rovixjs-internal/core`     | `0.0.0` (packed) | Application lifecycle and configuration                  |
| `@rovixjs-internal/http`     | `0.0.0` (packed) | Transport-neutral HTTP contracts & response creators     |
| `@rovixjs-internal/router`   | `0.0.0` (packed) | High-performance radix-tree routing & middleware engine  |
| `@rovixjs-internal/node`     | `0.0.0` (packed) | Native `node:http` server adapter with socket draining   |
| `@rovixjs-internal/security` | `0.0.0` (packed) | CSP, HSTS, CORS, rate limiting, and security headers     |
| `react`                      | `19.0.0`         | UI component tree and server rendering                   |
| `react-dom`                  | `19.0.0`         | Server rendering (`react-dom/server`) & client hydration |
| `react-router`               | `7.2.0`          | Declarative routing and active navigation state          |
| `react-ssr-seo-toolkit`      | `1.2.0`          | Production SEO: `<SEOHead>`, meta tags, JSON-LD schemas  |
| `pino`                       | `9.6.0`          | High-performance structured logging                      |

### Development Dependencies

| Package                    | Version  | Purpose                                                   |
| :------------------------- | :------- | :-------------------------------------------------------- |
| `typescript`               | `5.7.3`  | Type checking and compiler definitions                    |
| `esbuild`                  | `0.25.0` | Blazing-fast server compilation                           |
| `vite`                     | `6.2.0`  | Client asset bundling, JSX transformation, and dev server |
| `tailwindcss`              | `3.4.17` | Utility-first styling with premium custom palette         |
| `postcss` / `autoprefixer` | `latest` | CSS vendor prefixing and optimization                     |
| `vitest`                   | `3.0.5`  | Fast unit and SSR contract testing                        |
| `pino-pretty`              | `13.0.0` | Formatted development console output                      |

---

## 4. Backend Architecture on RovixJS

The website backend runs directly on RovixJS using `createNodeHttpServer` and `createRouter`.

```
                  +-----------------------------------+
                  |      Incoming HTTP Request        |
                  +-----------------+-----------------+
                                    |
                                    v
                  +-----------------------------------+
                  |  RovixJS Security Middleware      |
                  |  - Security Headers (CSP, HSTS)   |
                  |  - Sliding-Window Rate Limiter    |
                  +-----------------+-----------------+
                                    |
                                    v
                  +-----------------------------------+
                  |         RovixJS Router            |
                  +-----------------+-----------------+
                                    |
      +-----------------+-----------+-----------+-----------------+
      |                 |                       |                 |
      v                 v                       v                 v
+-----------+     +------------+         +-------------+    +------------+
|  Static   |     | Search API |         |     SEO     |    | React 19   |
|  Assets   |     |  Endpoint  |         |  Endpoints  |    | Synchronous|
|  Handler  |     |            |         |  (Sitemap,  |    | SSR Handler|
| (/assets) |     |(/api/search|         | robots.txt) |    | (/*path)   |
+-----------+     +------------+         +-------------+    +------------+
```

### Complete Server Bootstrap Example (`src/server/main.ts`)

```ts
import { createNodeHttpServer } from "@rovixjs-internal/node";
import { createRouter } from "@rovixjs-internal/router";
import { createHtmlResponse, createJsonResponse, createTextResponse } from "@rovixjs-internal/http";
import {
  createSecurityHeadersMiddleware,
  createRateLimiterMiddleware,
} from "@rovixjs-internal/security";
import { renderPage } from "./ssr.js";
import { serveStaticFile } from "./static.js";
import { handleSearchQuery } from "./search.js";
import { generateSitemapXml, generateRobotsTxt, generateLlmsTxt } from "./seo.js";
import { pino } from "pino";

const logger = pino({ level: process.env.LOG_LEVEL || "info" });
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "0.0.0.0";

// 1. Build RovixJS Router
const router = createRouter((r) => {
  // Global Security Middleware
  r.use(
    createSecurityHeadersMiddleware({
      contentSecurityPolicy: {
        directives: {
          "default-src": ["'self'"],
          "script-src": ["'self'", "'unsafe-inline'"], // unsafe-inline for initial client state hydration
          "style-src": ["'self'", "'unsafe-inline'"],
          "img-src": ["'self'", "data:", "https:"],
          "font-src": ["'self'"],
          "connect-src": ["'self'"],
        },
      },
      frameOptions: "DENY",
      contentTypeOptions: "nosniff",
      xssProtection: "1; mode=block",
    }),
  );

  // Rate Limiter on API & SSR
  r.use(
    createRateLimiterMiddleware({
      windowMs: 60_000,
      max: 120, // 120 reqs/min per client IP
    }),
  );

  // 2. Health Check
  r.get("/health", async () => {
    return createJsonResponse(
      {
        status: "ok",
        framework: "RovixJS",
        timestamp: new Date().toISOString(),
        uptime: process.uptime(),
        memory: process.memoryUsage(),
      },
      200,
    );
  });

  // 3. SEO Endpoints
  r.get("/sitemap.xml", async () => {
    return new HttpResponse({
      status: 200,
      headers: {
        "content-type": "application/xml; charset=utf-8",
        "cache-control": "public, max-age=86400, stale-while-revalidate=3600",
      },
      body: generateSitemapXml(),
    });
  });

  r.get("/robots.txt", async () => {
    return createTextResponse(generateRobotsTxt(), 200);
  });

  r.get("/llms.txt", async () => {
    return createTextResponse(generateLlmsTxt(), 200);
  });

  // 4. Documentation Search API
  r.get("/api/search", async (req) => {
    const url = new URL(req.url, "http://localhost");
    const query = url.searchParams.get("q") || "";
    const results = handleSearchQuery(query);
    return createJsonResponse({ results }, 200);
  });

  // 5. Static Assets (/assets/*, /styles/*)
  r.get("/assets/*path", async (req) => {
    return serveStaticFile(req);
  });

  // 6. Catch-all React SSR Route
  r.get("/*path", async (req) => {
    try {
      const { html, statusCode } = await renderPage(req.url);
      return createHtmlResponse(html, statusCode);
    } catch (error) {
      logger.error({ err: error, url: req.url }, "SSR rendering failed");
      return createHtmlResponse("<h1>500 - Internal Server Error</h1>", 500);
    }
  });
});

// 2. Start RovixJS Node Server
const server = createNodeHttpServer({
  host: HOST,
  port: PORT,
  handler: router.handler,
  drainTimeoutMs: 10_000,
});

await server.start();
logger.info(`RovixJS Website running at http://${HOST}:${PORT}`);
```

---

## 5. React 19 Synchronous SSR Implementation

Following the audit findings, synchronous SSR via `renderToString` from `react-dom/server` is 100% compatible with RovixJS's `HttpResponse.body: string | Uint8Array`.

### Server Render Pipeline (`src/server/ssr.tsx`)

```tsx
import React from "react";
import { renderToString } from "react-dom/server";
import { StaticRouterProvider, createStaticRouter, createStaticHandler } from "react-router";
import { routes } from "../shared/routes.js";
import { Document } from "../shared/components/Document.js";

const handler = createStaticHandler(routes);

export async function renderPage(url: string): Promise<{ html: string; statusCode: number }> {
  const fetchReq = new Request(`http://localhost${url}`);
  const context = await handler.query(fetchReq);

  // Handle redirects
  if (context instanceof Response) {
    throw new Error("Redirect handling");
  }

  const router = createStaticRouter(handler.dataRoutes, context);

  // 1. Render App component to HTML string
  const appHtml = renderToString(
    <React.StrictMode>
      <StaticRouterProvider router={router} context={context} />
    </React.StrictMode>,
  );

  // 2. Render complete HTML document shell with SEO meta & asset links
  const fullHtml =
    "<!DOCTYPE html>" +
    renderToString(
      <Document
        appHtml={appHtml}
        initialState={{ url }}
        title="RovixJS — The High-Performance Node.js Backend Framework"
        description="Performance-first, lightweight, TypeScript-native backend framework with hybrid constructor DI and zero decorators."
      />,
    );

  return { html: fullHtml, statusCode: context.statusCode || 200 };
}
```

### Complete HTML Document Shell (`src/shared/components/Document.tsx`)

```tsx
import React from "react";

interface DocumentProps {
  appHtml: string;
  initialState: Record<string, unknown>;
  title: string;
  description: string;
}

export function Document({ appHtml, initialState, title, description }: DocumentProps) {
  return (
    <html lang="en" className="dark bg-rovix-dark text-slate-100 antialiased">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1.0" />
        <title>{title}</title>
        <meta name="description" content={description} />

        {/* Open Graph & Twitter */}
        <meta property="og:title" content={title} />
        <meta property="og:description" content={description} />
        <meta property="og:type" content="website" />
        <meta property="og:url" content="https://rovixjs.com" />
        <meta name="twitter:card" content="summary_large_image" />

        {/* Favicons */}
        <link rel="icon" type="image/svg+xml" href="/assets/favicon.svg" />

        {/* Production Stylesheet */}
        <link rel="stylesheet" href="/assets/index.css" />
      </head>
      <body>
        <div id="root" dangerouslySetInnerHTML={{ __html: appHtml }} />

        {/* Serialized State for Client Hydration */}
        <script
          dangerouslySetInnerHTML={{
            __html: `window.__ROVIX_STATE__ = ${JSON.stringify(initialState).replace(/</g, "\\u003c")};`,
          }}
        />

        {/* Client Hydration Script */}
        <script type="module" src="/assets/client.js" />
      </body>
    </html>
  );
}
```

---

## 6. Static Asset Serving & Security

Static assets must be served with strict path-traversal protection and RFC-compliant caching headers.

### Static File Handler (`src/server/static.ts`)

```ts
import { readFile, stat } from "node:fs/promises";
import { resolve, normalize, extname } from "node:path";
import { HttpResponse, HttpRequest } from "@rovixjs-internal/http";

const STATIC_ROOT = resolve(process.cwd(), "dist", "client");

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".woff2": "font/woff2",
  ".json": "application/json; charset=utf-8",
  ".ico": "image/x-icon",
};

export async function serveStaticFile(req: HttpRequest): Promise<HttpResponse> {
  const url = new URL(req.url, "http://localhost");
  const safePath = normalize(url.pathname).replace(/^(\.\.[\/\\])+/, "");
  const filePath = resolve(STATIC_ROOT, safePath.replace(/^\/assets\//, ""));

  // Prevent path traversal
  if (!filePath.startsWith(STATIC_ROOT)) {
    return new HttpResponse({ status: 403, body: "Forbidden" });
  }

  try {
    const fileStat = await stat(filePath);
    if (!fileStat.isFile()) {
      return new HttpResponse({ status: 404, body: "Not Found" });
    }

    const ext = extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || "application/octet-stream";
    const content = await readFile(filePath);

    // Hashed assets receive 1-year immutable caching
    const isImmutable = safePath.includes(".") && /[a-f0-9]{8,}/.test(safePath);
    const cacheControl = isImmutable
      ? "public, max-age=31536000, immutable"
      : "public, max-age=3600, stale-while-revalidate=86400";

    return new HttpResponse({
      status: 200,
      headers: {
        "content-type": contentType,
        "content-length": String(content.byteLength),
        "cache-control": cacheControl,
      },
      body: content,
    });
  } catch {
    return new HttpResponse({ status: 404, body: "Not Found" });
  }
}
```

---

## 7. Production Build & Deployment Pipeline

### Build Workflow

```
1. Client Build (Vite)
   Vite builds React client components, compiles Tailwind CSS, generates hashed asset bundles
   Output: dist/client/ (client.js, index.css, assets...)

2. Server Build (esbuild)
   esbuild bundles TypeScript server code with Node.js ESM platform target
   Output: dist/server/server.js

3. Search Index & Sitemap Precomputation
   Script generates search index from docs markdown and outputs static sitemap.xml
   Output: dist/server/search-index.json, dist/client/sitemap.xml

4. Production Execution
   NODE_ENV=production node dist/server/server.js
```

### Build Script (`package.json`)

```json
{
  "scripts": {
    "dev": "tsx watch src/server/main.ts",
    "build:client": "vite build --outDir dist/client",
    "build:server": "esbuild src/server/main.ts --bundle --platform=node --format=esm --target=node20 --outfile=dist/server/server.js --packages=external",
    "build:seo": "node scripts/generate-seo.mjs",
    "build": "pnpm build:client && pnpm build:server && pnpm build:seo",
    "start": "node dist/server/server.js",
    "test": "vitest run"
  }
}
```

### Dockerfile for Containerized Deployment

```dockerfile
# Multi-stage production Dockerfile
FROM node:22-alpine AS builder
WORKDIR /app
RUN corepack enable && corepack prepare pnpm@latest --activate

# Copy packed framework packages and manifest
COPY .packages/ .packages/
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile

# Copy source and build
COPY . .
RUN pnpm build

# Runner stage
FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000
ENV HOST=0.0.0.0

COPY --from=builder /app/package.json ./
COPY --from=builder /app/.packages/ .packages/
COPY --from=builder /app/node_modules/ ./node_modules/
COPY --from=builder /app/dist/ ./dist/

EXPOSE 3000
USER node
CMD ["node", "dist/server/server.js"]
```

---

## 8. Next Actions Checklist

- [x] Website Compatibility Audit completed (`docs/audits/WEBSITE_COMPATIBILITY_AUDIT.md`)
- [x] Package distribution strategy documented (Strategy A: Local Packed Tarballs)
- [x] Integration Guide established (`docs/website/WEBSITE_INTEGRATION_GUIDE.md`)
- [ ] API Contract documented (`docs/website/WEBSITE_API_CONTRACT.md`)
- [ ] Website Development Plan documented (`docs/website/WEBSITE_DEVELOPMENT_PLAN.md`)
- [ ] Validation suite verified
- [ ] Changes committed and pushed to `dev`
