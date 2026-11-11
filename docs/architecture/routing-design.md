# Routing Design

Status: Phase 05 manual engine provisionally implemented; public/file syntax is not approved
Related requirements: ROUTE-001 through ROUTE-010, HTTP-001 through HTTP-008, MW-001 through MW-005

## Goals

The router must provide deterministic matching, low request-time overhead, file and manual authoring, extensible metadata, useful conflict diagnostics, and no dependency on decorator/controller patterns. Development convenience cannot introduce production filesystem scanning.

## One route model

File discovery and manual definitions compile into the same normalized route:

- unique route ID;
- HTTP method set;
- normalized path pattern and segments;
- handler reference;
- source file/location;
- feature owner;
- middleware references;
- validation/request/response schemas;
- auth/authorization/rate/timeout/body-limit policy;
- tags and documentation metadata;
- adapter capability requirements.

The normalized model is the input to conflict detection, OpenAPI generation, the engine adapter, diagnostics, and the VS Code extension.

## Proposed file convention

The following is intentionally PROPOSED:

| File | Route |
| --- | --- |
| routes/index.get.ts | GET / |
| routes/users/index.get.ts | GET /users |
| routes/users/index.post.ts | POST /users |
| routes/users/[id].get.ts | GET /users/:id |
| routes/users/[id].patch.ts | PATCH /users/:id |
| routes/files/[...path].get.ts | GET /files/*path |
| routes/health.route.ts | Methods declared by the file definition |

JavaScript uses the same names with .js/.mjs as appropriate. Nested directory names form path segments. A feature may supply a prefix so its route directory stays colocated with feature code.

Questions still requiring Phase 05 prototypes:

- Whether multi-method route files should exist or method-qualified files alone are clearer.
- Whether optional parameters are supported; explicit sibling routes may be less ambiguous.
- How pathless grouping directories are spelled.
- Whether route-local middleware/config uses named exports or a route definition object.
- Whether literal bracket characters need an escape convention.

## Manual API prototype

Phase 05 uses `createRouter((routes) => { ... })` as a private usability prototype. `get`, `post`, `put`, `patch`, `delete`, `head`, and `options` provide method conveniences; `on()` accepts one or many methods. A handler can follow the path directly or follow an options object containing route ID, metadata, and middleware.

Groups provide prefixes and shared middleware:

    const router = createRouter((routes) => {
      routes.use(applicationMiddleware)
      routes.group("/admin", { middleware: [authenticate] }, (admin) => {
        admin.get("/audit", { middleware: [authorize] }, listAudit)
      })
    })

`router.handle` is the transport-neutral HTTP handler; `router.match` performs match-only introspection. These signatures remain provisional and do not resolve `ROUTE-010`.

The API uses ordinary functions and objects. A class can be a handler dependency, but classes are not required route containers and decorators are not required for route discovery.

## Precedence and matching

For the same method and segment depth:

1. literal/static segment;
2. constrained dynamic segment if later approved;
3. unconstrained dynamic segment;
4. catch-all segment.

Static routes therefore win over dynamic routes regardless of registration or filesystem order. Catch-all consumes the remaining path and must be terminal.

Precedence is compiled into the matcher. Registration order is never a hidden routing policy. If two patterns are semantically indistinguishable for the same method and host/version constraints, manifest construction fails with both source locations.

Examples:

- /users/new beats /users/:id.
- /assets/:name beats /assets/*path.
- /users/:id and /users/:userId conflict because parameter names do not change the match set.

## Path normalization

Manual route compilation:

- requires leading slash and removes duplicate separators;
- defines trailing-slash policy centrally;
- separates raw URL, pathname, and decoded parameters;
- does not perform filesystem resolution;
- rejects malformed percent encoding predictably;
- decodes a parameter once;
- stores parameters without Object prototype inheritance;
- normalizes registered method names to uppercase and matches incoming methods exactly;
- preserves a route ID independent of absolute checkout paths.

The prototype ignores trailing separators by default and offers strict matching explicitly. It does not redirect. The owner must approve final strict/ignore/redirect behavior before public stability.

## Data structure

The Phase 05 prototype uses one trie per HTTP method. Each node contains a static-segment map, at most one parameter edge, and at most one terminal catch-all route. Parameter names live on the terminal route so non-conflicting patterns can share parameter edges without changing their public names. Matching explores static, then parameter, then catch-all edges and backtracks only when a more-specific branch cannot complete.

The required properties are more important than the structure name:

- static/dynamic/catch-all precedence by construction;
- one path parse;
- no per-request route sorting;
- bounded allocations;
- fast exact-method rejection; automatic HEAD/OPTIONS remains unapproved;
- predictable memory as route count grows;
- introspection for diagnostics and route listing.

No throughput, latency, memory, or comparative claim is attached to the selected prototype structure. Representative benchmarking remains a future approved workstream.

## Manifest

The production manifest is generated before deployment and contains schema version, framework compatibility, deterministic routes, feature links, safe metadata, and content hash. It contains module references usable by the selected build mode but no absolute developer paths in release artifacts and no secrets.

Generation validates:

- files export valid handlers/definitions;
- methods and paths are valid;
- IDs are unique;
- conflicts and unreachable routes;
- referenced middleware/providers/features exist;
- policy/schema metadata is compatible;
- selected HTTP adapter supports required capabilities.

The application refuses an incompatible or corrupt manifest with a stable diagnostic.

The manifest schema is not implemented because its exact syntax remains pending under `OPEN-004`; file-based/public manual routing syntax remains pending under `ROUTE-010`.

## Development discovery

Development discovery watches only declared route roots and accepted extensions. File events are debounced, normalized, and rebuilt atomically: requests use the last valid route table until the new table passes validation. Diagnostics identify newly introduced conflicts without leaving a partially updated matcher.

Process restart is the initial safe reload strategy. In-process route-table replacement may be explored later, but it must not imply arbitrary module hot replacement or leaked providers. Phase 05 does not implement discovery until the owner approves the file convention.

## Manual/file coexistence

Manual and discovered routes enter one conflict pass. A manual definition does not silently win because it registered later. To replace a discovered route, the application names its stable route ID with an explicit replace operation. Disabling a feature or route is similarly explicit.

This preserves automatic defaults while making overrides reviewable.

## Middleware pipeline

The complete target middleware scopes apply in this order:

1. application;
2. feature;
3. route group, outer to inner;
4. route;
5. handler.

The Phase 05 prototype implements application, nested route-group, and route scopes. Feature scope joins after Phase 06 defines features. The unwind path is reverse order, allowing timing and cleanup. Pipeline composition happens when the router is created, before it can serve. Each function receives the context and a guarded next operation. Calling next twice or after middleware completion rejects with a stable error.

Error middleware is not a separate competing chain. Thrown/rejected errors bubble through middleware finally/catch behavior and then reach the centralized application error boundary if unhandled.

## Request and response

The request context exposes stable framework fields plus an adapter-specific raw escape hatch. Expensive facilities such as parsed cookies, session lookup, auth, and tracing are lazy or activated by route policy.

Responses must not require a wrapper allocation for every optional feature. The framework normalizes common return values and supports an explicit reply API where streaming, early hints, trailers, or engine-specific capabilities require control.

Once headers/body are committed, later errors cannot be converted into a JSON error. The adapter logs/terminates according to transport state.

## Extensibility

Route metadata supports namespaced extension keys registered by packages. Unknown required extensions fail manifest validation; unknown optional metadata can be preserved for tooling. This enables docs, auth, rate limiting, caching, and observability without the router importing those packages.

## Test obligations

The router requires:

- table tests for every precedence rule;
- property tests comparing normalized equivalent paths;
- fuzzing malformed URL/encoding/segment input;
- conflict and deterministic-manifest snapshots;
- large-table latency and memory benchmarks;
- parity tests between file and manual definitions;
- adapter contract tests for method/path/parameter handoff.

The manual-engine obligations above are covered by unit and real-adapter integration tests. File/manual parity, deterministic manifest snapshots, property/fuzz tooling, and large-table benchmark baselines remain tied to the unapproved discovery/manifest design and later benchmark work.
