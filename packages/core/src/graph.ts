import {
  FeatureCycleError,
  FeatureDuplicateError,
  FeatureVisibilityError,
  ProviderCycleError,
  ProviderDuplicateError,
  ProviderMetadataError,
  ProviderMissingError,
  ProviderOverrideError,
  ProviderScopeError,
} from "./errors.js";
import { type ClassConstructor, type ProviderToken, tokenName } from "./tokens.js";

import type { ApplicationContainer, RequestScopeContainer } from "./container.js";
import type { ApplicationOverride, FeatureDefinition } from "./features.js";
import type {
  ClassProvider,
  FactoryProvider,
  ProviderDefinition,
  ProviderScope,
  ValueProvider,
} from "./providers.js";
import type { ResourceManager } from "./resource-manager.js";

type ConcreteProvider = ClassProvider | FactoryProvider | ValueProvider;

function getDependencies(provider: ProviderDefinition): readonly ProviderToken[] {
  if (provider.kind === "alias") {
    return [provider.useExisting];
  }

  if (provider.kind === "value") {
    return [];
  }

  return provider.inject ?? [];
}

function getProviderScope(provider: ProviderDefinition): ProviderScope {
  if (provider.kind === "alias") {
    return "singleton";
  }

  if (provider.kind === "value") {
    return "singleton";
  }

  return provider.scope ?? "singleton";
}

function isClassConstructorCandidate(value: unknown): value is ClassConstructor {
  if (typeof value !== "function") {
    return false;
  }
  const str = Function.prototype.toString.call(value);
  if (str.startsWith("class ")) {
    return true;
  }
  const proto = (value as { prototype?: unknown }).prototype;
  if (proto !== null && typeof proto === "object") {
    const desc = Object.getOwnPropertyDescriptor(value, "prototype");
    if (desc !== undefined && desc.writable === false) {
      return true;
    }
  }
  return false;
}

function normalizeProvider(item: ClassConstructor | ProviderDefinition): ProviderDefinition {
  if (typeof item === "function") {
    const classConstructor = item;
    const staticInject = (classConstructor as unknown as Record<string, unknown>)["inject"] as
      readonly ProviderToken[] | undefined;

    if (classConstructor.length > 0 && staticInject === undefined) {
      const paramCount = String(classConstructor.length);
      throw new ProviderMetadataError(
        `Class ${classConstructor.name} expects ${paramCount} constructor arguments but has no dependency metadata. Declare static readonly inject = [...] or register via defineProvider({ provide: ${classConstructor.name}, useClass: ${classConstructor.name}, inject: [...] }).`,
        { className: classConstructor.name, parameterCount: classConstructor.length },
      );
    }

    return Object.freeze({
      inject: Object.freeze([...(staticInject ?? [])]),
      kind: "class" as const,
      scope: "singleton" as const,
      token: classConstructor,
      useClass: classConstructor,
    });
  }

  if ("useClass" in item) {
    const staticInject = (item.useClass as unknown as Record<string, unknown>)["inject"] as
      readonly ProviderToken[] | undefined;
    const declaredInject = item.inject ?? staticInject;

    if (item.useClass.length > 0 && declaredInject === undefined) {
      const paramCount = String(item.useClass.length);
      throw new ProviderMetadataError(
        `Class ${item.useClass.name} expects ${paramCount} constructor arguments but has no dependency metadata. Declare static readonly inject = [...] or supply inject in defineProvider.`,
        { className: item.useClass.name, parameterCount: item.useClass.length },
      );
    }

    return Object.freeze({
      ...item,
      inject: Object.freeze([...(declaredInject ?? [])]),
      scope: item.scope ?? "singleton",
    });
  }

  return item;
}

export class CompiledProviderGraph implements ApplicationContainer {
  readonly #definitions: ReadonlyMap<ProviderToken, ProviderDefinition>;
  readonly #order: readonly ProviderToken[];
  readonly #singletonValues = new Map<ProviderToken, unknown>();
  #initialized = false;

