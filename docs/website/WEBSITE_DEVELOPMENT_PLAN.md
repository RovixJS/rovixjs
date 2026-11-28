# RovixJS Official Website Development Plan

**Status:** Authoritative Architectural Implementation Plan  
**Target Repository:** `RovixJS/rovixjs-website`  
**Target Domain:** https://rovixjs.com  
**Date:** 2026-11-15  
**Related Documents:** [docs/audits/WEBSITE_COMPATIBILITY_AUDIT.md](../audits/WEBSITE_COMPATIBILITY_AUDIT.md), [WEBSITE_INTEGRATION_GUIDE.md](./WEBSITE_INTEGRATION_GUIDE.md), [WEBSITE_API_CONTRACT.md](./WEBSITE_API_CONTRACT.md)

---

## 1. Vision & Architectural Philosophy

The official website at **https://rovixjs.com** is the primary face and developer experience gateway for **RovixJS**, a performance-first, lightweight, TypeScript-native Node.js backend framework.

### Core Message to Developers

1. **Serious, Modern, Performance-First:** Demonstrates measurable speed, low latency, and efficient memory usage without superficial marketing claims.
2. **Premium Brand Identity:** Distinctive visual polish inspired by Fastify's clarity and developer focus, but possessing its own unmistakable character (emerald/slate/obsidian palette, geometric precision, and interactive terminal tooling).
3. **Simplicity and Practicality:** Clean developer experience without framework lock-in, zero mandatory decorators, zero runtime reflection, and practical constructor-based dependency injection.

---

## 2. Architecture & Technology Stack

The website is an independent project deployed as a containerized Node.js service running on RovixJS's native HTTP engine.

```
+-----------------------------------------------------------------------------------+
| RovixJS Official Website Application Architecture                                 |
+-----------------------------------------------------------------------------------+
| Backend Server:                                                                   |
|   - Engine: RovixJS Native Node Adapter (@rovixjs-internal/node)                  |
|   - Router: RovixJS Radix Tree Router (@rovixjs-internal/router)                  |
|   - Security: RovixJS Security Headers & Sliding Rate Limiter                    |
|   - Lifecycle: RovixJS Application Lifecycle & Logger (@rovixjs-internal/core)    |
+-----------------------------------------------------------------------------------+
| Rendering Pipeline:                                                               |
|   - Server-Side Rendering: React 19 (renderToString from react-dom/server)        |
|   - Routing: React Router 7 (StaticRouterProvider on server, Router on client)   |
|   - Client Hydration: hydrateRoot from react-dom/client                           |
+-----------------------------------------------------------------------------------+
| Frontend & Assets:                                                                |
|   - Styling: Tailwind CSS 3.4 with bespoke RovixJS Emerald palette               |
|   - Client Bundler: Vite 6 with production minification and hash fingerprinting  |
|   - Server Bundler: esbuild targeting Node.js 20+ ESM                             |
|   - Typography: Inter / Plus Jakarta Sans (body) + JetBrains Mono (code)         |
+-----------------------------------------------------------------------------------+
| SEO & Telemetry:                                                                  |
|   - Toolkit: react-ssr-seo-toolkit (Meta tags, OpenGraph, Schema.org JSON-LD)     |
|   - Endpoints: /sitemap.xml, /robots.txt, /llms.txt, /llms-full.txt               |
|   - Search Index: Inverted JSON search index precomputed at build time            |
+-----------------------------------------------------------------------------------+
```

---

## 3. Brand Identity & Visual Language

### 3.1 Color Palette

```
  OBSIDIAN BACKGROUNDS       ROVIX EMERALD ACCENTS        SLATE TEXT & BORDERS
  --------------------       ---------------------        --------------------
  Deep Dark:   #090D16       Primary Brand: #10B981       Text Primary:   #F8FAFC
  Card Dark:   #0F172A       Vibrant Hover: #34D399       Text Muted:     #94A3B8
  Border Dark: #1E293B       Deep Forest:   #059669       Border Muted:   #334155
```

### 3.2 Visual Distinctions

- **Geometric Precision:** Subtle background grid lines with emerald glowing radial gradients at key focal points.
- **Micro-Interactions:** Smooth copy buttons, active route indicators, glowing hover borders, and terminal animations.
- **Authentic Brand Logos:** Pure SVG logos for TypeScript, Node.js, PostgreSQL, Prisma, Drizzle, MongoDB, Vitest, and Pino.
- **Zero Decorative Fluff:** Every visual element serves to explain architecture, code ergonomics, or performance metrics.

