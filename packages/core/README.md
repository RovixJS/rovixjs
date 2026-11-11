# Core package

`@rovixjs-internal/core` provides the isolated application lifecycle, resource cleanup, immutable configuration, structured diagnostics, logging boundary, dependency injection, and feature system foundation for RovixJS.

## Responsibilities

1. **Application lifecycle**: Six-state deterministic lifecycle (`created`, `initializing`, `ready`, `stopping`, `stopped`, `failed`) with coalesced transitions, transactional initialization, rollback on error, and signal-neutral shutdown (`createApplication`).
2. **Resource ownership & cleanup**: Reverse-order bounded cleanup under one deadline with aggregated error reporting (`DisposableResource`).
3. **Immutable validated configuration**: Source merging, schema validation, deep freezing, path-based secret redaction (`ConfigurationSnapshot`).
4. **Centralized errors & diagnostics**: Stable typed error codes, preserved cause chains, metadata-only diagnostics without secret leakage (`RovixError`).
5. **Dependency injection & provider graph**:
   - Branded typed tokens (`createToken<T>`), constructor tokens, string/symbol tokens.
   - Zero-decorator, zero-reflection hybrid constructor DI: `static readonly inject = [...] as const` on classes or `defineProvider({ useClass, inject })` for external classes.
   - Provider definitions (`defineProvider`) for class, factory, value, and alias providers.
   - Scopes: `singleton`, `transient`, and `request`.
   - Cycle detection (DFS), missing token diagnostics, and compile-time scope safety validation (rejecting singleton-to-request dependencies).
   - Topological initialization and reverse-order disposal.
   - Isolated `ApplicationContainer` and `RequestScopeContainer` with request-level lifecycle cleanup.
6. **Feature system**:
   - Domain-oriented feature definitions (`defineFeature`) with explicit visibility boundaries (`exports`, `dependencies`, `global`).
   - Declarative `"METHOD /path"` route mapping with automatic controller method instance binding and compilation (`compileFeatureRoutes`).
   - Type-safe functional context (`FeatureHandlerContext<T>`) for arrow-function services without duplicated parameter typing or unsafe typecasts.
   - Explicit provider and feature overrides for testing and environment customization (`overrides`, `final` protection).

## Public API

### Application & Containers

- `createApplication(options)`: Construct an isolated Core application with features, global providers, and optional overrides.
- `ApplicationContainer`: Container resolving singleton, transient, and creating request-scoped containers.
- `RequestScopeContainer`: Request-specific container with request-level caching and `dispose()` cleanup.

### Tokens & Providers

- `createToken<T>(name)`: Create a type-safe branded token.
- `defineProvider(options)`: Declare class, factory, value, or alias providers with optional `scope`, `initialize`, `dispose`, and `final`.
- `ProviderToken<T>`: Token type representing either a `Token<T>`, `ClassConstructor<T>`, `string`, or `symbol`.

### Features & Routes

- `defineFeature(options)`: Declare a modular domain feature with providers, exports, dependencies, context factory, and routes.
- `compileFeatureRoutes(options)`: Compile declarative feature routes into standard portable route definitions with bound controller methods and typed functional contexts.

### Errors & Diagnostics

- Core lifecycle errors: `ApplicationInitializationError`, `ApplicationShutdownError`, `LifecycleStateError`, `ResourceCleanupTimeoutError`, `ResourceRegistrationError`.
- DI errors: `ProviderMissingError`, `ProviderCycleError`, `ProviderDuplicateError`, `ProviderScopeError`, `ProviderMetadataError`, `ProviderOverrideError`.
- Feature errors: `FeatureVisibilityError`, `FeatureCycleError`, `FeatureDuplicateError`, `FeatureActionError`, `FeatureOverrideError`.
- Configuration errors: `ConfigurationValidationError`, `ConfigurationValueError`.

## Workspace status

`@rovixjs-internal/core` and version `0.0.0` remain private workspace placeholders, not proposed npm identity or compatibility promises.
