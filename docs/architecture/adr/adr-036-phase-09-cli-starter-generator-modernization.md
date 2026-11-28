# ADR-036: Phase 09 CLI and Project Generator Modernization & Full Stack Integration

Status: Accepted  
Requirements: CLI-001, CLI-002, CLI-003, CLI-004, CLI-005, CLI-006, CLI-007, CLI-008, CODEGEN-001, CODEGEN-002, CODEGEN-003, CODEGEN-004

## Context

Following the completion of the Core Developer Application API (Phase 06, ADR-033), Streaming Request Body Parsing (Phase 07, ADR-034), and Observability, Distributed Tracing & Metrics (Phase 08, ADR-035), the RovixJS project generator (`create-rovixjs`) and developer tooling CLI (`@rovixjs/cli`) required modernization to generate applications that leverage the full RovixJS architecture.

Prior starter boilerplates relied on low-level `createRouter` and manual `createNodeHttpApplication` with manual stringified JSON payloads, lacked streaming body parsing configuration, and omitted distributed tracing, structured logging, and observability middleware. In addition, the developer CLI code generator lacked route generation (`rovix generate route <name>`), which was specified in `ROADMAP.md` (line 307) and `ADR-032`.

To deliver production-ready starter applications and complete developer CLI capabilities:

1. **Starter Application Modernization**: `create-rovixjs` templates (Minimal, Prisma, Drizzle, and Mongoose) must provide modern configuration using `createNodeHttpApplication` with `bodyParser: true`, `observability: observability()`, structured logger dependencies, and clean route handlers with JSON body echoing.
2. **Observability and Logging by Default**: Generated projects must include `@rovixjs/observability` and `@rovixjs/logger-pino` dependencies and automatically provide W3C trace context headers and metric collection.
3. **Developer CLI Route Generator**: `@rovixjs/cli` must implement `generateRoute` supporting both functional (`register<Name>Routes`) and class (`class <Name>Route`) styles with live `tsc --noEmit` verification.
4. **Diagnostic Inspections**: `rovix doctor` must inspect and verify `@rovixjs/observability`, `@rovixjs/logger-pino`, security, and validation dependencies.

## Decisions

1. **Integrated Starter Architecture**:
   Modernize all four starter templates in `create-rovixjs`:
   - `minimal`: Configures `createNodeHttpApplication` with `bodyParser: true`, `observability: observability()`, liveness probe (`/health/live`), readiness probe (`/health/ready`), and API greeting routes (`GET /api/greeting` and `POST /api/greeting` with body parsing).
   - `prisma`: Configures `createNodeHttpApplication` with `bodyParser: true`, `observability: observability()`, native Prisma client DI tokens, and CRUD user routes.
   - `drizzle`: Configures `createNodeHttpApplication` with `bodyParser: true`, `observability: observability()`, native Drizzle client DI tokens, and driver pool management across PostgreSQL, MySQL, and SQLite dialects.
   - `mongoose`: Configures `createNodeHttpApplication` with `bodyParser: true`, `observability: observability()`, native Mongoose model DI tokens, isolated connections, and user CRUD routes.

2. **Complete CLI Code Generators**:
   Implement `generateRoute` in `packages/cli/src/generators/route.ts` and register it with `GeneratorType` and `generatorMap` under `route` and `rt` aliases. Supports functional and class routes with parameter decoding, body access, and HTTP status codes.

3. **Expanded Doctor Diagnostics**:
   Enhance `checkDependencies` in `packages/cli/src/doctor/dependency-checker.ts` to inspect `@rovixjs/observability`, `@rovixjs/logger-pino`, `@rovixjs/security`, and `@rovixjs/validation`, providing actionable remediation guidance.

4. **Zero Unnecessary Runtime Dependencies**:
   Preserve zero external runtime dependencies in `create-rovixjs` and `@rovixjs/cli`, maintaining pure ESM Node.js standards throughout.

## Consequences

- Generated projects immediately benefit from streaming body parsing, W3C distributed tracing, Prometheus metrics, and structured logging.
- Developers can scaffold route definitions using `rovix generate route <name>`.
- `rovix doctor` provides comprehensive diagnostics across core, database, observability, security, and validation packages.
- All starter templates compile cleanly under strict TypeScript (`tsc --noEmit`) and boot successfully in live HTTP socket tests.
