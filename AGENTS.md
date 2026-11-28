# RovixJS Agent Instructions & Shared AI Foundation

This document is the mandatory, canonical starting point and operational manual for every AI coding agent working in this repository—including OpenAI Codex, Google Gemini, Google Antigravity, and all future agents.

Its purpose is to guarantee absolute architectural consistency, prevent drift, protect project principles, enforce rigorous quality gates, and maintain clean multi-agent collaboration across all phases.

---

## 1. Source of Truth & Authority Hierarchy

Treat the repository documentation and verified implementation as the sole sources of truth. Previous chat history, conversational summaries, undocumented assumptions, or external defaults from other frameworks are strictly non-authoritative.

When resolving questions, planning, or validating changes, consult authoritative sources in this exact order:

1. **`AGENTS.md`** (this file): Working rules, collaboration protocols, constraints, and handoff standards.
2. **`ROVIXJS_MASTER_SPEC.md`**: Master requirement ledger, requirement IDs (`VISION-*`, `ARCH-*`, `PKG-*`, etc.), and their formal approval status (`CONFIRMED`, `PROPOSED`, `PENDING`, `DEFERRED`).
3. **`docs/architecture/DECISIONS.md` & `docs/architecture/adr/*`**: Architectural decision index and individual ADRs recording formal decisions, context, status, and rationale.
4. **`docs/architecture/ARCHITECTURE.md`**: High-level canonical architecture summary and runtime topology.
5. **`PROJECT_STATUS.md`**: Verified implementation state, historical delivery evidence, known limitations, and active owner gates.
6. **`ROADMAP.md`**: Phase sequencing, inter-phase dependencies, and completion status.
7. **Canonical Design Documents (`docs/architecture/*.md`)**: Detailed specifications for subsystems (Core, HTTP, Router, DI, Security, Database, CLI, Benchmarks).
8. **Implementation Evidence**: Development reports (`docs/development/*`), package source code, tests, and configuration.

> [!IMPORTANT]
> **Implementation Evidence Rule**: Implementation does not silently promote a `PROPOSED`, `PENDING`, or `DEFERRED` requirement. A working prototype or passing test is empirical evidence only; it does not constitute architectural approval or a public API commitment. If code and documentation disagree, halt and identify the conflict before proceeding.

---

## 2. Product Vision & Design Philosophy

RovixJS is an independent backend framework built specifically for the Node.js runtime. It possesses its own architectural identity and is not an Express clone, Fastify wrapper, or NestJS facsimile.

### 2.1 Core Vision (`VISION-001` – `VISION-007`)

- **Permanent Name**: RovixJS (`VISION-001`).
- **Node.js Primary Runtime**: Optimized directly for Node.js (`VISION-002`). Theoretical cross-runtime portability (Deno/Bun/browser) must never compromise Node.js throughput, latency, or idiomatic behavior.
- **Lightweight & Efficient**: Ultra-low latency, bounded CPU/memory footprint, and minimal allocation overhead on request hot paths (`VISION-003`).
- **Secure by Default**: Built-in production hardening, trust boundaries, defensive parsing, and strict secret redaction (`VISION-004`).
- **Approachable Developer Experience**: Intuitive APIs suitable for microservices, high-throughput APIs, and enterprise applications (`VISION-005`).
- **TypeScript First-Class**: Developed in strict TypeScript with full type safety while maintaining clean JavaScript authoring support (`VISION-006`).
- **Modular Ecosystem Compatibility**: Seamless interoperability with standard Node.js ecosystem packages (`VISION-007`).

### 2.2 Strict Value Priority (`VISION-008`)

When architectural, performance, or design trade-offs arise, evaluate decisions in this strict hierarchy:
$$\text{Performance} \succ \text{Security} \succ \text{Developer Experience (DX)} \succ \text{Scalability} \succ \text{Maintainability} \succ \text{Reliability}$$

### 2.3 Prohibited Architectural Patterns (`VISION-009`, `VISION-010`, `ADR-001`)

