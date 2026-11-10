# RovixJS Implementation Roadmap

Status: Phase 01 proposal; Phase 03 core lifecycle provisionally implemented
Related requirements: ROADMAP-001 through ROADMAP-013

## Roadmap rules

- All thirteen owner-specified phases remain.
- A phase may begin discovery/prototyping early, but cannot claim its exit outcome until dependencies and gates pass.
- Security, testing, documentation, and benchmarks are continuous workstreams, not tasks postponed entirely to their named hardening phases.
- Public APIs remain experimental until their acceptance gates pass.
- A phase exit reports implemented requirement IDs; CONFIRMED never means already implemented.
- Phase 02 requires explicit project-owner approval after Phase 01 review.

## Dependency view

Phase 01 establishes decisions. Phase 02 supplies the build/quality substrate. Phase 03 supplies lifecycle/config/error/provider primitives. Phase 04 adds the transport port and selected adapter. Phase 05 builds the request routing pipeline. Phase 06 finalizes DI/feature ergonomics against real usage. Phase 07 hardens trust boundaries. Phase 08 proves optional adapter architecture. Phase 09 generates those stable vertical slices. Phase 10 validates scale/performance comprehensively. Phases 11 and 12 deliver education/site/tooling on stable schemas. Phase 13 releases only after all gates.

The specified numbering places final DI/feature work after routing. To avoid implementing HTTP against no provider model, Phase 03 includes a minimal internal provider graph. Phase 06 then finalizes public DI/feature APIs using evidence from Phases 04–05. This preserves every phase while respecting dependencies.

## Phase 01: Master Specification and Architecture

### Scope

- Inspect and document workspace state.
- Establish the master requirement ledger and statuses.
- Define logical monorepo/packages, dependency direction, lifecycle, HTTP port, routing, middleware, errors, config, build, security, performance, CLI, testing, extension, deployment, and ecosystem roadmap.
- Record ADRs and open decisions.

### Exit gate

- All required Phase 01 documents exist and cross-reference the master.
- Every inventory requirement has a unique ID/status.
- Approved constraints and proposals are visibly distinct.
- No HTTP engine, router, framework core, dependency install, or publication has started.
- Owner reviews the proposed ADRs and explicitly authorizes or rejects Phase 02.

### Current state

Documentation prepared. Owner approval remains required before Phase 02.

## Phase 02: Monorepo and Development Toolchain

### Dependencies

Phase 01 approval, plus owner decisions on license, package scope, Node baseline, and module-distribution target sufficient to configure builds.

### Scope

- Initialize version control/workspace only with owner-approved metadata.
- Establish pnpm workspace, package skeletons justified for near-term phases, strict TypeScript configs/project references, ESLint, Prettier, Vitest, Changesets, CI skeleton, package/consumer fixtures, and contribution/security policies.
- Prove ESM and any approved CommonJS output through clean consumers.
- Add no framework runtime behavior.

### Exit gate

- Clean install, format, lint, typecheck, test, build, pack, and consumer smoke commands pass.
- CI runs on approved Node/OS matrix.
- Package contents/exports/source maps/declarations are verified.
- No placeholder claims of 1.0 or publication.

## Phase 03: Core Engine and Application Lifecycle

### Dependencies

Phase 02 toolchain and accepted lifecycle/config/error foundation ADRs.

### Scope

- Implement isolated application instance and lifecycle state machine.
- Configuration source/schema/redaction foundation.
- Base diagnostics/errors.
- Minimal internal provider graph and lifecycle hooks needed by later phases.
- Startup rollback, reverse disposal, signal-neutral shutdown API.

### Exit gate

- Unit/property/integration tests cover state transitions, concurrency, failure rollback, configuration, graph errors, disposal/timeouts, and multi-app isolation.
- No HTTP listener/router.
- Public API remains experimental with examples.

### Current state

The Phase 03 core lifecycle foundation is provisionally implemented and its local exit validation passes. Lifecycle, rollback, resource, configuration, error, logging-boundary, provider-graph, concurrency, isolation, and package-consumer tests are present. This implementation does not approve any `PROPOSED` or `PENDING` public DI/feature decision.

## Phase 04: HTTP Integration and Request Lifecycle

### Dependencies

