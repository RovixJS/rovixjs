# RovixJS Documentation Learning Standard

Status: Canonical Documentation Standard

Applies to: `docs/guides/**`, `docs/README.md`, root `README.md`, active technical guides in `docs/architecture/`, and all workspace `packages/*/README.md` documentation.

---

## 1. Purpose and Guiding Principle

RovixJS documentation is an integrated **developer education and engineering reference system**. It serves two audiences on equal footing:

1. **Newcomers to RovixJS**, who need clear mental models, step-by-step progression, independent examples, and hands-on practice to gain confidence quickly.
2. **Experienced Node.js and TypeScript engineers**, who need exact function signatures, class contracts, lifecycle semantics, security guarantees, and production verification steps.

Core operating rule:

> **Do not make developers merely read documentation. Help them learn by writing, practicing, building, and verifying real code.**

Historical Architecture Decision Records (`docs/architecture/adr/*`), decision logs (`docs/architecture/DECISIONS.md`), specification ledgers (`ROVIXJS_MASTER_SPEC.md`), Phase 01 baseline design notes, and phase completion reports (`docs/development/phase-*.md`) remain immutable historical records under [AGENTS.md](../../AGENTS.md). New and active learning guides follow the standard in this document.

---

## 2. The RovixJS Learning Model

Every conceptual guide follows a six-stage progression:

$$\text{Learn} \longrightarrow \text{Understand} \longrightarrow \text{Explore API} \longrightarrow \text{Practice} \longrightarrow \text{Build} \longrightarrow \text{Verify}$$

| Stage           | Developer Question                            | Documentation Mechanism                                          |
| :-------------- | :-------------------------------------------- | :--------------------------------------------------------------- |
| **Learn**       | _What is this feature and why does it exist?_ | Concise introduction anchored in the problem it solves           |
| **Understand**  | _How does it work inside RovixJS?_            | Mental model, architecture/lifecycle diagram, minimal quickstart |
| **Explore API** | _What are the exact functions and classes?_   | Independent function, class, and method references with examples |
| **Practice**    | _Can I apply each concept myself?_            | Progressive hands-on exercises with delayed solutions            |
| **Build**       | _How do the pieces fit into a real module?_   | Guided mini-project tutorial with file-by-file source code       |
| **Verify**      | _How do I prove my code works correctly?_     | Exact commands, TypeScript checks, requests, and expected output |

---

## 3. Source-of-Truth and Technical Accuracy Rules

No guide, example, or exercise may invent APIs, options, decorators, or runtime behavior. Before documenting any symbol or workflow:

1. **Inspect public exports**: Read the package entry point (`packages/<pkg>/src/index.ts`) and package `"exports"` map (`packages/<pkg>/package.json`).
2. **Verify exact TypeScript contracts**: Inspect parameter types, optionality (`exactOptionalPropertyTypes`), readonly modifiers, union variants, defaults, and return types.
3. **Check implementation and error paths**: Confirm thrown error classes, validation checks, lifecycle state preconditions, and security boundaries in source files and tests (`tests/*.test.ts`).
4. **Match generated templates**: Verify CLI and starter patterns against `packages/cli` and `packages/create-rovixjs` without inventing unimplemented flags or file generators.
5. **Respect prohibited patterns (`AGENTS.md` §2.3)**:
   - Never document NestJS-style decorators (`@Injectable`, `@Controller`, `@Module`), `reflect-metadata`, mutable global singletons, or synthetic ORM query wrappers (`ADR-017`).
   - Show pure ESM relative imports with `.js` extensions (for example, `import { createUsersFeature } from "./users.feature.js";`).
   - Write strict TypeScript with zero `any` escapes (`unknown` + narrowing or typed generics only).
6. **Workspace package imports**: Currently published package names are private monorepo packages under `@rovixjs-internal/*` (with `create-rovixjs` unscoped). Examples targeting the repository workspace use `@rovixjs-internal/*`, paired with a brief note explaining when public `@rovixjs/*` scope applies.
7. **Honesty about limits and prerequisites**: Clearly mark optional peer dependencies (`zod`, `@prisma/client`, `drizzle-orm`, `mongoose`), external database servers, or unimplemented owner-gated specs (`ROUTE-010`, `OPEN-004`).

---

## 4. Standard Conceptual Topic Structure

Conceptual guides in `docs/guides/` adapt the twelve-section template below. Omit or merge sections only when the actual topic has no matching surface (for instance, a topic with no exported classes omits **Class Reference** rather than inventing wrapper classes).

```markdown
1. Introduction
2. Core Concepts
3. Quick Start
4. Function Reference
5. Class Reference
6. Method-by-Method Explanation
7. Practical Examples
8. Hands-on Practice
9. Mini Project Tutorial
10. Expected Results
11. Common Mistakes and Troubleshooting
12. Related Documentation
```

### Section Requirements

