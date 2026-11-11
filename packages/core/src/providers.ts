import type { ClassConstructor, ProviderToken } from "./tokens.js";

export type ProviderScope = "singleton" | "transient" | "request";

export interface ProviderLifecycle<T> {
  readonly dispose?: (instance: T, signal: AbortSignal) => Promise<void> | void;
  readonly initialize?: (instance: T) => Promise<void> | void;
}

export interface ProviderBase<T> extends ProviderLifecycle<T> {
  readonly final?: boolean;
  readonly inject?: readonly ProviderToken[];
  readonly scope?: ProviderScope;
  readonly token: ProviderToken<T>;
}

export interface ValueProvider<T = unknown> extends ProviderLifecycle<T> {
  readonly final?: boolean;
  readonly kind: "value";
  readonly token: ProviderToken<T>;
  readonly useValue: T;
}

export interface FactoryProvider<T = unknown> extends ProviderBase<T> {
  readonly factory: (...dependencies: readonly unknown[]) => Promise<T> | T;
  readonly kind: "factory";
}

export interface ClassProvider<T = unknown> extends ProviderBase<T> {
  readonly kind: "class";
  readonly useClass: ClassConstructor<T>;
}

export interface AliasProvider<T = unknown> {
  readonly final?: boolean;
  readonly kind: "alias";
  readonly token: ProviderToken<T>;
  readonly useExisting: ProviderToken<T>;
}

export type ProviderDefinition<T = unknown> =
  AliasProvider<T> | ClassProvider<T> | FactoryProvider<T> | ValueProvider<T>;

export interface DefineValueProviderOptions<T> extends ProviderLifecycle<T> {
  readonly final?: boolean;
  readonly provide: ProviderToken<T>;
  readonly useValue: T;
}

export interface DefineFactoryProviderOptions<T> extends ProviderLifecycle<T> {
  readonly factory: (...dependencies: readonly unknown[]) => Promise<T> | T;
  readonly final?: boolean;
  readonly inject?: readonly ProviderToken[];
  readonly provide: ProviderToken<T>;
  readonly scope?: ProviderScope;
}

export interface DefineClassProviderOptions<T> extends ProviderLifecycle<T> {
  readonly final?: boolean;
  readonly inject?: readonly ProviderToken[];
  readonly provide: ProviderToken<T>;
  readonly scope?: ProviderScope;
  readonly useClass: ClassConstructor<T>;
}

export interface DefineAliasProviderOptions<T> {
  readonly final?: boolean;
  readonly provide: ProviderToken<T>;
  readonly useExisting: ProviderToken<T>;
}

export type DefineProviderOptions<T = unknown> =
  | DefineAliasProviderOptions<T>
  | DefineClassProviderOptions<T>
  | DefineFactoryProviderOptions<T>
  | DefineValueProviderOptions<T>;

export function defineProvider<T>(options: DefineProviderOptions<T>): ProviderDefinition<T> {
  if ("useValue" in options) {
    return Object.freeze({
      ...(options.dispose === undefined ? {} : { dispose: options.dispose }),
      ...(options.final === undefined ? {} : { final: options.final }),
      ...(options.initialize === undefined ? {} : { initialize: options.initialize }),
      kind: "value",
      token: options.provide,
      useValue: options.useValue,
    });
  }

  if ("useExisting" in options) {
    return Object.freeze({
      ...(options.final === undefined ? {} : { final: options.final }),
      kind: "alias",
      token: options.provide,
      useExisting: options.useExisting,
    });
  }

  if ("factory" in options) {
    return Object.freeze({
      ...(options.dispose === undefined ? {} : { dispose: options.dispose }),
      ...(options.final === undefined ? {} : { final: options.final }),
      ...(options.initialize === undefined ? {} : { initialize: options.initialize }),
      ...(options.inject === undefined ? {} : { inject: Object.freeze([...options.inject]) }),
      factory: options.factory,
      kind: "factory",
      scope: options.scope ?? "singleton",
      token: options.provide,
    });
  }

  if ("useClass" in options) {
    return Object.freeze({
      ...(options.dispose === undefined ? {} : { dispose: options.dispose }),
      ...(options.final === undefined ? {} : { final: options.final }),
      ...(options.initialize === undefined ? {} : { initialize: options.initialize }),
      ...(options.inject === undefined ? {} : { inject: Object.freeze([...options.inject]) }),
      kind: "class",
      scope: options.scope ?? "singleton",
      token: options.provide,
      useClass: options.useClass,
    });
  }

  throw new TypeError("Invalid provider definition options.");
}