  constructor(
    definitions: ReadonlyMap<ProviderToken, ProviderDefinition>,
    order: readonly ProviderToken[],
  ) {
    this.#definitions = definitions;
    this.#order = order;
  }

  get initializationOrder(): readonly string[] {
    return Object.freeze(this.#order.map(tokenName));
  }

  async initialize(resources: ResourceManager): Promise<void> {
    if (this.#initialized) {
      return;
    }

    for (const token of this.#order) {
      const provider = this.#definitions.get(token);

      if (provider === undefined) {
        throw new ProviderMissingError(
          `Provider ${tokenName(token)} is missing from the compiled graph.`,
          { token: tokenName(token) },
        );
      }

      const scope = getProviderScope(provider);
      if (scope !== "singleton") {
        continue;
      }

      if (provider.kind === "alias") {
        this.#singletonValues.set(provider.token, this.#singletonValues.get(provider.useExisting));
        continue;
      }

      const dependencies: unknown[] = [];
      for (const depToken of getDependencies(provider)) {
        dependencies.push(this.#singletonValues.get(depToken));
      }

      const value = await this.#construct(provider, dependencies);
      this.#singletonValues.set(provider.token, value);

      if (provider.dispose !== undefined) {
        resources.register({
          dispose: async (signal) => {
            await provider.dispose?.(value, signal);
          },
          name: `provider:${tokenName(provider.token)}`,
        });
      }

      if (provider.initialize !== undefined) {
        await provider.initialize(value);
      }
    }

    this.#initialized = true;
  }

  has(token: ProviderToken): boolean {
    return this.#definitions.has(token);
  }

  get<T>(token: ProviderToken<T>): T {
    if (this.#initialized && this.#singletonValues.has(token)) {
      return this.#singletonValues.get(token) as T;
    }

    if (!this.#initialized) {
      throw new ProviderMissingError(
        `Provider ${tokenName(token)} cannot be resolved before initialization completes.`,
        { token: tokenName(token) },
      );
    }

    const provider = this.#definitions.get(token);
    if (provider === undefined) {
      throw new ProviderMissingError(`Provider ${tokenName(token)} is not registered.`, {
        token: tokenName(token),
      });
    }

    const scope = getProviderScope(provider);
    if (scope === "request") {
      throw new ProviderScopeError(
        `Cannot resolve request-scoped provider "${tokenName(token)}" from the application container. Use a request scope container.`,
        { requestToken: tokenName(token) },
      );
    }

    if (scope === "singleton") {
      return this.#singletonValues.get(token) as T;
    }

    return this.#resolveTransient(provider, (t) => this.get(t)) as T;
  }

  createRequestScope(): RequestScopeContainer {
    const requestValues = new Map<ProviderToken, unknown>();
    const disposers: Array<(signal: AbortSignal) => Promise<void> | void> = [];
    let disposed = false;

    const requestScope: RequestScopeContainer = {
      dispose: async (signal = new AbortController().signal) => {
        if (disposed) {
          return;
        }
        disposed = true;

        for (let index = disposers.length - 1; index >= 0; index -= 1) {
          const disposer = disposers[index];
          if (disposer !== undefined) {
            await disposer(signal);
          }
        }
        requestValues.clear();
      },

      get: <T>(token: ProviderToken<T>): T => {
        if (disposed) {
          throw new ProviderMissingError(
            `Cannot resolve provider "${tokenName(token)}" from a disposed request scope.`,
            { token: tokenName(token) },
          );
        }

        const provider = this.#definitions.get(token);
        if (provider === undefined) {
          throw new ProviderMissingError(`Provider ${tokenName(token)} is not registered.`, {
            token: tokenName(token),
          });
        }

        const scope = getProviderScope(provider);
        if (scope === "singleton") {
          return this.get(token);
        }

        if (scope === "request") {
          if (requestValues.has(token)) {
            return requestValues.get(token) as T;
          }

          if (provider.kind === "alias") {
            const resolved = requestScope.get(provider.useExisting);
            requestValues.set(token, resolved);
            return resolved as T;
          }

          const dependencies = getDependencies(provider).map((dep: ProviderToken) =>
            requestScope.get(dep),
          );
          const value = this.#constructSyncOrPromise(provider, dependencies);
          requestValues.set(token, value);

          if (provider.dispose !== undefined) {
            disposers.push(async (signal) => {
              await provider.dispose?.(value, signal);
            });
          }

          return value as T;
        }

        return this.#resolveTransient(provider, (t) => requestScope.get(t)) as T;
      },

      has: (token: ProviderToken): boolean => {
        return this.has(token);
      },
    };

    return requestScope;
  }

  #construct(provider: ConcreteProvider, dependencies: readonly unknown[]): unknown {
    if (provider.kind === "value") {
      return provider.useValue;
    }

    if (provider.kind === "factory") {
      return Reflect.apply(provider.factory, undefined, dependencies);
    }

    return Reflect.construct(provider.useClass, dependencies);
  }

  #constructSyncOrPromise(provider: ConcreteProvider, dependencies: readonly unknown[]): unknown {
    if (provider.kind === "value") {
      return provider.useValue;
    }

    if (provider.kind === "factory") {
      return Reflect.apply(provider.factory, undefined, dependencies);
    }

    return Reflect.construct(provider.useClass, dependencies);
  }