---

## 4. Key Interactive Components

### 4.1 Header (`src/client/components/Header.tsx`)

- **Sticky Glassmorphic Bar:** `backdrop-blur-md bg-rovix-dark/80 border-b border-slate-800`.
- **Brand Logo:** Vector RovixJS geometric icon with crisp typography.
- **Navigation Links:** Documentation, Features, Benchmarks, Comparisons, GitHub, Discord.
- **Instant Search:** `Ctrl + K` / `Cmd + K` search bar opening the fast documentation search modal.
- **GitHub Counter:** Dynamic or cached star count badge.

### 4.2 Interactive CLI Animation (`src/client/components/CliAnimation.tsx`)

An interactive terminal simulator showcasing the project creation workflow:

```
$ npx create-rovixjs@latest my-app

? Select starter template:
  > Minimal (Lightweight HTTP & Router)
    Prisma (PostgreSQL / SQLite with Prisma ORM)
    Drizzle (PostgreSQL / MySQL with Drizzle ORM)
    Mongoose (MongoDB Document Store)

? Select package manager:
  > pnpm
    npm
    yarn
    bun

✔ Validated project destination
✔ Created transactional staging directory
✔ Generated 18 source files
✔ Initialized Git repository
✔ Committed initial application

Project created successfully in ./my-app!
```

#### Features:

- **Interactive Controls:** Play, Pause, Replay, Step-by-Step, Speed toggle (1x / 2x).
- **Template Selector:** Clickable tabs (Minimal, Prisma, Drizzle, Mongoose) showing real generated file structures.
- **One-Click Copy:** Instant copy of the `npx create-rovixjs@latest my-app` command with visual confirmation.
- **Authentic Stack Badges:** Visual badges highlighting the active technology stack.

### 4.3 Architecture Explorer (`src/client/components/ArchitectureDiagram.tsx`)

An interactive layer diagram allowing developers to explore how RovixJS packages compose together:

```
+-------------------------------------------------------------+
| Application Layer: Controllers, Services, Repositories     |
+-------------------------------------------------------------+
                              |
+-------------------------------------------------------------+
| Feature & DI Layer: defineFeature, Constructor Injection    |
+-------------------------------------------------------------+
                              |
+-------------------------------------------------------------+
| Router & Middleware: Radix-Tree Matcher, Security, Errors   |
+-------------------------------------------------------------+
                              |
+-------------------------------------------------------------+
| HTTP Contracts: HttpRequest, HttpResponse, Streaming Body   |
+-------------------------------------------------------------+
                              |
+-------------------------------------------------------------+
| Engine Adapter: @rovixjs/node (node:http socket draining)   |
+-------------------------------------------------------------+
```

### 4.4 Phase 10 Benchmark Showcase (`src/client/components/BenchmarkChart.tsx`)

Interactive benchmark visualizer powered by verified Phase 10 telemetry:

- **Metrics:** Requests Per Second (RPS), Latency (p50 / p99), Memory Allocation.
- **Comparative Workloads:**
  1. Plain HTTP Hello World.
  2. JSON Payload Serialization.
  3. 10-Layer Middleware Pipeline.
  4. Database Query with Drizzle / Prisma.
- **Framework Comparisons:** RovixJS vs Express 4, Fastify 5, and NestJS 10.

---

## 5. Complete Documentation Hierarchy (9 Sections, 35+ Topics)

The documentation engine powers full-text search, persistent sidebar navigation, on-page table of contents, and syntax-highlighted code blocks with functional/class-based tabs.