- **NO NestJS-Style Ceremony**: Do not introduce mandatory Controller/Service/Module layering or heavy class hierarchies.
- **NO Mandatory Decorators**: Prohibit experimental decorators (`@Injectable`, `@Controller`, `@Inject`) as a requirement for core usage.
- **NO Runtime Reflection**: Prohibit `reflect-metadata` and request-time metadata scanning.
- **NO Artificial Framework Abstractions**: Avoid synthetic repository facades, query wrappers, or universal database query builders (reaffirming `ADR-017`).
- **NO Mutable Global Containers**: Application state, DI containers, and lifecycle management must remain strictly isolated within application instances.

---

## 3. Architecture Overview & Core Mechanics

RovixJS employs a **feature-oriented, function-first hybrid architecture** (`ARCH-001`, `ARCH-002`, `ADR-001`). Functions are preferred for route handlers, middleware, factories, and composition; classes are utilized where state encapsulation, lifecycle management, strategy substitution, or constructor injection provides genuine clarity.

```text
                      [ HTTP Request ]
                             │
                             ▼
               ┌───────────────────────────┐
               │    packages/node Server    │  (Graceful drain, Node socket handling)
               └─────────────┬─────────────┘
                             │  (Normalizes to transport-neutral Request)
                             ▼
               ┌───────────────────────────┐
               │   packages/http Pipeline  │  (RFC 7807 Problem Details boundary)
               └─────────────┬─────────────┘
                             │
                             ▼
               ┌───────────────────────────┐
               │   packages/router Trie    │  (Precompiled static/param/catch-all tries)
               └─────────────┬─────────────┘
                             │
                             ▼
               ┌───────────────────────────┐
               │   Compiled Middleware     │  (Guarded next(), reverse error unwind)
               └─────────────┬─────────────┘
                             │
                             ▼
               ┌───────────────────────────┐
               │  Feature Handler Context  │  (Functional ctx OR Class controller dispatch)
               └─────────────┬─────────────┘
                             │
                             ▼
               ┌───────────────────────────┐
               │   Feature / DI Services   │  (Isolated Application / Request containers)
               └───────────────────────────┘
```

### 3.1 Transport Neutrality

- Transport-neutral abstractions (`packages/http`) define HTTP requests, responses, handlers, and middleware completely free of `node:http` or platform-specific objects.
- Platform adapters (`packages/node`) bridge engine-native incoming requests (`IncomingMessage`, `ServerResponse`) to transport-neutral contracts. Engine-native escape hatches are isolated within adapter-specific contexts.

### 3.2 Precomputation Over Request-Time Reflection

- Route tries, structural conflict validation, middleware pipelines, provider dependency graphs, and schema bindings are compiled at application startup.
- Request hot paths execute zero dynamic discovery, regex recompilation, route sorting, or dependency graph traversals.

### 3.3 Application Lifecycle State Machine (`ADR-023`)

Application instances encapsulate an observable six-state lifecycle:
$$\text{created} \longrightarrow \text{initializing} \longrightarrow \text{ready} \longrightarrow \text{shuttingDown} \longrightarrow \text{stopped}$$
$$\text{initializing / shuttingDown} \longrightarrow \text{failed} \longrightarrow \text{shuttingDown}$$

- **Transactional Initialization**: If startup fails at any phase, previously initialized resources rollback immediately in reverse order.
- **Bounded Reverse Cleanup**: Graceful shutdown traverses resources in strict reverse topological order under an enforceable deadline (`shutdownTimeoutMs`) with cooperative abort signaling.

---

## 4. Monorepo Package Topology & Responsibilities

RovixJS is organized as a pnpm monorepo maintaining a strict inward-pointing dependency architecture:

```text
packages/router ───────┐
                       ▼
packages/security ──► packages/http ◄── packages/node
                            ▲                  │
packages/validation ────────┼──────────────────┤
                            │                  ▼
packages/database ──────────────────────► packages/core
       ▲                                      ▲
       ├───── packages/db-prisma              │
       ├───── packages/db-drizzle             │
       └───── packages/db-mongoose            │
                                              │
packages/logger-pino ─────────────────────────┴──► packages/http
```