  #resolveTransient(
    provider: ProviderDefinition,
    resolver: (token: ProviderToken) => unknown,
  ): unknown {
    if (provider.kind === "alias") {
      return resolver(provider.useExisting);
    }

    const dependencies = getDependencies(provider).map(resolver);
    return this.#constructSyncOrPromise(provider, dependencies);
  }
}

export interface GraphBuilderOptions {
  readonly features?: readonly FeatureDefinition[] | undefined;
  readonly overrides?: readonly ApplicationOverride[] | undefined;
  readonly providers?: readonly (ClassConstructor | ProviderDefinition)[] | undefined;
}

export class ProviderGraphBuilder {
  readonly #definitions = new Map<ProviderToken, ProviderDefinition>();
  readonly #ownerFeature = new Map<ProviderToken, string>();
  readonly #features = new Map<string, FeatureDefinition>();

  build(options: GraphBuilderOptions = {}): {
    features: readonly FeatureDefinition[];
    graph: CompiledProviderGraph;
  } {
    const rawFeatures = options.features ?? [];
    const overrides = options.overrides ?? [];
    const rootProviders = options.providers ?? [];

    const disabledFeatures = new Set<string>();
    const featureReplacements = new Map<string, FeatureDefinition>();
    const providerOverrides = new Map<ProviderToken, ProviderDefinition>();

    for (const override of overrides) {
      if (override.action === "disable") {
        disabledFeatures.add(override.feature);
      } else if ("feature" in override) {
        featureReplacements.set(override.feature, override.with);
      } else if ("token" in override) {
        if ("useValue" in override) {
          providerOverrides.set(
            override.token,
            Object.freeze({
              kind: "value",
              token: override.token,
              useValue: override.useValue,
            }),
          );
        } else if ("useClass" in override) {
          providerOverrides.set(
            override.token,
            Object.freeze({
              inject: Object.freeze([...(override.inject ?? [])]),
              kind: "class",
              scope: override.scope ?? "singleton",
              token: override.token,
              useClass: override.useClass,
            }),
          );
        } else if ("factory" in override) {
          providerOverrides.set(
            override.token,
            Object.freeze({
              factory: override.factory,
              inject: Object.freeze([...(override.inject ?? [])]),
              kind: "factory",
              scope: override.scope ?? "singleton",
              token: override.token,
            }),
          );
        }
      }
    }

    const activeFeatures: FeatureDefinition[] = [];
    for (const f of rawFeatures) {
      if (disabledFeatures.has(f.name)) {
        continue;
      }

      const resolved = featureReplacements.get(f.name) ?? f;
      if (this.#features.has(resolved.name)) {
        throw new FeatureDuplicateError(`Feature "${resolved.name}" is already registered.`, {
          feature: resolved.name,
        });
      }

      this.#features.set(resolved.name, resolved);
      activeFeatures.push(resolved);
    }

    this.#validateFeatureGraph();

    for (const item of rootProviders) {
      const normalized = normalizeProvider(item);
      this.#registerProvider(normalized, undefined, providerOverrides);
    }

    for (const feature of activeFeatures) {
      for (const item of feature.providers ?? []) {
        const normalized = normalizeProvider(item);
        this.#registerProvider(normalized, feature.name, providerOverrides);
      }

      for (const ctrl of feature.controllers ?? []) {
        if (isClassConstructorCandidate(ctrl) && !this.#definitions.has(ctrl)) {
          this.#registerProvider(normalizeProvider(ctrl), feature.name, providerOverrides);
        }
      }

      const routesConfig: unknown = feature.routes;
      if (
        typeof routesConfig === "object" &&
        routesConfig !== null &&
        "controller" in routesConfig &&
        isClassConstructorCandidate(routesConfig.controller) &&
        !this.#definitions.has(routesConfig.controller)
      ) {
        this.#registerProvider(
          normalizeProvider(routesConfig.controller),
          feature.name,
          providerOverrides,
        );
      }
    }

