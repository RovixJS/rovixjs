import {
  type ConfigurationSnapshot,
  createConfigurationSnapshot,
  type ConfigurationDefinition,
} from "./configuration.js";
import {
  ApplicationInitializationError,
  ApplicationShutdownError,
  LifecycleStateError,
  RovixError,
} from "./errors.js";
import { InternalProviderRegistry, type InternalProviderDefinition } from "./internal/providers.js";
import { LifecycleMachine, type ApplicationState } from "./lifecycle.js";
import { emitCoreLog, type CoreLogger } from "./logging.js";
import { ResourceManager, type DisposableResource } from "./resource-manager.js";

export interface ApplicationInitializationContext<T> {
  readonly configuration: ConfigurationSnapshot<T>;
  readonly registerResource: (resource: DisposableResource) => void;
}

export interface ApplicationOptions<T> {
  readonly configuration: ConfigurationDefinition<T>;
  readonly initialize?: (context: ApplicationInitializationContext<T>) => Promise<void> | void;
  readonly logger?: CoreLogger;
  readonly rollbackTimeoutMs?: number;
  readonly shutdownTimeoutMs?: number;
}

export interface CoreApplication<T> {
  readonly configuration: ConfigurationSnapshot<T> | undefined;
  readonly failure: ApplicationInitializationError | ApplicationShutdownError | undefined;
  readonly state: ApplicationState;
  initialize(): Promise<void>;
  shutdown(): Promise<void>;
}

interface InternalApplicationOptions<T> extends ApplicationOptions<T> {
  readonly providers?: readonly InternalProviderDefinition[];
}

const defaultRollbackTimeoutMs = 10_000;
const defaultShutdownTimeoutMs = 10_000;

function validateApplicationTimeout(name: string, value: number): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`${name} must be a finite non-negative number.`);
  }
}

class CoreApplicationImplementation<T> implements CoreApplication<T> {
  readonly #lifecycle = new LifecycleMachine();
  readonly #options: InternalApplicationOptions<T>;
  readonly #resources = new ResourceManager();
  #configuration: ConfigurationSnapshot<T> | undefined;
  #failure: ApplicationInitializationError | ApplicationShutdownError | undefined;
  #initializationPromise: Promise<void> | undefined;
  #startupRollbackCompleted = false;
  #shutdownPromise: Promise<void> | undefined;

  constructor(options: InternalApplicationOptions<T>) {
    const rollbackTimeoutMs = options.rollbackTimeoutMs ?? defaultRollbackTimeoutMs;
    const shutdownTimeoutMs = options.shutdownTimeoutMs ?? defaultShutdownTimeoutMs;
    validateApplicationTimeout("rollbackTimeoutMs", rollbackTimeoutMs);
    validateApplicationTimeout("shutdownTimeoutMs", shutdownTimeoutMs);
    this.#options = Object.freeze({ ...options, rollbackTimeoutMs, shutdownTimeoutMs });
  }

  get configuration(): ConfigurationSnapshot<T> | undefined {
    return this.#configuration;
  }

  get failure(): ApplicationInitializationError | ApplicationShutdownError | undefined {
    return this.#failure;
  }

  get state(): ApplicationState {
    return this.#lifecycle.state;
  }

