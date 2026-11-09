# ADR-024: Phase 03 configuration and diagnostic safety

Status: Proposed architecture; provisionally implemented for Phase 03
Date: 2026-11-09
Requirements: `CORE-007`, `CONFIG-001`, `CONFIG-003`, `CONFIG-004`, `ERROR-003`, `ERROR-004`, `SEC-003`, `SEC-007`, `LOG-001`, `DX-002`

## Context

Core initialization needs validated configuration without selecting an environment loader, file format, schema library, or final configuration package boundary. Valid configuration must not change underneath initialized resources, and diagnostics must not serialize marked secrets or arbitrary validator messages.

Pino is the accepted official integration, but adding it to mandatory core would violate the optional logging boundary and prematurely define the public logger API.

## Decision

- Accept explicit `defaults` and `input`, recursively merging plain records while replacing arrays and non-record values.
- Delegate semantic validation to one synchronous or asynchronous callback. No validation package is required.
- Clone and deeply freeze the validated plain-data result. Cycles, accessors, functions, symbols, class instances, and prototype-pollution keys are rejected.
- Represent secrets as explicit segment paths. `ConfigurationSnapshot.get()` is the intentional raw access path; `redacted()` and `toJSON()` clone the snapshot and replace marked values with `[REDACTED]`.
- Wrap validator failures in a safe `ConfigurationValidationError`. Its `cause` preserves the original error, while its message and structured diagnostic omit the cause message and all input values.
- Use a shallow `RovixError` hierarchy with stable codes, category, cause, and frozen metadata-only context. `toDiagnostic()` excludes causes by design.
- Define only a minimal structured `CoreLogger` boundary for lifecycle events. Core never logs configuration values or arbitrary cause messages. Logger-adapter failures cannot change lifecycle results.

Environment variables, configuration files, source tracking, namespaces, runtime reload, schema adapters, and the final `packages/config` decision remain outside this implementation.

## Consequences

Configuration is deterministic and immutable after validation. JSON serialization of a snapshot is safe for marked paths, while application code can explicitly obtain raw values needed to construct providers.

The plain-data restriction excludes `Date`, `Map`, class instances, and other mutable objects. Validators should normalize these to immutable primitives/records. Redaction metadata protects declared paths; it cannot infer an undeclared secret.

The original validation error remains available through `cause` for controlled debugging. Callers must not serialize arbitrary causes. Framework diagnostics and lifecycle logs use `toDiagnostic()` instead.

## Reversal

A later configuration package may add sources or schema adapters behind the same validate/snapshot boundary. Any replacement must retain immutable validated output, prototype-safe copying, explicit secret metadata, and redacted default serialization.