### 4.1 Package Inventory

| Package Directory         | Workspace Name                  | Current Scope & Responsibility                                                                                                                                                                                                                                               | Runtime Dependencies                          |
| :------------------------ | :------------------------------ | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------- |
| `packages/core`           | `@rovixjs-internal/core`        | Application lifecycle state machine, container/DI, feature boundaries, provider graph, reverse resource manager, configuration with redaction, base errors, structured logger boundary.                                                                                      | **Zero**                                      |
| `packages/http`           | `@rovixjs-internal/http`        | Transport-neutral request/response/handler contracts, middleware runner with short-circuiting and guarded continuation, server configuration, RFC 7807 Problem Details and typed `HttpError` hierarchy.                                                                      | **Zero**                                      |
| `packages/router`         | `@rovixjs-internal/router`      | Method-specific radix tries, static/param/catch-all matching, parameter decoding, structural conflict detection, route metadata, route grouping, 405 method mismatch negotiation, auto HEAD/OPTIONS, and type inference.                                                     | `http`                                        |
| `packages/node`           | `@rovixjs-internal/node`        | `node:http` transport adapter, graceful socket drain, lifecycle integration, native request/response streaming.                                                                                                                                                              | `core`, `http`                                |
| `packages/validation`     | `@rovixjs-internal/validation`  | Standard Schema v1 (`~standard`) engine and custom validation functions, typed validation middleware, non-destructive WeakMap context storage, RFC 7807 `ValidationError`.                                                                                                   | **Zero**                                      |
| `packages/security`       | `@rovixjs-internal/security`    | Security headers preset (HSTS, CSP, etc.), strict CORS, double-submit cookie CSRF with timingSafeEqual, CIDR proxy trust, streaming body limits, prototype pollution defense, sliding rate limiter.                                                                          | `core`, `http`                                |
| `packages/database`       | `@rovixjs-internal/database`    | Generic database adapter contracts, branded typed tokens, lifecycle integration (topological startup, rollback, reverse shutdown), health checking engine, credential redaction.                                                                                             | `core`                                        |
| `packages/db-prisma`      | `@rovixjs-internal/db-prisma`   | Prisma adapter exposing native `PrismaClient` (ADR-017), optional connection resilience, transactions, diagnostic ping, credential redaction.                                                                                                                                | `core`, `database` _(Peer: `@prisma/client`)_ |
| `packages/db-drizzle`     | `@rovixjs-internal/db-drizzle`  | Drizzle adapter exposing native Drizzle client and schemas (ADR-017), automated driver pool teardown, driver-agnostic support (PostgreSQL, MySQL, SQLite), optional resilience, health checks.                                                                               | `core`, `database` _(Peer: `drizzle-orm`)_    |
| `packages/db-mongoose`    | `@rovixjs-internal/db-mongoose` | Mongoose adapter exposing native `Connection` and `Model` (ADR-017), isolated `createConnection()`, model overwrite prevention, multi-document transactions, ping diagnostics.                                                                                               | `core`, `database` _(Peer: `mongoose`)_       |
| `packages/logger-pino`    | `@rovixjs-internal/logger-pino` | Official Pino structured logging integration, request-scoped child loggers, correlation IDs, framework error serialization, deep secret redaction, lifecycle integration.                                                                                                    | `core`, `http` _(Peer: `pino`)_               |
| `packages/create-rovixjs` | `create-rovixjs`                | Standalone zero-dependency project initializer CLI (`npx create-rovixjs`), interactive wizard, non-interactive flags, JSON plans, transactional sibling-filesystem staging (`.rovixjs-staging-*`), atomic directory rename, 4 starters (Minimal, Prisma, Drizzle, Mongoose). | **Zero**                                      |
| `packages/cli`            | `@rovixjs-internal/cli`         | Standalone developer CLI (`rovix`), zero runtime dependencies, dual-style generators (controller, service, repository, middleware, guard, validator, feature) with live `tsc` verification, path-traversal & reserved-device sanitization, `rovix doctor` diagnostics.       | **Zero**                                      |