  initialize(): Promise<void> {
    if (this.state === "initializing" || this.state === "ready") {
      return this.#initializationPromise ?? Promise.resolve();
    }

    if (this.state !== "created") {
      return Promise.reject(new LifecycleStateError("initialize", this.state));
    }

    this.#lifecycle.transition("initializing");
    emitCoreLog(this.#options.logger, "info", {
      event: "core.lifecycle.initialization.started",
      state: this.state,
    });
    this.#initializationPromise = this.#runInitialization();
    return this.#initializationPromise;
  }

  shutdown(): Promise<void> {
    if (this.#shutdownPromise !== undefined) {
      return this.#shutdownPromise;
    }

    if (this.state === "stopped") {
      return Promise.resolve();
    }

    this.#shutdownPromise = this.#runShutdown();
    return this.#shutdownPromise;
  }

  async #runInitialization(): Promise<void> {
    try {
      this.#configuration = await createConfigurationSnapshot(this.#options.configuration);

      const registry = new InternalProviderRegistry();

      for (const provider of this.#options.providers ?? []) {
        registry.register(provider);
      }

      const graph = registry.compile();
      await graph.initialize(this.#resources);
      await this.#options.initialize?.({
        configuration: this.#configuration,
        registerResource: (resource) => {
          this.#resources.register(resource);
        },
      });
      this.#lifecycle.transition("ready");
      emitCoreLog(this.#options.logger, "info", {
        event: "core.lifecycle.initialization.ready",
        state: this.state,
      });
    } catch (cause) {
      const cleanupFailures = await this.#resources.disposeAll(
        this.#options.rollbackTimeoutMs ?? defaultRollbackTimeoutMs,
      );
      this.#startupRollbackCompleted = true;
      const failure = new ApplicationInitializationError(cause, cleanupFailures);
      this.#failure = failure;
      this.#lifecycle.transition("failed");

      for (const cleanupFailure of cleanupFailures) {
        const diagnostic =
          cleanupFailure.cause instanceof RovixError
            ? cleanupFailure.cause.toDiagnostic()
            : undefined;
        emitCoreLog(this.#options.logger, "warn", {
          ...(diagnostic === undefined ? {} : { diagnostic }),
          event: "core.lifecycle.rollback.cleanupFailed",
          resource: cleanupFailure.resource,
          state: this.state,
        });
      }

      emitCoreLog(this.#options.logger, "error", {
        diagnostic: failure.toDiagnostic(),
        event: "core.lifecycle.initialization.failed",
        state: this.state,
      });
      throw failure;
    }
  }

  async #runShutdown(): Promise<void> {
    if (this.state === "initializing") {
      try {
        await this.#initializationPromise;
      } catch {
        // Initialization already recorded the primary failure and rollback.
      }
    }

    if (this.state === "stopped") {
      return;
    }

    this.#lifecycle.transition("shuttingDown");
    emitCoreLog(this.#options.logger, "info", {
      event: "core.lifecycle.shutdown.started",
      state: this.state,
    });
    const cleanupFailures = this.#startupRollbackCompleted
      ? []
      : await this.#resources.disposeAll(
          this.#options.shutdownTimeoutMs ?? defaultShutdownTimeoutMs,
        );

    if (cleanupFailures.length > 0) {
      for (const cleanupFailure of cleanupFailures) {
        const diagnostic =
          cleanupFailure.cause instanceof RovixError
            ? cleanupFailure.cause.toDiagnostic()
            : undefined;
        emitCoreLog(this.#options.logger, "warn", {
          ...(diagnostic === undefined ? {} : { diagnostic }),
          event: "core.lifecycle.shutdown.cleanupFailed",
          resource: cleanupFailure.resource,
          state: this.state,
        });
      }

      const failure = new ApplicationShutdownError(cleanupFailures);
      this.#failure = failure;
      this.#lifecycle.transition("failed");
      emitCoreLog(this.#options.logger, "error", {
        diagnostic: failure.toDiagnostic(),
        event: "core.lifecycle.shutdown.failed",
        state: this.state,
      });
      throw failure;
    }

    this.#lifecycle.transition("stopped");
    emitCoreLog(this.#options.logger, "info", {
      event: "core.lifecycle.shutdown.stopped",
      state: this.state,
    });
  }
}

/** Create an isolated Phase 03 core application. */
export function createApplication<T>(options: ApplicationOptions<T>): CoreApplication<T> {
  return new CoreApplicationImplementation(options);
}

/** @internal Used by core integration tests and future package adapters only. */
export function createApplicationWithProviders<T>(
  options: InternalApplicationOptions<T>,
): CoreApplication<T> {
  return new CoreApplicationImplementation(options);
}