    for (const [token, overrideDef] of providerOverrides) {
      const existing = this.#definitions.get(token);
      if (existing !== undefined && existing.final === true) {
        throw new ProviderOverrideError(
          `Provider ${tokenName(token)} is marked final and cannot be overridden.`,
          { token: tokenName(token) },
        );
      }
      this.#definitions.set(token, overrideDef);
    }

    this.#validateFeatureVisibility();

    const order = this.#topologicalSortAndDetectCycles();
    this.#validateScopes(order);

    return {
      features: Object.freeze(activeFeatures),
      graph: new CompiledProviderGraph(new Map(this.#definitions), Object.freeze(order)),
    };
  }

  #registerProvider(
    provider: ProviderDefinition,
    featureName: string | undefined,
    overrides: Map<ProviderToken, ProviderDefinition>,
  ): void {
    if (this.#definitions.has(provider.token)) {
      throw new ProviderDuplicateError(
        `Provider ${tokenName(provider.token)} is already registered.`,
        { token: tokenName(provider.token) },
      );
    }

    const effective = overrides.get(provider.token) ?? provider;
    if (provider.final === true && overrides.has(provider.token)) {
      throw new ProviderOverrideError(
        `Provider ${tokenName(provider.token)} is marked final and cannot be overridden.`,
        { token: tokenName(provider.token) },
      );
    }

    this.#definitions.set(provider.token, effective);
    if (featureName !== undefined) {
      this.#ownerFeature.set(provider.token, featureName);
    }
  }

  #validateFeatureGraph(): void {
    const visited = new Set<string>();
    const active = new Set<string>();
    const path: string[] = [];

    const visit = (name: string): void => {
      if (visited.has(name)) {
        return;
      }

      const feature = this.#features.get(name);
      if (feature === undefined) {
        return;
      }

      if (active.has(name)) {
        const cycleStart = path.indexOf(name);
        const cycle = [...path.slice(cycleStart), name].join(" -> ");
        throw new FeatureCycleError(`Circular feature dependency detected: ${cycle}.`, {
          path: cycle,
        });
      }

      active.add(name);
      path.push(name);

      for (const dep of feature.dependencies ?? []) {
        visit(dep.name);
      }

      path.pop();
      active.delete(name);
      visited.add(name);
    };

