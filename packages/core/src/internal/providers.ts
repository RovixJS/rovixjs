import { RovixError } from "../errors.js";

import type { ResourceManager } from "../resource-manager.js";

export type InternalProviderToken<T = unknown> =
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (new (...arguments_: any[]) => T) | string | symbol;

type InternalProviderOwnership = "container" | "external";

interface InternalProviderLifecycle<T> {
  dispose?(value: T, signal: AbortSignal): Promise<void> | void;
  initialize?(value: T): Promise<void> | void;
  readonly ownership?: InternalProviderOwnership;
}

interface InternalProviderBase<T> extends InternalProviderLifecycle<T> {
  readonly dependencies?: readonly InternalProviderToken[];
  readonly token: InternalProviderToken<T>;
}

export interface InternalValueProvider<T = unknown> extends InternalProviderBase<T> {
  readonly kind: "value";
  readonly value: T;
}

export interface InternalFactoryProvider<T = unknown> extends InternalProviderBase<T> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  readonly factory: (...dependencies: any[]) => Promise<T> | T;
  readonly kind: "factory";
}

export interface InternalClassProvider<T = unknown> extends InternalProviderBase<T> {
  readonly kind: "class";
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  readonly useClass: new (...dependencies: any[]) => T;
}

export interface InternalAliasProvider<T = unknown> {
  readonly kind: "alias";
  readonly target: InternalProviderToken<T>;
  readonly token: InternalProviderToken<T>;
}

export type InternalProviderDefinition<T = unknown> =
  | InternalAliasProvider<T>
  | InternalClassProvider<T>
  | InternalFactoryProvider<T>
  | InternalValueProvider<T>;

type ConcreteProvider = Exclude<InternalProviderDefinition, InternalAliasProvider>;

export class InternalProviderError extends RovixError {
  constructor(code: string, message: string, context: Readonly<Record<string, string>>) {
    super(code, message, { category: "provider", context });
  }
}

function tokenName(token: InternalProviderToken): string {
  if (typeof token === "string") {
    return token;
  }

  if (typeof token === "symbol") {
    return token.description === undefined ? "Symbol()" : `Symbol(${token.description})`;
  }

  return token.name || "<anonymous class>";
}

function dependenciesOf(provider: InternalProviderDefinition): readonly InternalProviderToken[] {
  return provider.kind === "alias" ? [provider.target] : (provider.dependencies ?? []);
}

export class CompiledProviderGraph {
  readonly #definitions: ReadonlyMap<InternalProviderToken, InternalProviderDefinition>;
  readonly #order: readonly InternalProviderToken[];
  readonly #values = new Map<InternalProviderToken, unknown>();
  #initialized = false;

  constructor(
    definitions: ReadonlyMap<InternalProviderToken, InternalProviderDefinition>,
    order: readonly InternalProviderToken[],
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
        throw new InternalProviderError(
          "ROVIX_CORE_PROVIDER_MISSING",
          `Provider ${tokenName(token)} is missing from the compiled graph.`,
          { token: tokenName(token) },
        );
      }

      if (provider.kind === "alias") {
        this.#values.set(provider.token, this.#values.get(provider.target));
        continue;
      }

      const dependencies = (provider.dependencies ?? []).map((dependency) =>
        this.#values.get(dependency),
      );
      const value = await this.#construct(provider, dependencies);
      this.#values.set(provider.token, value);

      const ownership =
        provider.ownership ?? (provider.kind === "value" ? "external" : "container");

      if (ownership === "container" && provider.dispose !== undefined) {
        resources.register({
          dispose: (signal) => provider.dispose?.(value, signal),
          name: `provider:${tokenName(provider.token)}`,
        });
      }

      await provider.initialize?.(value);
    }

    this.#initialized = true;
  }

  get<T>(token: InternalProviderToken<T>): T {
    if (!this.#initialized) {
      throw new InternalProviderError(
        "ROVIX_CORE_PROVIDER_NOT_INITIALIZED",
        `Provider ${tokenName(token)} cannot be resolved before initialization completes.`,
        { token: tokenName(token) },
      );
    }

    if (!this.#values.has(token)) {
      throw new InternalProviderError(
        "ROVIX_CORE_PROVIDER_MISSING",
        `Provider ${tokenName(token)} is not registered.`,
        { token: tokenName(token) },
      );
    }

    return this.#values.get(token) as T;
  }

  #construct(provider: ConcreteProvider, dependencies: readonly unknown[]): unknown {
    if (provider.kind === "value") {
      return provider.value;
    }

    if (provider.kind === "factory") {
      return Reflect.apply(provider.factory, undefined, dependencies);
    }

    return Reflect.construct(provider.useClass, dependencies);
  }
}

export class InternalProviderRegistry {
  readonly #definitions = new Map<InternalProviderToken, InternalProviderDefinition>();
  #closed = false;

  register(provider: InternalProviderDefinition): void {
    if (this.#closed) {
      throw new InternalProviderError(
        "ROVIX_CORE_PROVIDER_REGISTRATION_CLOSED",
        "Provider registration is closed after graph compilation begins.",
        { token: tokenName(provider.token) },
      );
    }

    if (this.#definitions.has(provider.token)) {
      throw new InternalProviderError(
        "ROVIX_CORE_PROVIDER_DUPLICATE",
        `Provider ${tokenName(provider.token)} is already registered.`,
        { token: tokenName(provider.token) },
      );
    }

    this.#definitions.set(provider.token, Object.freeze({ ...provider }));
  }

  compile(): CompiledProviderGraph {
    this.#closed = true;
    const order: InternalProviderToken[] = [];
    const completed = new Set<InternalProviderToken>();
    const active = new Set<InternalProviderToken>();
    const path: InternalProviderToken[] = [];

    const visit = (token: InternalProviderToken): void => {
      if (completed.has(token)) {
        return;
      }

      const provider = this.#definitions.get(token);

      if (provider === undefined) {
        const dependencyPath = [...path, token].map(tokenName).join(" -> ");
        throw new InternalProviderError(
          "ROVIX_CORE_PROVIDER_MISSING",
          `Provider dependency is missing: ${dependencyPath}.`,
          { path: dependencyPath, token: tokenName(token) },
        );
      }

      if (active.has(token)) {
        const cycleStart = path.indexOf(token);
        const cycle = [...path.slice(cycleStart), token].map(tokenName).join(" -> ");
        throw new InternalProviderError(
          "ROVIX_CORE_PROVIDER_CYCLE",
          `Circular provider dependency detected: ${cycle}.`,
          { path: cycle, token: tokenName(token) },
        );
      }

      active.add(token);
      path.push(token);

      for (const dependency of dependenciesOf(provider)) {
        visit(dependency);
      }

      path.pop();
      active.delete(token);
      completed.add(token);
      order.push(token);
    };

    for (const token of this.#definitions.keys()) {
      visit(token);
    }

    return new CompiledProviderGraph(new Map(this.#definitions), Object.freeze(order));
  }
}