```
docs/
├── 01-getting-started/
│   ├── 01-introduction.md          # Philosophy, core principles, comparisons overview
│   ├── 02-quick-start.md            # 2-minute starter guide with create-rovixjs
│   ├── 03-cli-and-generation.md     # create-rovixjs options, rovix CLI generators
│   └── 04-project-structure.md      # Clean folder anatomy & conventions
├── 02-core-architecture/
│   ├── 01-architecture-overview.md  # Lightweight core, transport neutrality, package graph
│   ├── 02-application-lifecycle.md  # 6-state lifecycle, startup, rollback, shutdown
│   ├── 03-configuration.md          # Validated immutable configuration & secrets redaction
│   └── 04-error-handling.md         # Safe error boundaries, causes, diagnostic codes
├── 03-routing-and-middleware/
│   ├── 01-router-basics.md          # Radix tree, createRouter, static & dynamic routes
│   ├── 02-parameters-wildcards.md   # Dynamic :params, catch-all *path, query params
│   ├── 03-middleware-pipeline.md    # Pre/post handlers, execution order, short-circuiting
│   └── 04-security-and-rates.md     # CSP, HSTS, CORS, sliding-window rate limiting
├── 04-dependency-injection/
│   ├── 01-constructor-injection.md  # Zero-decorator DI via static readonly inject
│   ├── 02-tokens-and-scopes.md      # createToken<T>, Singleton, Transient, Request scopes
│   ├── 03-feature-modules.md        # defineFeature, exports, dependencies, encapsulation
│   └── 04-controllers-handlers.md   # Dual-style DX: Functional handlers & Class controllers
├── 05-database-integration/
│   ├── 01-database-overview.md      # ADR-017 reaffirmation: native client exposure
│   ├── 02-prisma-adapter.md         # @rovixjs/db-prisma: PostgreSQL, MySQL, SQLite, MongoDB
│   ├── 03-drizzle-adapter.md        # @rovixjs/db-drizzle: schema exposure, multi-dialect
│   └── 04-mongoose-adapter.md       # @rovixjs/db-mongoose: isolated connections & models
├── 06-validation-and-safety/
│   ├── 01-request-validation.md     # Standard Schema v1, Zod, Valibot, custom schemas
│   ├── 02-problem-details-rfc7807.md# Structured RFC 7807 JSON error responses
│   └── 03-security-best-practices.md# CIDR proxies, body size limits, timing-safe checks
├── 07-testing-and-tooling/
│   ├── 01-testing-applications.md   # Vitest unit testing, mock injection, contract tests
│   ├── 02-rovix-doctor.md           # Runtime diagnostics, env checks, secret protection
│   ├── 03-developer-generators.md   # rovix generate: controller, service, repo, feature
│   └── 04-benchmarking-guide.md     # Profiling, regression gates, performance auditing
├── 08-deployment-and-operations/
│   ├── 01-production-checklist.md   # Checklist before releasing to production
│   ├── 02-docker-containerization.md# Multi-stage Dockerfile, alpine runners, minimal size
│   ├── 03-kubernetes-and-clouds.md  # Health endpoints, graceful drain, cloud deployment
│   └── 04-logging-and-observability.md# Pino structured logging, correlation IDs
└── 09-comparisons/
    ├── 01-rovixjs-vs-express.md     # Express migration, performance, modern TypeScript
    ├── 02-rovixjs-vs-fastify.md     # Performance parity, DI built-in, no plugin trap
    ├── 03-rovixjs-vs-nestjs.md      # Zero decorators, 90% lighter, instant startup
    └── 04-rovixjs-vs-hono.md        # Node.js backend depth vs edge serverless focus
```

---

## 6. Framework Comparison Matrix

| Architectural Feature      | RovixJS                    | Express 4/5 | Fastify 5      | NestJS 10             | Hono               |
| :------------------------- | :------------------------- | :---------- | :------------- | :-------------------- | :----------------- |
| **Primary Runtime**        | Node.js (High-Perf)        | Node.js     | Node.js        | Node.js               | Multi-runtime/Edge |
| **Mandatory Decorators**   | **None (0%)**              | None        | None           | **Mandatory**         | None               |
| **Runtime Reflection**     | **Zero**                   | Zero        | Zero           | **reflect-metadata**  | Zero               |
| **Dependency Injection**   | Built-in Constructor DI    | None        | None (Plugins) | Built-in (Decorators) | External           |
| **Feature Encapsulation**  | Built-in (`defineFeature`) | None        | Plugin scope   | Modules               | Middleware         |
| **Database Integration**   | Native Adapters            | Third-party | Third-party    | Wrappers / Custom     | Third-party        |
| **Standard Schema v1**     | Built-in                   | None        | TypeProvider   | Pipes / Third-party   | Built-in validator |
| **RFC 7807 Error Output**  | Built-in                   | Manual      | Manual         | Exceptions            | Manual             |
| **Developer Diagnostics**  | Built-in (`doctor`)        | None        | None           | None                  | None               |
| **Cold Startup Time**      | **< 35ms**                 | ~40ms       | ~45ms          | **> 450ms**           | < 25ms             |
| **Memory Footprint (RSS)** | **~24 MB**                 | ~28 MB      | ~30 MB         | **~85 MB**            | ~20 MB             |

