# ADR-029: Phase 06 Dependency Injection and Feature System

Status: Accepted  
Date: 2026-11-11  
Requirements: `DI-001` through `DI-008`, `FEATURE-001` through `FEATURE-005`, `OPEN-005`, `ARCH-001`, `ARCH-002`, `ARCH-003`, `ARCH-004`

## Context

RovixJS requires a production-oriented Dependency Injection and Feature System that supports both Functional and Class-Based programming styles as first-class citizens. The solution must strictly adhere to the framework's core identity:

- Zero mandatory decorators (`@Injectable()`, `@Controller()`).
- Zero runtime type reflection (`reflect-metadata`).
- Zero mutable global containers or service locators.
- True application isolation.
- Precomputed graph validation and reverse-order lifecycle disposal.

## Decision

1. **Tokens:**
   - Provided via branded, typed token records created with `createToken<T>(description)`.
   - Class constructor functions serve as their own tokens.
   - String and symbol tokens are supported.

2. **Constructor Dependency Metadata (`OPEN-005`):**
   - Classes declare dependency tokens using a colocated `static readonly inject = [...] as const` property.
   - External or pure classes without static properties can be bound using `defineProvider({ provide: Token, useClass: Class, inject: [...] })`.
   - Classes with constructor arguments but missing metadata fail startup with `ROVIX_DI_METADATA_MISSING`.

3. **Unified Dependency Resolution Engine:**
   - One shared DI container and resolution engine powers both functional feature contexts and class-based controllers/services.
   - Scopes supported:
     - `singleton` (default): pre-instantiated in topological order at startup, cached for application lifetime, disposed in reverse order on shutdown.
     - `transient`: constructed fresh on every resolution, never cached.
     - `request`: instantiated once per HTTP request in a `RequestScopeContainer`, disposed when the request finishes or aborts.
   - Scope Invariant: Singleton depending on Request-scoped provider is strictly rejected at startup with `ROVIX_DI_SCOPE_VIOLATION`.

4. **Feature Visibility & Cross-Feature Boundaries (`FEATURE-005`, `ADR-007`):**
   - Providers are private to their declaring feature by default.
   - Consuming a provider from another feature requires that the target feature explicitly lists the token in `exports: [...]` and the consuming feature declares the target feature in `dependencies: [...]` (or the target feature is `global: true`).
   - Circular feature dependencies are detected and rejected with `ROVIX_FEATURE_CYCLE`.

5. **Functional API & Feature Context:**
   - Features map their dependencies to a typed functional context slice via `context: (container) => ({ ... })`.
   - Route handlers receive `FeatureHandlerContext<TContext>` where `ctx.context` provides type-safe access to the feature context without unsafe casts or parameter collisions.
   - Service functions accept the context slice directly: `findAllUsers(ctx.context)`.

6. **Declarative Route Compilation & Controller Method Binding:**
   - Routes can be declared using `"METHOD /path"` table syntax.
   - For class controllers, route handlers are bound directly to the controller instance, guaranteeing that `this` inside controller methods is always valid.
   - Route compilation occurs during startup and produces standard compiled routes that integrate seamlessly with the Phase 05 router without modifying router internals.

7. **Overrides & Isolation:**
   - Applications support explicit overrides (`replace`, `disable`).
   - Providers marked `final: true` cannot be overridden (`ROVIX_DI_OVERRIDE_FORBIDDEN`).
   - Multiple application instances remain completely isolated with zero ambient global state.

## Consequences

- Applications achieve high developer ergonomics in both functional and class-based paradigms without framework decorators or compiler transforms.
- Dependency cycles, scope violations, and visibility errors fail fast at startup with full diagnostic paths.
- Hot-path request execution incurs zero reflection overhead and zero container allocations for routes using singleton dependencies.