> [!CAUTION]
> **Boundary Protection Invariant**: `packages/core` must **NEVER** import from HTTP, Router, Node, Database, or any optional package. Package boundaries must be strictly preserved. Do not introduce helper packages or scaffold empty packages without an explicit, approved ADR.

---

## 5. Dependency Management Rules

1. **Inward Dependency Direction**: Higher-level packages depend inward on lower-level primitives. Primitives never import or reference high-level consumers.
2. **Zero-Dependency Mandate**: The core framework packages (`core`, `http`, `router`, `node`, `validation`, `security`, `database`, `create-rovixjs`, `cli`) must maintain **zero runtime third-party dependencies**. Use Node.js built-ins (`node:fs/promises`, `node:path`, `node:crypto`, `node:util`, `node:http`, `node:readline/promises`, etc.).
3. **Optional Peer Dependencies**: Database adapters (`db-prisma`, `db-drizzle`, `db-mongoose`) declare vendor ORMs/drivers as optional peer dependencies (`peerDependenciesMeta: { optional: true }`). Never force a database driver onto users who do not use it.
4. **Workspace Linking**: Internal dependencies must use the `workspace:*` protocol in package manifests.
5. **Package Justification**: Never create a package without a distinct deployment, installation, security, or release boundary (`ARCH-010`).

---

## 6. TypeScript & ESM Conventions

1. **Pure ESM Monorepo**: All packages use `"type": "module"`. CommonJS output is prohibited unless an explicit dual-publishing ADR is approved.
2. **Strict Compiler Baseline**: Strict configuration in `tsconfig.base.json`:
   - `"strict": true`, `"noImplicitAny": true`, `"strictNullChecks": true`
   - `"exactOptionalPropertyTypes": true`, `"noUncheckedIndexedAccess": true`
   - `"module": "NodeNext"`, `"moduleResolution": "NodeNext"`
3. **Explicit Import Specifiers**: All relative imports in source files must specify the explicit `.js` extension (e.g., `import { App } from "./app.js";`), conforming to Node.js ESM standards.
4. **Strict Export Maps**: Every package `package.json` must expose explicit `"exports"` maps defining subpaths, `"types"`, and `"import"` targets. Direct deep-file imports from unexported internals are forbidden.
5. **Branded Typed Tokens**: Dependency injection tokens must use branded types (via `createToken<T>()` or symbol branding) to prevent string collisions while guaranteeing complete type inference.
6. **No `any` Escapes**: Do not use `any`. Use `unknown` with narrowing, generics, or discriminated unions.

---

## 7. API Design Principles

- **Function-First Ergonomics**: Provide expressive functional APIs as the primary interface (`defineFeature`, `createValidationMiddleware`, `securityPreset`).
- **First-Class Hybrid Support**: Functional and class-based patterns must achieve full DX and performance parity. Class-based controllers and services are fully supported via constructor injection.
- **Explicit Declarations**: Route definitions, dependencies, provider bindings, and configuration overrides must be explicitly declared. Never rely on magical side-effects, implicit globals, or ambient scanning.
- **Defensive Immutability**: Configuration objects, route parameter records, and request context headers must be frozen (`Object.freeze`) and stripped of prototype pollution (`Object.create(null)`).
- **Predictable Error Failures**: Fallback to safe HTTP error responses (e.g., 400 Bad Request on malformed URI percent-encoding; 404 Not Found on unknown paths; 500 Internal Server Error on unhandled exceptions).

---

## 8. Dependency Injection & Feature System Philosophy (`ADR-029`)

RovixJS implements a zero-decorator, zero-reflection hybrid DI system:

### 8.1 Registration & Declaration Styles

