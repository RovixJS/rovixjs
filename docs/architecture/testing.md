# Testing Architecture

Status: Phase 01 proposal  
Related requirements: TEST-001 through TEST-010, PERF-005 through PERF-008, SEC-006 through SEC-009

## Objectives

Testing must protect public behavior across packages, adapters, runtimes, generated applications, security boundaries, and performance. Fast unit feedback is necessary but insufficient for a framework whose failures often appear only after packaging, process startup, real sockets, streams, or vendor integration.

## Test layers

| Layer | Scope | Typical environment |
| --- | --- | --- |
| Unit | Pure parsing, state transitions, graph validation, utilities | Vitest, no I/O |
| Package integration | Multiple internal components and lifecycle | Vitest, controlled I/O |
| Contract | Every implementation of an adapter/extension point | Shared conformance suites |
| Application integration | Real app composition and request injection/socket | Built packages |
| Vendor integration | ORM/cache/queue/mail/telemetry against supported service | Disposable real service |
| Generated project E2E | CLI output install/build/test/start/migrate | Clean temporary consumer |
| Compatibility | Node, OS, package manager, peer ranges, ESM/CJS if offered | CI matrix |
| Security | Negative, abuse, fuzz, leak, unsafe configuration | Dedicated suites |
| Performance | Micro/load/soak/memory/startup | Stable controlled runner |
| Documentation | Compile/run examples and tutorials | Docs CI |

## Test runner

Vitest is proposed for unit, integration, and shared contract suites because it supports TypeScript-friendly projects, isolation, mocking, coverage, and focused benchmarks. Tests of Node module/package behavior must execute actual Node child processes rather than rely solely on a transform runner.

The Node built-in test runner remains a useful zero-dependency consumer fixture and compatibility check, but using two full authoring systems by default would add maintenance without clear benefit.

## Unit tests

High-value pure units include:

- lifecycle transitions and concurrent start/stop;
- feature/provider graph validation and ordering;
- scope/visibility/cycle diagnostics;
- configuration merge/redaction;
- route normalization, precedence, and conflicts;
- manifest schema/hash/compatibility;
- middleware compilation and next-call guard;
- error classification/exposure;
- CLI project planning and conflict resolution.

Tests assert stable behavior and diagnostic codes, not private implementation shapes.

## Contract suites

Contract packages export test factories used by official and third-party adapters.

### HTTP adapter contract

Covers listen/address/close, method/path/query/headers/body, status/headers/cookies, JSON/text/buffer/stream, abort, backpressure, double-send, malformed input, client errors, centralized errors, raw escape hatch, request injection where supported, graceful drain, and capability flags.

Phase 04 provisionally implements the foundation subset with real local sockets: configuration, listen/address/close, concurrent lifecycle calls, method/URL/headers/streaming body, status/headers/text/bytes, request and startup errors, native request escape hatch, port conflicts, graceful active-response drain, and Core rollback/shutdown. Cookies, output streams, malformed/body-limit suites, injection, capability flags, and the reusable published conformance package remain future work.

Phase 05 adds table coverage for static/dynamic/catch-all precedence, multi-method matching, route conflicts, normalized and malformed targets, decoded null-prototype parameters, query separation, deterministic middleware ordering/unwind, async short-circuit/error behavior, repeated/late continuation, default/custom unmatched handling, and real Node/Core routed requests. File/manual parity, manifest determinism, property/fuzz tooling, and benchmark baselines await the unapproved discovery/manifest contract or their later workstream.

### Validation adapter contract

Covers sync/async compile/validation, coercion policy, nested errors, path reporting, request sections, response validation, schema metadata, and safe error exposure.

### Database adapter contract

Covers connection/readiness/close, failed startup rollback, reconnection policy where offered, transaction context behavior, health, test isolation, and secret redaction. It does not impose one query API.

### Infrastructure adapter contracts

Cache, session, rate-limit, queue/jobs, mail, telemetry, WebSocket, and upload adapters each receive semantic suites. Distributed behavior is tested with real backing services where claims depend on it.

Contract-suite version is part of compatibility. Passing an old suite does not certify a new major adapter contract.

