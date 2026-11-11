# Validation package

`@rovixjs-internal/validation` provides the framework-agnostic input validation contracts, schema adapters (including Standard Schema v1 specification for Zod, Valibot, ArkType, and TypeBox), and request validation middleware for RovixJS.

## Responsibilities

1. **Validation contracts**: Framework-neutral contracts (`ValidationSchema`, `ValidationIssue`, `ValidationResult<T>`) supporting synchronous and asynchronous validation.
2. **Standard Schema v1**: First-class support for `~standard` duck-typing, enabling seamless use of external libraries (Zod, Valibot, ArkType) without bundling runtime dependencies.
3. **Multi-target request validation**: Independent or combined validation of request `body`, `query`, `params`, and `headers`.
4. **Structured validation errors**: `ValidationError` with structured issue paths, messages, and codes, formatted cleanly into RFC 7807 Problem Details.
5. **Middleware & helpers**: `createValidationMiddleware` and `validateRequest` for clean functional and class-based route handlers.
