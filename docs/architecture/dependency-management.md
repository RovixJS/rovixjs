# Dependency Management

Status: Phase 01 proposal  
Related requirements: DI-001 through DI-008, FEATURE-001 through FEATURE-005, BUILD-001, SEC-008

## Two meanings of dependency

RovixJS manages both package dependencies installed by a package manager and runtime service dependencies resolved by its container. These mechanisms must remain distinct. The package manager controls code availability and versions; the container controls application object construction, ownership, scope, and disposal.

## Package dependency policy

### Runtime dependencies

A package lists only libraries required for its normal runtime behavior. Dependencies are chosen for maintained security posture, measurable value, Node compatibility, package size/startup impact, and API stability. Convenience alone is insufficient.

Phases 04 and 05 add no third-party runtime dependency. `packages/http` remains dependency-free; `packages/router` depends only on HTTP; and `packages/node` declares only workspace dependencies on Core and HTTP. Core has no reverse dependency on HTTP, Router, or Node, and Node does not need a router dependency.

### Peer dependencies

Vendor SDKs and replaceable engines should generally be peer dependencies of their adapters when the application must control the installed version. Peer ranges are bounded to versions covered by the adapter contract suite. Optional peer metadata prevents irrelevant install warnings where the integration is optional.

### Development dependencies

Compilers, linters, tests, fixtures, benchmarks, and vendor services used only for conformance stay in development dependencies. Workspace hoisting must not hide missing runtime declarations; packed-tarball consumer tests verify this.

### Optional dependencies

Package-manager optional dependencies are used sparingly, mainly for platform-specific binaries. Framework optionality should usually be expressed by installing a separate RovixJS package, not by a large package silently installing every integration.

## Supply-chain controls

Phase 02 should establish:

- one committed lockfile and frozen-lockfile CI;
- minimum-release-age or equivalent policy where practical;
- dependency review and automated update proposals;
- scripts policy and review for packages with install scripts;
- vulnerability scanning with severity/availability triage;
- license inventory and SBOM generation;
- checksums/provenance/trusted publication where supported;
- no secrets in package-manager configuration or logs;
- documented emergency patch/override workflow.

A scanner finding is not automatically exploitable; triage records reachability, affected versions, mitigation, owner, and deadline.

## Runtime provider registration

Phase 03 provisionally implements a package-internal subset for graph validation, construction, initialization, ownership, and disposal. Its definition shapes are not exported and do not approve the public forms, scopes, visibility, override, or metadata proposals below; those remain Phase 06 decisions.

A provider record includes:

- token;
- construction form;
- declared dependency tokens;
- scope;
- owning feature;
- exported/private visibility;
- initialization/readiness behavior;
- disposal ownership;
- optional diagnostic/source metadata.

Automatic resolution means the application requests a root token and the container recursively resolves the compiled graph. It does not mean arbitrary imports or constructor types are guessed.

## Tokens

Class tokens are ergonomic for concrete application providers. Typed symbol-like tokens represent interfaces, values, or swappable implementations. Library tokens should be exported constants with associated TypeScript types. Raw strings are vulnerable to collisions and typos and should be reserved for application-local compatibility cases.

## Graph compilation

Before initializing resources, the container:

1. applies explicit overrides;
2. resolves aliases;
3. checks duplicate/final provider rules;
4. validates feature visibility;
5. detects missing dependencies and cycles;
6. validates scope direction;
7. computes initialization/disposal order;
8. builds optimized resolver functions/caches;
9. emits a redacted graph summary for diagnostics.

This work is never repeated for every request.

## Overrides

Overrides are explicit and local to one application builder. Common uses are tests, deployment-specific adapters, and manual replacement of discovered defaults. The API distinguishes append, configure, disable, and replace so registration order does not silently determine behavior.

Security-critical providers may be marked final by an application policy, not by framework packages unconditionally. An attempted override then fails with an explanatory diagnostic.

## Cycles

Constructor cycles usually reveal unclear ownership and are rejected with the complete token path. Deferred/lazy resolution is not a default escape hatch because it moves failures to runtime and obscures disposal ordering. A narrowly scoped provider reference may be considered later for legitimate recursive protocols, with clear documentation and tests.

## Request dependencies

Request scope is implemented as a child cache attached to the request context, not a complete child container rebuild. The provider graph remains application-compiled. Request-disposable resources close after response completion or abort.

Singleton-to-request dependency is invalid. Request-to-singleton and transient-to-singleton dependencies are valid. The lifetime of a dependency must be at least as long as the object that retains it.

## Feature visibility and exports

Features explicitly export provider tokens. Declaring a feature dependency permits access to those exports, not its private graph. The application root can register shared infrastructure features intentionally.

This rule provides modularity without forcing domain code into framework base classes or module decorators.

## Generated metadata

Production feature/route manifests may also contain provider metadata. The schema must be versioned, deterministic, portable across absolute checkout paths, and safe to inspect. It must not serialize secrets or runtime instances.

Build-time extraction is an optimization and DX aid; the plain runtime registration API remains supported for JavaScript and dynamic composition.

## Dependency updates and compatibility

Each adapter defines an upstream version matrix. CI tests lowest and latest supported peer versions where risk warrants. Renovation proposals cannot merge on unit tests alone when a vendor adapter needs real integration coverage.

Major dependency changes require an ADR when they affect public semantics, output formats, security posture, or the supported Node baseline.