- **1. Introduction**: Define the capability, the problem it solves, when to reach for it, and where it sits in the RovixJS pipeline (`node -> http -> router -> middleware -> handler/controller -> feature/DI -> database`).
- **2. Core Concepts**: Explain mental models, state transitions, ownership boundaries, or request/response flow before showing advanced code. Include ASCII diagrams or directory trees where helpful.
- **3. Quick Start**: Smallest runnable or complete file demonstrating the happy path with exact file path, imports, execution command, and observed output.
- **4. Function Reference**: Independent entries for each relevant public function.
- **5. Class Reference**: Independent entries for each relevant public class.
- **6. Method-by-Method Explanation**: Focused breakdown of distinct public methods on stateful classes without duplicating prose from earlier sections.
- **7. Practical Examples**: Real-world patterns using exact file paths (`src/...`), complete imports, explanations, and verification commands.
- **8. Hands-on Practice**: 2–3 independent exercises ordered **Beginner -> Intermediate -> Advanced** (as applicable), with objectives, requirements, suggested paths, hints, verification steps, and trailing/collapsible solutions.
- **9. Mini Project Tutorial**: One cohesive, bounded, realistic workflow uniting the page's concepts (all 12 standard mini-project elements defined in §7 below).
- **10. Expected Results**: Real terminal commands, HTTP payloads, logs, or test assertions verified against the implementation (or clearly labeled where external peer dependencies are required).
- **11. Common Mistakes and Troubleshooting**: Concrete **Symptom -> Cause -> Fix** entries grounded in actual framework error classes and runtime invariants.
- **12. Related Documentation**: Relative Markdown links connecting prerequisite topics, peer subsystems, package API references, and next learning steps.

---

## 5. Independent Function, Class, and Method Conventions

Developers frequently inspect a single function or class without reading an entire tutorial from top to bottom. Every documented API entry must stand on its own.

### 5.1 Function Reference Format

Document every relevant exported function with:

1. **Purpose**: One-sentence summary and when to use it.
2. **Signature**: Exact exported TypeScript signature, including generic parameters and overloads.
3. **Parameters and Defaults**: Table or concise list showing parameter name, type, required/optional status, and actual default value in source code.
4. **Return Value**: Exact return type and semantics (including async promises or frozen snapshots).
5. **Error Behavior**: Exact exception types (`RovixError`, `HttpError`, `ContainerError`, `TypeError`, etc.) and trigger conditions.
6. **Standalone Example**: Complete snippet with file path, all imports, zero undefined variables, and expected runtime result.

````markdown
### `functionName`

Brief explanation of purpose and when to use it.

```ts
export function functionName<T>(options: FunctionOptions<T>): ReturnValue<T>;
```

- **Parameters**:
  - `options.name` (`string`, required): Description.
  - `options.timeoutMs` (`number | undefined`, default: `10_000`): Description.
- **Returns**: `ReturnValue<T>` — description.
- **Throws**: `SpecificError` when condition occurs.

**File:** `src/example.ts`

```ts
import { functionName } from "@rovixjs-internal/package";

const result = functionName({ name: "orders" });
```
````

### 5.2 Class Reference Format

Document every relevant exported class with:

1. **Purpose**: Role in the framework and how it interacts with surrounding components.
2. **Constructor**: Signature, parameters, types, and initialization invariants.
3. **Important Properties**: Read-only vs mutable fields and getters.
4. **Lifecycle and Error Behavior**: State transitions (`created -> ready`, disposal behavior, invariants checked at startup vs request time).
5. **Complete Standalone Class Example**: Self-contained file (`src/...`) showing constructor dependencies (including `static readonly inject` when used with DI) and direct instantiation/usage.

### 5.3 Method-by-Method Explanation Format

When a class exposes multiple key methods (such as `HttpRouter`, `DefaultHandlerContext`, `MemoryRateLimitStore`, `MetricsRegistry`, or `ConfigurationSnapshot`), give each method its own subsection specifying:

- Arguments accepted and types
- Return value
- State mutation vs pure read behavior
- When to call it
- Short executable snippet

---

## 6. Hands-on Practice Convention

Every major conceptual guide includes independent practice tasks:

- **Beginner**: Tests one core function, configuration option, or route pattern in isolation.
- **Intermediate**: Combines two or more topic APIs (for example, DI scopes plus lifecycle cleanup, or validation middleware plus custom `HttpError`).
- **Advanced** _(when warranted)_: Exercises failure handling, concurrency/abort signals, strict security boundaries, or custom test harnesses.

Each exercise specifies:

1. **Objective**
2. **Requirements**
3. **Suggested File Path**
4. **Expected Behavior**
5. **Hints** (optional)
6. **Verification Command or Check**

Rules for solutions:

- Never reveal the complete solution before the exercise prompt.
- Place complete working solutions after the exercises (for example inside `<details><summary>Solution: ...</summary>...</details>` blocks) so learners attempt the task first and can verify every detail afterward.