- **Class-Based Constructor DI**:
  ```ts
  export class UserService {
    static readonly inject = [USER_REPOSITORY_TOKEN, LOGGER_TOKEN] as const;
    constructor(
      private readonly users: UserRepository,
      private readonly logger: Logger,
    ) {}
  }
  ```
- **External / Pure Class Provider**:
  ```ts
  defineProvider({
    provide: USER_SERVICE_TOKEN,
    useClass: ExternalUserService,
    inject: [USER_REPOSITORY_TOKEN, LOGGER_TOKEN],
    scope: "singleton",
  });
  ```
- **Functional Handler Injection**:
  ```ts
  const feature = defineFeature({
    name: "users",
    register(routes, ctx) {
      routes.get("/users/:id", async (context) => {
        const userService = ctx.get(USER_SERVICE_TOKEN);
        return HttpResponse.json(await userService.findById(context.params.id));
      });
    },
  });
  ```

### 8.2 DI Lifecycle Scopes

- `singleton` (default): Created once per application container, cached, and reused across all requests.
- `transient`: Instantiated anew on every `.get()` or resolution request.
- `request`: Created once per incoming HTTP request container and disposed when the request completes.

### 8.3 Invariants & Validation

- **Cycle Detection**: Dependency graphs are topologically sorted at startup. Cycles throw `ContainerError` during compilation, failing fast before traffic is accepted.
- **Scope Violation Checks**: A `singleton` provider can **never** depend on a `request` provider. Doing so throws an immediate startup error.
- **Feature Encapsulation**: Providers declared inside a feature are private to that feature by default. To expose a provider to peer features, it must be explicitly listed in `exports`.

---

## 9. Error Handling Conventions (`ADR-010`, `ADR-030`)

1. **Centralized Error Boundary**: The HTTP engine wraps request execution in a centralized, safe error handler (`createHttpErrorHandler`).
2. **RFC 7807 Problem Details**: Client-facing errors format as `application/problem+json`:
   ```json
   {
     "type": "https://rovixjs.org/errors/validation-error",
     "title": "Bad Request",
     "status": 400,
     "detail": "Request body validation failed",
     "instance": "/users",
     "code": "VALIDATION_FAILED",
     "issues": []
   }
   ```
3. **Typed `HttpError` Hierarchy**: Use dedicated error classes (`BadRequestError`, `UnauthorizedError`, `ForbiddenError`, `NotFoundError`, `ConflictError`, `PayloadTooLargeError`, `InternalServerError`).
4. **Preserve Error Causality**: Always retain root causes internally (`new HttpError("DB failure", { cause: originalError })`) for diagnostics and logging.
5. **Strict Secret & Stack Redaction**:
   - In production (`NODE_ENV === "production"`), stack traces and raw error messages must never be exposed to clients.
   - Connection strings, credentials, and authentication tokens in error causes or logs must be redacted using `redactDatabaseSecrets()`.

---

## 10. Security Requirements