Phase 03; accepted adapter contract; benchmark-based default engine decision.

### Scope

- Prototype/benchmark candidate engines.
- Implement HTTP contract and selected official adapter.
- Minimal request context, reply normalization, streams, abort, body limits, centralized transport error boundary, listen/drain/close.
- Adapter conformance suite and raw capability escape hatch.

### Exit gate

- Selected engine decision and evidence recorded.
- Adapter contract passes real sockets/injection as applicable.
- Streaming, abort, malformed input, backpressure, errors, and graceful drain work.
- Framework overhead baseline recorded.

### Current state

The requested Phase 04 foundation is provisionally implemented: transport-neutral contracts/configuration/errors live in `packages/http`, and a dependency-free `node:http` adapter plus Core lifecycle composition live in `packages/node`. Real-socket tests cover startup, requests, port conflicts, concurrent lifecycle operations, graceful drain, failure propagation, rollback, and cleanup.

The broader Phase 01 exit gate is not silently promoted: default-engine selection and comparative benchmarks remain `PENDING`, and reusable conformance coverage for the deferred response/body/capability surface remains future work. The built-in Node adapter is implementation evidence, not the `HTTP-003` decision.

## Phase 05: Routing and Middleware

### Dependencies

Phase 04 request/reply contract; owner approval of route syntax prototype.

### Scope

- Implement manual route model first.
- Normalize paths, precedence, conflicts, and matcher.
- Compile middleware with deterministic scope/order.
- Add route metadata/schema/policy extension model.
- Add file discovery in development and deterministic production manifest compiler.

### Exit gate

- Static/dynamic/catch-all, nested, file, and manual routes pass contract/property/fuzz tests.
- Discovery order cannot affect manifest/match behavior.
- Production does not scan routes.
- Large-table routing/startup/memory baselines exist.

### Current state

The requested manual routing and middleware engine is provisionally implemented. Static, dynamic, and catch-all routes use deterministic method-specific tries; conflicts fail construction; URL/path/query/parameter handling is explicit; application/group/route middleware compiles with guarded continuation; and the existing Node/Core lifecycle serves real routed requests without a router-specific adapter dependency.

The full roadmap exit gate is not claimed. File discovery and deterministic production manifests await owner approval of `ROUTE-010`/`OPEN-004`. Large-table performance baselines are also not claimed because this phase brief explicitly defers benchmark infrastructure and numeric budgets remain pending.

## Phase 06: Dependency Injection and Feature System

### Dependencies

Usage evidence from Phases 03–05 and approved metadata authoring syntax.

### Scope

- Finalize public tokens/provider forms/scopes/visibility/overrides.
- Automatic recursive resolution with compiled graph.
- Feature definitions, discovery, manifest entries, export boundaries, configuration and routes.
- Request scope integration and structured graph diagnostics.

### Exit gate

- Realistic small/enterprise prototypes show low boilerplate.
- Cycle, missing token, duplicate, scope leak, visibility, override, and disposal tests pass.
- JS and TS authoring are documented.
- DI/feature hot-path/startup budgets are measured.

## Phase 07: Security, Validation and Error Handling

### Dependencies

Stable request pipeline, router metadata, feature/DI, and config.

### Scope

- Built-in validation contract/implementation and external adapter proof.
- Secure header, CORS, applicable CSRF, rate limit, cookies/session foundations as prioritized.
- Authn/authz boundaries and at least one reference path if approved.
- Error problem response/exposure, proxy trust, request limits, secret/log redaction.
- Threat model, security guide, fuzz/negative suites.

### Exit gate

- Safe default profile passes security matrix.
- Unsafe combinations require explicit opt-out/diagnostics.
- No stack/secret leakage.
- Independent review findings are triaged.
- Infrastructure DDoS boundary is documented.

## Phase 08: Database and Other Integrations

### Dependencies

Lifecycle, config, DI/features, validation/security, and adapter test framework.

### Scope

- Database contract plus complete Prisma and Drizzle integrations.
- Prioritized cache/session/upload/WebSocket/jobs/queue/scheduler/mail/OpenAPI/health/observability/i18n/workers packages and adapters.
- Implement vertical slices rather than empty package shells.

### Exit gate