---

## 7. Mini Project Tutorial Convention

Each major conceptual topic integrates a small, realistic mini-project scoped to that topic (typically 2–5 files). Every mini-project documents:

1. **Project Objective** — What working capability the developer will build.
2. **Requirements** — Node.js version, TypeScript, and workspace or starter setup.
3. **Initial Project Setup** — Starting folder or command (`create-rovixjs` / workspace package imports).
4. **Required Commands** — Exact commands to build, typecheck, run, and test.
5. **Directory Structure** — Visual file tree of all project files.
6. **File-by-File Implementation** — Clear explanation of each file's responsibility.
7. **Complete Source Code** — Full, runnable strict-TypeScript files with explicit `.js` ESM imports.
8. **Design Decisions** — Why DI boundaries, middleware order, error types, or adapters are structured this way.
9. **Execution Instructions** — How to start the server, invoke the workflow, or trigger lifecycle hooks.
10. **Expected Results** — Exact observed HTTP responses, headers, status codes, JSON payloads, or console output.
11. **Verification Steps** — Reproducible tests (Node `fetch`, Vitest, or `app.handle(...)` assertions) confirming behavior.
12. **Common Mistakes** — Specific failure modes learners encounter in that workflow and how to solve them.

---

## 8. Adapting the Standard Across Topics

Apply the template according to the subject matter rather than forcing empty sections:

| Topic Category            | Primary Focus                                                                                      | Section Adaptations                                                                     |
| :------------------------ | :------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------- |
| **Core & Lifecycle**      | State machine, `createApplication`, `ConfigurationSnapshot`, `ResourceManager`, rollback           | Emphasize state diagrams, initialization vs request phases, signal handling             |
| **HTTP, Routing & MW**    | `HttpResponse`, `HttpError`, RFC 7807, radix tries, `RouteContext`, `composeMiddleware`            | Emphasize method signatures on context/router, middleware unwind order, 405 negotiation |
| **DI & Features**         | `createToken`, `defineProvider`, scopes, `static readonly inject`, `defineFeature`, overrides      | Show both functional context and constructor DI parity; document startup validation     |
| **Validation & Security** | Standard Schema v1, WeakMap validated storage, headers, CORS, CSRF, CIDR proxy trust, rate limits  | Highlight trust boundaries, `timingSafeEqual`, streaming limits, edge vs worker limits  |
| **Configuration**         | `ConfigurationDefinition`, defaults/input merge, freeze, prototype checks, `secretPaths` redaction | Focus on startup failure modes (`ConfigurationValidationError`) and snapshot safety     |
| **Database Adapters**     | `ADR-017` native clients, branded tokens, health checks, Drizzle/Prisma/Mongoose lifecycle         | Separate runnable core/mock workflows from peer-dependent ORM setup prerequisites       |
| **Logging & Tracing**     | Pino child loggers, W3C traceparent, spans, metrics, ALS, redaction, Prometheus format             | Emphasize correlation across logs/traces/metrics and low-overhead hot paths             |
| **Testing & Deployment**  | `app.handle()`, ephemeral ports, `overrides`, `createMockDatabaseAdapter`, `tsc` ESM production    | Focus on test patterns, graceful signal shutdown, readiness probes, scaling caveats     |
| **CLI Reference**         | Commands, arguments, flags, interactive vs JSON modes, generator styles, `doctor` diagnostics      | Use command tables & file generation workflows ([CLI Guide](../architecture/cli.md))    |
| **Package READMEs**       | Concise package scope, installation, Quick Start, exported API summary, focused example & links    | Link to full conceptual guides in `docs/guides/` instead of duplicating long tutorials  |

---

## 9. Code Verification and Quality Checklist

Before committing any documentation update:

- [ ] Every documented export matches `packages/<pkg>/src/index.ts`.
- [ ] Every TypeScript snippet avoids `any`, uses explicit `.js` relative imports, and satisfies `tsconfig.base.json` strict rules (`exactOptionalPropertyTypes`, `noUncheckedIndexedAccess`).
- [ ] All code snippets that rely only on Node.js built-ins and `@rovixjs-internal/*` (plus installed workspace peers such as `pino`) compile cleanly with TypeScript and pass runtime verification where executed.
- [ ] Examples requiring uninstalled peer packages (`zod`, `@prisma/client`, `drizzle-orm`, `mongoose`) or running databases explicitly state their prerequisites and are not claimed as runtime-executed unless executed with those dependencies present.
- [ ] No historical ADRs, master specs, phase reports, CLI source, starter templates, or website repository files are modified without authorization.
- [ ] All internal links resolve to valid files and existing heading anchors.
- [ ] Repository checks pass: `pnpm format:check`, `pnpm lint`, `pnpm typecheck`, `pnpm build`, `pnpm test`, and `git diff --check`.