## Application test utilities

The official testing package should provide:

- create an isolated test application from normal features;
- override providers/config explicitly;
- start without a network port using adapter injection when available;
- bind an ephemeral port when transport behavior matters;
- deterministic readiness and shutdown;
- fake clock only for components designed to use an injected clock;
- capture logs/mail/jobs safely;
- assert route/feature/provider manifests;
- detect leaked handles/listeners/resources on close.

It should not introduce a second application model used only in tests.

## Router tests

Use examples, table matrices, property tests, and fuzzing. Properties include static routes always beating equivalent dynamic/catch-all paths, normalized manifests independent of discovery order, parameter names not changing match sets, malformed decoding never crashing the process, and file/manual definitions producing equivalent normalized routes.

Fuzz seeds are persisted on failure so regressions are reproducible.

## Security tests

Negative tests are required for unsafe defaults and bypass attempts:

- malformed/oversized/compressed input;
- prototype keys and path traversal;
- proxy/forwarded header spoofing;
- auth invalid signature/algorithm/issuer/audience/time;
- authorization missing principal/policy error/default deny;
- CORS credential/wildcard combinations;
- CSRF origin/token/session cases;
- cookie attributes/fixation/rotation;
- rate-limit identity/store failure/distribution;
- upload filename/size/count/abort cleanup;
- stack/secret/token leakage in response/log/diagnostic;
- manifest/template/package tampering.

Security tests should include independent review before stable release.

## Generated project tests

The CLI test builds a project in an isolated temporary directory, optionally installs from packed local tarballs, runs scripts exactly as documented, starts the built app, sends a real request, and shuts it down.

Database paths start a disposable supported database, run migrations, execute a read/write request or test, and clean up. Placeholder-only checks are not sufficient.

The matrix uses pairwise combinations for broad coverage and full end-to-end paths for each database/ORM and recommended profile.

## Packaging and module tests

For each public package:

- pack the tarball and inspect included files/size;
- install into a clean ESM consumer;
- import every public entry point and compile its types;
- if CommonJS is offered, require every supported entry and compare behavior;
- verify deep private imports fail;
- verify peer errors/warnings are actionable;
- run with lowest/latest supported Node and peer versions;
- ensure source/declaration maps resolve as intended;
- scan for secrets, workspace paths, tests, and unintended files.

## Coverage

Coverage reports guide missing tests; a single high global number can hide critical parser/lifecycle gaps. Set higher branch expectations for security boundaries, route normalization, lifecycle rollback, and config redaction. Generated code and trivial type-only files should not distort goals.

Exact thresholds are PENDING until implementation structure exists. Lowering a gate requires review and explanation.

## Flakiness

Tests control ports, time, randomness, and external service readiness. Random seeds and diagnostic logs are captured. Retry is allowed only to characterize known environmental instability and must report the original failure.

A quarantine requires owner, issue, impact, and expiry. Quarantined correctness/security failures block release even if ordinary development CI continues.

## CI stages

Proposed stages:

1. fast formatting/lint/type/unit checks;
2. package integration and contract tests;
3. packed consumer/module tests;
4. generated-project matrix;
5. vendor-service integration;
6. security/fuzz scheduled and release suites;
7. performance on controlled/scheduled runner;
8. documentation examples/links;
9. release candidate package/provenance smoke.

Pull requests run affected work plus foundational dependency impact. Main/release schedules run full matrices.

## Performance tests

Microbenchmarks are versioned tests but are not correctness gates. HTTP load benchmarks use built artifacts and report latency distributions, throughput, errors, CPU, event-loop delay, memory, GC, and environment metadata.

Small performance gates wait for a stable runner and statistical method. Catastrophic regressions can be caught with broad thresholds earlier.

## Test data and privacy

Fixtures use synthetic data and non-secret credentials. Production data, access tokens, and real user payloads are prohibited. Failure artifacts are redacted and retention is limited.

## Exit criteria before 1.0

All public contracts have tests, all official adapters pass current conformance, every supported generated profile executes, package consumers pass on the support matrix, critical security suites and review are complete, performance budgets have stable baselines, and there are no unowned quarantined release blockers.