    for (const name of this.#features.keys()) {
      visit(name);
    }
  }

  #validateFeatureVisibility(): void {
    for (const [token, provider] of this.#definitions.entries()) {
      const consumerFeatureName = this.#ownerFeature.get(token);
      if (consumerFeatureName === undefined) {
        continue;
      }

      const consumerFeature = this.#features.get(consumerFeatureName);
      if (consumerFeature === undefined) {
        continue;
      }

      const declaredDependencies = new Set((consumerFeature.dependencies ?? []).map((d) => d.name));

      for (const depToken of getDependencies(provider)) {
        const ownerName = this.#ownerFeature.get(depToken);
        if (ownerName === undefined || ownerName === consumerFeatureName) {
          continue;
        }

        const ownerFeature = this.#features.get(ownerName);
        if (ownerFeature === undefined) {
          continue;
        }

        const isExported = (ownerFeature.exports ?? []).includes(depToken);

        if (ownerFeature.global === true) {
          if (!isExported) {
            throw new FeatureVisibilityError(
              `Token "${tokenName(depToken)}" is private to global feature "${ownerName}" and cannot be consumed by feature "${consumerFeatureName}".`,
              {
                feature: consumerFeatureName,
                targetFeature: ownerName,
                token: tokenName(depToken),
              },
            );
          }
          continue;
        }

        if (!declaredDependencies.has(ownerName)) {
          throw new FeatureVisibilityError(
            `Feature "${consumerFeatureName}" depends on token "${tokenName(depToken)}" from feature "${ownerName}", but does not declare "${ownerName}" in dependencies.`,
            {
              feature: consumerFeatureName,
              targetFeature: ownerName,
              token: tokenName(depToken),
            },
          );
        }

        if (!isExported) {
          throw new FeatureVisibilityError(
            `Token "${tokenName(depToken)}" is private to feature "${ownerName}" and cannot be consumed by feature "${consumerFeatureName}".`,
            {
              feature: consumerFeatureName,
              targetFeature: ownerName,
              token: tokenName(depToken),
            },
          );
        }
      }
    }
  }

  #topologicalSortAndDetectCycles(): ProviderToken[] {
    const order: ProviderToken[] = [];
    const completed = new Set<ProviderToken>();
    const active = new Set<ProviderToken>();
    const path: ProviderToken[] = [];

    const visit = (token: ProviderToken): void => {
      if (completed.has(token)) {
        return;
      }

      const provider = this.#definitions.get(token);
      if (provider === undefined) {
        const dependencyPath = [...path, token].map(tokenName).join(" -> ");
        throw new ProviderMissingError(`Provider dependency is missing: ${dependencyPath}.`, {
          path: dependencyPath,
          token: tokenName(token),
        });
      }

      if (active.has(token)) {
        const cycleStart = path.indexOf(token);
        const cycle = [...path.slice(cycleStart), token].map(tokenName).join(" -> ");
        throw new ProviderCycleError(`Circular provider dependency detected: ${cycle}.`, {
          path: cycle,
          token: tokenName(token),
        });
      }

      active.add(token);
      path.push(token);

      for (const dep of getDependencies(provider)) {
        visit(dep);
      }

      path.pop();
      active.delete(token);
      completed.add(token);
      order.push(token);
    };

    for (const token of this.#definitions.keys()) {
      visit(token);
    }

    return order;
  }

  #validateScopes(order: readonly ProviderToken[]): void {
    const reachableScopes = new Map<ProviderToken, Set<ProviderScope>>();

    for (const token of order) {
      const provider = this.#definitions.get(token);
      if (provider === undefined) {
        continue;
      }
      const providerScope = getProviderScope(provider);
      const scopes = new Set<ProviderScope>([providerScope]);

      for (const dep of getDependencies(provider)) {
        const depScopes = reachableScopes.get(dep);
        if (depScopes !== undefined) {
          for (const s of depScopes) {
            scopes.add(s);
          }
        }
      }

      if (providerScope === "singleton" && scopes.has("request")) {
        throw new ProviderScopeError(
          `Singleton provider "${tokenName(token)}" cannot depend on request-scoped provider (scope violation).`,
          { singletonToken: tokenName(token) },
        );
      }

      reachableScopes.set(token, scopes);
    }
  }
}