- Prisma/Drizzle connect, migrate, health-check, transact where supported, test, and shut down against real supported databases.
- Every shipped optional integration has docs, typed config, lifecycle behavior, conformance/integration tests, and no accidental core dependency.
- Unimplemented inventory stays documented, not scaffolded as fake.

## Phase 09: CLI and Project Generator

### Dependencies

Stable package APIs and at least one complete minimal/database/security vertical slice.

### Scope

- Implement validated project plan, interactive/non-interactive creation, transactional staging, package install, environment files, feature selection, full Prisma/Drizzle generation, and verification.
- Provide versioned JSON protocol for future extension.
- Add doctor and generators only when their behavior is complete.

### Exit gate

- Supported TypeScript/JavaScript and database/feature/package-manager matrices generate, install, build, test, start, migrate, request, and stop.
- Failures are recoverable and no user file is silently overwritten.
- Templates contain no fake implementation or secrets.

## Phase 10: Testing, Benchmarking and Optimization

### Dependencies

Representative core, adapters, and generated applications.

### Scope

- Complete support/peer/OS/module matrices and contract coverage.
- Establish stable benchmark host/protocol, realistic load/soak/overload/memory profiles, numeric budgets, and regression policy.
- Profile and optimize proven bottlenecks.
- Fault injection and leak/open-handle hardening.

### Exit gate

- Published reproducible baselines and budgets.
- No unexplained material regressions or leaks.
- Release-critical contracts/security paths have appropriate coverage.
- Optimizations retain correctness and debugging quality.

## Phase 11: Documentation and Official Website

### Dependencies

Stable APIs, CLI outputs, examples, and release/versioning model.

### Scope

- Beginner quick start, concepts, guides, API reference, recipes, security, performance, testing, deployment, migration, troubleshooting.
- Premium accessible docs/site experience with clear navigation, search, versions, examples/tutorials.
- Use RovixJS for the website backend once it can meet requirements.

### Exit gate

- Examples compile/run in CI.
- New-user usability review completed.
- Accessibility and site performance budgets pass.
- Versioned docs align with packages; website backend is operated/documented if delivered.

## Phase 12: VS Code Extension

### Dependencies

Stable CLI JSON protocol, manifest schemas, diagnostics, docs metadata, and route/feature conventions.

### Scope

- Safe generation through CLI, snippets, route tree/navigation, related-file navigation, autocomplete, diagnostics, and commands.
- Language server only if static analysis value justifies maintenance.

### Exit gate

- Supported VS Code versions and workspace trust model documented.
- Extension never executes project code silently.
- CLI/version incompatibility is diagnosed.
- Performance remains acceptable in large workspaces.

## Phase 13: Release Preparation and npm Publishing

### Dependencies

All release-target requirements implemented and verified; owner approval; npm scope/license/security/governance decisions.

### Scope

- Freeze public exports and compatibility matrix.
- Complete security/performance/package/docs audits.
- Exercise Changesets prerelease/release, provenance/trusted publishing, rollback, deprecation, vulnerability response, and support channels.
- Publish release candidate before stable.

### Exit gate

- Packed artifacts pass clean consumer/generated-app matrices.
- Security review and performance budgets pass.
- Documentation/version/changelogs/migrations are complete.
- Release credentials/provenance/ownership are verified.
- Project owner explicitly authorizes npm publication.

## Cross-phase workstreams

### Security

Threat-model each new boundary, add negative tests with features, review dependencies continuously, and never defer all security to Phase 07.

### Testing

Tests ship with every behavior. Phase 10 expands/hardens the system; it does not begin testing.

### Documentation

ADRs and developer docs evolve with every phase. Phase 11 builds the complete public experience.

### Performance

Create baselines as soon as a hot path exists. Optimize comprehensively in Phase 10 using accumulated profiles.

### Compatibility and release

Package consumers, support matrix, and changesets begin in Phase 02. Publication remains Phase 13 only.

## Immediate owner review

Before Phase 02, decide or direct investigation for:

1. ADRs to accept, revise, or reject.
2. License, repository governance, and intended npm scope/name reservation.
3. Node support policy and ESM/CommonJS compatibility goal.
4. Whether HTTP engine selection remains a benchmark gate as proposed.
5. Whether the proposed monorepo/toolchain direction may be implemented.

Until that approval, work stops at Phase 01 documentation.