---

## 7. Search Architecture & SEO Strategy

### 7.1 Client-Side Instant Search (`Ctrl + K`)

- Precomputes an inverted JSON search index during `pnpm build:seo`.
- Index contains: `title`, `section`, `topic`, `headings`, `keywords`, `url`, and tokenized text snippets.
- Client queries the in-memory index (< 100KB gzipped) with Fuse.js or mini-search for sub-5ms search results without network latency.
- Fallback API endpoint: `GET /api/search?q={query}` for headless or low-resource clients.

### 7.2 Search Engine & AI Optimization

1. **Semantic HTML5:** Strict hierarchy (`<main>`, `<article>`, `<nav>`, `<aside>`, `<header>`, `<footer>`).
2. **Schema.org Structured Data:**
   - `SoftwareApplication` schema on homepage.
   - `TechArticle` schema on documentation pages with breadcrumbs.
   - `WebSite` schema with `potentialAction` for search engine site-search integration.
3. **Canonical URLs & OpenGraph:** Fully resolved absolute URLs (`https://rovixjs.com/docs/...`).
4. **Machine-Readable Documentation (`/llms.txt` and `/llms-full.txt`):** Structured plain text documentation designed specifically for AI developer assistants (Claude, ChatGPT, Gemini, Copilot).

---

## 8. Development Milestones & Execution Roadmap

```
+---------------------------------------------------------------------------------------+
| Website Development Milestones                                                        |
+-----------+-----------------------------------+---------------------------------------+
| Milestone | Scope                             | Key Deliverables                      |
+-----------+-----------------------------------+---------------------------------------+
| M1        | Project Scaffold & Packaging      | rovixjs-website repo, packed tarballs,|
|           |                                   | pnpm workspace, basic server          |
+-----------+-----------------------------------+---------------------------------------+
| M2        | Server & Synchronous SSR          | createNodeHttpServer, createRouter,   |
|           |                                   | renderToString, Document shell        |
+-----------+-----------------------------------+---------------------------------------+
| M3        | Brand Identity & Landing Page     | Obsidian/Emerald theme, Header, Hero, |
|           |                                   | Feature grid, Footer                  |
+-----------+-----------------------------------+---------------------------------------+
| M4        | Interactive Components            | CliAnimation terminal simulator,      |
|           |                                   | ArchitectureExplorer, BenchmarkChart  |
+-----------+-----------------------------------+---------------------------------------+
| M5        | Documentation Engine & Search     | 35+ markdown topics, code blocks,     |
|           |                                   | inverted search index, Ctrl+K modal   |
+-----------+-----------------------------------+---------------------------------------+
| M6        | Comparison Pages & Telemetry      | vs Express/Fastify/NestJS/Hono pages, |
|           |                                   | live benchmark charts                 |
+-----------+-----------------------------------+---------------------------------------+
| M7        | SEO, Sitemap & AI Endpoints       | sitemap.xml, robots.txt, llms.txt,    |
|           |                                   | Schema.org JSON-LD                    |
+-----------+-----------------------------------+---------------------------------------+
| M8        | Verification, Docker & Release    | Vitest suite, Dockerfile, E2E check,  |
|           |                                   | deployment readiness audit            |
+-----------+-----------------------------------+---------------------------------------+
```

---

## 9. Conclusion & Readiness Sign-Off

With the completion of:

1. `docs/audits/WEBSITE_COMPATIBILITY_AUDIT.md` (Technical compatibility confirmed)
2. `docs/website/WEBSITE_INTEGRATION_GUIDE.md` (Distribution & bootstrap documented)
3. `docs/website/WEBSITE_API_CONTRACT.md` (Formal API contracts defined)
4. `docs/website/WEBSITE_DEVELOPMENT_PLAN.md` (Design, content & execution mapped)

The RovixJS framework repository is **100% prepared** to support the implementation of the official website in `C:/Users/TONMOY/Documents/rovixjs-website`.