- **Trust Boundaries**: Treat all incoming data (URLs, paths, headers, query parameters, request bodies, and external config) as untrusted input.
- **Streaming Body Size Limits**: Enforce maximum payload sizes (`413 Payload Too Large`) directly on the incoming byte stream without buffering payloads in memory.
- **Prototype Pollution Defense**: Validate and sanitize parsed JSON object keys; reject `__proto__`, `constructor`, and `prototype` keys; parse target dictionaries with null prototypes.
- **Timing-Safe Cryptography**: CSRF double-submit cookie checks, token validations, and secret comparisons must utilize `crypto.timingSafeEqual` with matched byte lengths.
- **CIDR Proxy Trust**: IP resolution from `X-Forwarded-For` must validate upstream proxies against explicit CIDR subnets (`isIpInCidr`) and bounded hop counts.
- **Security Headers Preset**: Enforce standard defense-in-depth headers (`HSTS`, `CSP`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`).
- **Application vs Infrastructure DDoS**: Application-layer rate limiters and body bounds protect local worker resources; they do not replace network edge/WAF DDoS defenses (`ADR-019`).

---

## 11. Performance Requirements

- **Zero-Allocation Hot Paths**: Minimize temporary objects, closures, and intermediate tuples during request routing and header formatting.
- **Fast-Path Optimizations**:
  - URL Percent-Decoding: Skip `decodeURIComponent` if the target string contains no `%` character.
  - Precompiled Route Tries: Match routes using precompiled radix tries with static routes prioritized over dynamic `:param` and `*catchAll` segments.
  - Cached Singletons: Retrieve resolved singleton providers directly from indexed caches without re-evaluating dependencies.
- **Non-Blocking I/O**: Prohibit synchronous filesystem operations (`fs.readFileSync`) or CPU-blocking computation on request hot paths.
- **Benchmark Evidence**: Measure performance claims using the framework benchmark suite (`benchmarks/runner.mjs`). Never invent or assert numeric performance gates without reproducible test evidence (`ADR-018`).

---

## 12. Testing & Quality Assurance Expectations

Every change must be validated against the comprehensive monorepo test suite.

### 12.1 Standard Validation Suite

Always execute validation commands through `pnpm` (or `pnpm.cmd` on Windows):

```sh
pnpm format:check        # Verifies Prettier formatting across the repository
pnpm lint                # Verifies ESLint with zero warnings allowed (--max-warnings 0)
pnpm typecheck           # Runs strict tsc -b across all project references
pnpm build               # Compiles TypeScript build targets
pnpm test:unit           # Runs fast Vitest unit tests
pnpm test                # Runs build, Vitest coverage, and consumer contract tests
pnpm test:contracts      # Verifies workspace ESM consumer export contracts
pnpm validate:packages   # Packs all packages and validates them in an isolated consumer
pnpm validate:workspace  # Verifies clean recursive workspace structure
pnpm validate            # Master gate: runs all formatting, lint, typecheck, build, test, and package checks
git diff --check         # Verifies no whitespace errors or leftover merge conflicts
```

### 12.2 Multi-Tier Testing Strategy

- **Unit Tests**: Test functions, regexes, trie algorithms, tokens, and sanitizers in pure isolation.
- **Integration Tests**: Test real HTTP socket binding, request dispatch, lifecycle rollback, and database connection pools.
- **E2E Starter Tests**: Validate project scaffolding, template compilation (`tsc --noEmit`), and executable starter behavior (`tests/cli-e2e-matrix.test.ts`).
- **Packaging & Export Tests**: Verify that packed `.tgz` archives expose valid TypeScript types and importable ESM entry points in an isolated consumer project (`scripts/validate-packages.mjs`).

---

## 13. Canonical Documentation & Synchronization Requirements

When changes alter project reality (new capabilities, architectural decisions, completed phases, or modified boundaries), update the canonical documentation in the **same pull request/commit**:

| Area Changed                                         | Canonical Target Document                                                        |
| :--------------------------------------------------- | :------------------------------------------------------------------------------- |
| High-level architecture, boundaries, or topology     | `docs/architecture/ARCHITECTURE.md`                                              |
| Architectural decisions, status changes, or gates    | `docs/architecture/DECISIONS.md` and new/updated ADR in `docs/architecture/adr/` |
| Verified implementation state, test evidence, limits | `PROJECT_STATUS.md`                                                              |
| Phase sequencing, roadmap progression, phase status  | `ROADMAP.md`                                                                     |
| Detailed phase delivery, security audit, remediation | `docs/development/phase-XX-*.md`                                                 |
| Requirements ledger or approval statuses             | `ROVIXJS_MASTER_SPEC.md`                                                         |

> [!NOTE]
> Never leave canonical documentation out of sync with code. A phase cannot be declared complete until its corresponding ADR, status documents, and delivery reports are updated and verified.

---

## 14. Architecture Decision Record (ADR) Management

1. **Immutable History**: Historical ADRs must never be rewritten or deleted. They represent the permanent historical record of decisions.
2. **Superseding Decisions**: To alter a previous decision, create a new ADR (e.g., `adr-033-....md`) that explicitly references and supersedes the prior ADR, and update `docs/architecture/DECISIONS.md`.
3. **Status Definitions**:
   - `Accepted`: Confirmed by project owner or founding specification.
   - `Proposed`: Recommended design awaiting formal project owner approval.
   - `Pending`: Blocked awaiting empirical evidence or owner decision.
   - `Superseded`: Overridden by a subsequent ADR.
   - `Rejected`: Evaluated and intentionally declined.
4. **Active Owner Gates**:
   - `ROUTE-010`: Final file-based routing and public manual routing syntax (_Pending_).
   - `OPEN-004`: Production route-manifest syntax and schema (_Pending_).
   - _These gates require explicit owner authorization. No agent may finalize or infer these designs independently._

---

## 15. AI Agent Collaboration, Startup & Handoff Protocols

To enable seamless multi-agent development between OpenAI Codex, Google Gemini, Antigravity, and future agents, adhere strictly to these collaboration rules:

### 15.1 Required Agent Startup Sequence

Before making any changes or drafting code:

1. **Audit Branch & Worktree**: Run `git status` and `git log -n 5`. Confirm active branch and ensure the working tree is clean. Preserve any existing user changes.
2. **Inspect Status Documents**: Read `AGENTS.md`, `PROJECT_STATUS.md`, `docs/architecture/DECISIONS.md`, and `ROADMAP.md`. Note the latest verified delivery and any active owner gates.
3. **Examine Relevant ADRs & Requirements**: Locate the exact requirement IDs in `ROVIXJS_MASTER_SPEC.md` and relevant ADR files before touching source code.
4. **State Assumptions Explicitly**: Document all operational assumptions. Never assume repository state based on prior conversational memory.

### 15.2 Mandatory Agent Handoff Checklist

When completing a turn, task, or phase, every AI agent must deliver a structured handoff report containing:

1. **Git State**: Current branch, latest commit hash, working tree status (`clean` or modified files).
2. **Phase Status & Evidence**: Verified phases and test pass counts across all executed suites.
3. **Files Created / Modified**: Complete list of updated paths with brief descriptions of changes.
4. **Decisions Preserved / Addressed**: Status of ADRs touched and confirmation that active owner gates (`ROUTE-010`, `OPEN-004`, etc.) were respected.
5. **Validation Gates Executed**: Exact commands executed (`pnpm validate`, `pnpm test`, etc.) with their exit codes and results.
6. **Known Limitations & Open Questions**: Unresolved technical questions or deferred items.
7. **Actionable Next Task**: The single, logically next phase or task based on canonical documentation.

---

## 16. Git Workflow & Safety Rules

- **Branch Roles**:
  - `main`: Production-ready, stable baseline. **Never commit directly to `main`.**
  - `dev`: Active development branch. All ongoing development, phase implementations, and fixes occur on `dev`.
- **Baseline Alignment**: Ensure `dev` is based on the latest `main` before starting new feature development.
- **Preserve Uncommitted Changes**: Never execute `git reset --hard`, `git checkout .`, `git clean -fd`, or discard uncommitted working changes without explicit user approval.
- **No Unapproved Merges or Pushes**: Never merge `dev` into `main`, and never push to remote repositories unless explicitly directed by the user.
- **Commit Conventions**: Follow Conventional Commits:
  - `feat(<scope>): ...` — New features or architectural implementations
  - `fix(<scope>): ...` — Bug fixes and remediation
  - `docs(<scope>): ...` — Documentation, ADRs, and status updates
  - `perf(<scope>): ...` — Performance optimizations and benchmark improvements
  - `test(<scope>): ...` — Test additions or test infrastructure updates
  - `refactor(<scope>): ...` — Code refactoring without behavior changes
    _(Valid scopes: `core`, `http`, `router`, `node`, `database`, `security`, `validation`, `cli`, `tooling`, `website`, `architecture`)_
- **Pre-Commit Verification**: Run `git diff --check` before committing to prevent trailing whitespace, carriage return artifacts, or unresolved conflict markers.
