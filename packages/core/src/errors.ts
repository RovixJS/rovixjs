export type RovixErrorCategory =
  "configuration" | "feature" | "lifecycle" | "provider" | "resource";

export type DiagnosticContextValue = boolean | number | string | null;

export interface RovixDiagnostic {
  readonly category: RovixErrorCategory;
  readonly code: string;
  readonly context: Readonly<Record<string, DiagnosticContextValue>>;
  readonly message: string;
  readonly name: string;
}

export interface RovixErrorOptions {
  readonly category: RovixErrorCategory;
  readonly cause?: unknown;
  readonly context?: Readonly<Record<string, DiagnosticContextValue>>;
}

const nodeInspectSymbol = Symbol.for("nodejs.util.inspect.custom");

/**
 * The small common base for core failures. Error messages and diagnostic
 * context must contain metadata only, never configuration values.
 */
export class RovixError extends Error {
  readonly category: RovixErrorCategory;
  readonly code: string;
  readonly context: Readonly<Record<string, DiagnosticContextValue>>;

  constructor(code: string, message: string, options: RovixErrorOptions) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = new.target.name;
    this.code = code;
    this.category = options.category;
    this.context = Object.freeze({ ...options.context });
  }

  toDiagnostic(): RovixDiagnostic {
    return Object.freeze({
      category: this.category,
      code: this.code,
      context: this.context,
      message: this.message,
      name: this.name,
    });
  }

  toJSON(): RovixDiagnostic {
    return this.toDiagnostic();
  }

  [nodeInspectSymbol](): RovixDiagnostic {
    return this.toDiagnostic();
  }
}

export interface CleanupFailure {
  readonly cause: unknown;
  readonly resource: string;
  readonly timedOut: boolean;
}

export class LifecycleStateError extends RovixError {
  constructor(operation: string, state: string) {
    super(
      "ROVIX_CORE_INVALID_LIFECYCLE_STATE",
      `Cannot ${operation} an application while it is ${state}.`,
      {
        category: "lifecycle",
        context: { operation, state },
      },
    );
  }
}

export class ApplicationInitializationError extends RovixError {
  readonly cleanupFailures: readonly CleanupFailure[];

  constructor(cause: unknown, cleanupFailures: readonly CleanupFailure[]) {
    super("ROVIX_CORE_INITIALIZATION_FAILED", "Application initialization failed.", {
      category: "lifecycle",
      cause,
      context: { cleanupFailureCount: cleanupFailures.length },
    });
    this.cleanupFailures = Object.freeze([...cleanupFailures]);
  }
}

export class ApplicationShutdownError extends RovixError {
  readonly cleanupFailures: readonly CleanupFailure[];

  constructor(cleanupFailures: readonly CleanupFailure[]) {
    super("ROVIX_CORE_SHUTDOWN_FAILED", "Application shutdown completed with cleanup failures.", {
      category: "lifecycle",
      cause: cleanupFailures[0]?.cause,
      context: { cleanupFailureCount: cleanupFailures.length },
    });
    this.cleanupFailures = Object.freeze([...cleanupFailures]);
  }
}

export class ConfigurationValidationError extends RovixError {
  constructor(cause: unknown) {
    super("ROVIX_CORE_CONFIGURATION_INVALID", "Configuration validation failed.", {
      category: "configuration",
      cause,
    });
  }
}

export class ConfigurationValueError extends RovixError {
  constructor(path: string, reason: string, cause?: unknown) {
    super("ROVIX_CORE_CONFIGURATION_VALUE_INVALID", `Configuration at ${path} ${reason}.`, {
      category: "configuration",
      cause,
      context: { path },
    });
  }
}

export class ResourceRegistrationError extends RovixError {
  constructor(message: string) {
    super("ROVIX_CORE_RESOURCE_REGISTRATION_INVALID", message, {
      category: "resource",
    });
  }
}

export class ResourceCleanupTimeoutError extends RovixError {
  constructor(resource: string, timeoutMs: number) {
    super(
      "ROVIX_CORE_RESOURCE_CLEANUP_TIMEOUT",
      `Cleanup for resource ${resource} exceeded the shutdown deadline.`,
      {
        category: "resource",
        context: { resource, timeoutMs },
      },
    );
  }
}

export class ProviderMissingError extends RovixError {
  constructor(message: string, context: Readonly<Record<string, DiagnosticContextValue>>) {
    super("ROVIX_CORE_PROVIDER_MISSING", message, {
      category: "provider",
      context,
    });
  }
}

export class ProviderCycleError extends RovixError {
  constructor(message: string, context: Readonly<Record<string, DiagnosticContextValue>>) {
    super("ROVIX_CORE_PROVIDER_CYCLE", message, {
      category: "provider",
      context,
    });
  }
}

export class ProviderDuplicateError extends RovixError {
  constructor(message: string, context: Readonly<Record<string, DiagnosticContextValue>>) {
    super("ROVIX_CORE_PROVIDER_DUPLICATE", message, {
      category: "provider",
      context,
    });
  }
}

export class ProviderScopeError extends RovixError {
  constructor(message: string, context: Readonly<Record<string, DiagnosticContextValue>>) {
    super("ROVIX_DI_SCOPE_VIOLATION", message, {
      category: "provider",
      context,
    });
  }
}

export class ProviderMetadataError extends RovixError {
  constructor(message: string, context: Readonly<Record<string, DiagnosticContextValue>>) {
    super("ROVIX_DI_METADATA_MISSING", message, {
      category: "provider",
      context,
    });
  }
}

export class ProviderOverrideError extends RovixError {
  constructor(message: string, context: Readonly<Record<string, DiagnosticContextValue>>) {
    super("ROVIX_DI_OVERRIDE_FORBIDDEN", message, {
      category: "provider",
      context,
    });
  }
}

export class FeatureVisibilityError extends RovixError {
  constructor(message: string, context: Readonly<Record<string, DiagnosticContextValue>>) {
    super("ROVIX_FEATURE_VISIBILITY_ERROR", message, {
      category: "feature",
      context,
    });
  }
}

export class FeatureCycleError extends RovixError {
  constructor(message: string, context: Readonly<Record<string, DiagnosticContextValue>>) {
    super("ROVIX_FEATURE_CYCLE", message, {
      category: "feature",
      context,
    });
  }
}

export class FeatureDuplicateError extends RovixError {
  constructor(message: string, context: Readonly<Record<string, DiagnosticContextValue>>) {
    super("ROVIX_FEATURE_DUPLICATE", message, {
      category: "feature",
      context,
    });
  }
}

export class FeatureActionError extends RovixError {
  constructor(message: string, context: Readonly<Record<string, DiagnosticContextValue>>) {
    super("ROVIX_FEATURE_ACTION_INVALID", message, {
      category: "feature",
      context,
    });
  }
}

export class FeatureOverrideError extends RovixError {
  constructor(message: string, context: Readonly<Record<string, DiagnosticContextValue>>) {
    super("ROVIX_FEATURE_OVERRIDE_TARGET_MISSING", message, {
      category: "feature",
      context,
    });
  }
}
