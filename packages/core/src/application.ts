import {
  type ConfigurationDefinition,
  type ConfigurationSnapshot,
  createConfigurationSnapshot,
} from "./configuration.js";
import {
  ApplicationInitializationError,
  ApplicationShutdownError,
  LifecycleStateError,
  RovixError,
} from "./errors.js";
import {
  type ApplicationOverride,
  compileFeatureRoutes,
  type CompiledFeatureRoute,
  type FeatureDefinition,
} from "./features.js";
import { type CompiledProviderGraph, ProviderGraphBuilder } from "./graph.js";
import { InternalProviderRegistry, type InternalProviderDefinition } from "./internal/providers.js";
import { type ApplicationState, LifecycleMachine } from "./lifecycle.js";
import { type CoreLogger, emitCoreLog } from "./logging.js";
import { type DisposableResource, ResourceManager } from "./resource-manager.js";

import type { ApplicationContainer } from "./container.js";
import type { ProviderDefinition } from "./providers.js";
import type { ClassConstructor } from "./tokens.js";

export interface ApplicationInitializationContext<T> {
  readonly configuration: ConfigurationSnapshot<T>;
  readonly container: ApplicationContainer;
  readonly features: readonly FeatureDefinition[];
  readonly registerResource: (resource: DisposableResource) => void;
  readonly routes: readonly CompiledFeatureRoute[];
}

export interface ApplicationOptions<T> {
  readonly configuration: ConfigurationDefinition<T>;
  readonly features?: readonly FeatureDefinition[] | undefined;
  readonly initialize?:
    ((context: ApplicationInitializationContext<T>) => Promise<void> | void) | undefined;
  readonly logger?: CoreLogger | undefined;
  readonly overrides?: readonly ApplicationOverride[] | undefined;
  readonly providers?: readonly (ClassConstructor | ProviderDefinition)[] | undefined;
  readonly rollbackTimeoutMs?: number | undefined;
  readonly shutdownTimeoutMs?: number | undefined;
}

export interface CoreApplication<T> {
  readonly configuration: ConfigurationSnapshot<T> | undefined;
  readonly container: ApplicationContainer | undefined;
  readonly failure: ApplicationInitializationError | ApplicationShutdownError | undefined;
  readonly features: readonly FeatureDefinition[];
  readonly routes: readonly CompiledFeatureRoute[];
  readonly state: ApplicationState;
  initialize(): Promise<void>;
  shutdown(): Promise<void>;
}

interface InternalApplicationOptions<T> extends ApplicationOptions<T> {
  readonly internalProviders?: readonly InternalProviderDefinition[] | undefined;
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
  #container: CompiledProviderGraph | undefined;
  #failure: ApplicationInitializationError | ApplicationShutdownError | undefined;
  #features: readonly FeatureDefinition[] = [];
  #initializationPromise: Promise<void> | undefined;
  #routes: readonly CompiledFeatureRoute[] = [];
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

  get container(): ApplicationContainer | undefined {
    return this.#container;
  }

  get failure(): ApplicationInitializationError | ApplicationShutdownError | undefined {
    return this.#failure;
  }

  get features(): readonly FeatureDefinition[] {
    return this.#features;
  }

  get routes(): readonly CompiledFeatureRoute[] {
    return this.#routes;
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

      if (this.#options.internalProviders !== undefined) {
        const legacyRegistry = new InternalProviderRegistry();
        for (const provider of this.#options.internalProviders) {
          legacyRegistry.register(provider);
        }
        const legacyGraph = legacyRegistry.compile();
        await legacyGraph.initialize(this.#resources);
      }

      const builder = new ProviderGraphBuilder();
      const { features, graph } = builder.build({
        features: this.#options.features,
        overrides: this.#options.overrides,
        providers: this.#options.providers,
      });

      this.#container = graph;
      this.#features = features;
      await graph.initialize(this.#resources);

      this.#routes = compileFeatureRoutes(features, graph);

      for (const feature of features) {
        if (feature.initialize !== undefined) {
          await feature.initialize(graph);
        }

        if (feature.dispose !== undefined) {
          const disposer = feature.dispose;
          this.#resources.register({
            dispose: (signal) => disposer(graph, signal),
            name: `feature:${feature.name}`,
          });
        }
      }

      await this.#options.initialize?.({
        configuration: this.#configuration,
        container: graph,
        features,
        registerResource: (resource) => {
          this.#resources.register(resource);
        },
        routes: this.#routes,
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

/** Create an isolated RovixJS application with feature and provider support. */
export function createApplication<T>(options: ApplicationOptions<T>): CoreApplication<T> {
  return new CoreApplicationImplementation(options);
}

/** @internal Used by core integration tests and legacy provider tests. */
export function createApplicationWithProviders<T>(options: {
  configuration: ConfigurationDefinition<T>;
  initialize?: ((context: ApplicationInitializationContext<T>) => Promise<void> | void) | undefined;
  logger?: CoreLogger | undefined;
  providers?: readonly InternalProviderDefinition[] | undefined;
  rollbackTimeoutMs?: number | undefined;
  shutdownTimeoutMs?: number | undefined;
}): CoreApplication<T> {
  return new CoreApplicationImplementation({
    configuration: options.configuration,
    ...(options.initialize === undefined ? {} : { initialize: options.initialize }),
    internalProviders: options.providers,
    ...(options.logger === undefined ? {} : { logger: options.logger }),
    providers: undefined,
    ...(options.rollbackTimeoutMs === undefined
      ? {}
      : { rollbackTimeoutMs: options.rollbackTimeoutMs }),
    ...(options.shutdownTimeoutMs === undefined
      ? {}
      : { shutdownTimeoutMs: options.shutdownTimeoutMs }),
  });
}
