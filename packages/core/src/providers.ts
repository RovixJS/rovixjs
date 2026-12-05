import type { ClassConstructor, ProviderToken } from "./tokens.js";

export type ProviderScope = "singleton" | "transient" | "request";

export interface ProviderLifecycle<T> {
  dispose?(instance: T, signal: AbortSignal): unknown;
  initialize?(instance: T): unknown;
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

export type InferInjectedValues<TTokens extends readonly ProviderToken[]> = {
  [K in keyof TTokens]: TTokens[K] extends ProviderToken<infer V> ? V : unknown;
};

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

export interface DefineTypedFactoryProviderOptions<
  T,
  TTokens extends readonly ProviderToken[],
> extends ProviderLifecycle<T> {
  readonly factory: (...dependencies: InferInjectedValues<TTokens>) => Promise<T> | T;
  readonly final?: boolean;
  readonly inject?: TTokens;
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

export interface DefineTypedClassProviderOptions<
  T,
  TClass extends ClassConstructor<T>,
  TTokens extends readonly ProviderToken[],
> extends ProviderLifecycle<T> {
  readonly final?: boolean;
  readonly inject?: number extends TTokens["length"]
    ? TTokens
    : InferInjectedValues<TTokens> extends ConstructorParameters<TClass>
      ? TTokens
      : never;
  readonly provide: ProviderToken<T>;
  readonly scope?: ProviderScope;
  readonly useClass: TClass;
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

export function defineProvider<T>(options: DefineValueProviderOptions<T>): ValueProvider<T>;
export function defineProvider<T>(options: DefineAliasProviderOptions<T>): AliasProvider<T>;
export function defineProvider<T, const TTokens extends readonly ProviderToken[] = readonly []>(
  options: DefineTypedFactoryProviderOptions<T, TTokens>,
): FactoryProvider<T>;
export function defineProvider<
  T,
  TClass extends ClassConstructor<T> = ClassConstructor<T>,
  const TTokens extends readonly ProviderToken[] = readonly ProviderToken[],
>(options: DefineTypedClassProviderOptions<T, TClass, TTokens>): ClassProvider<T>;
export function defineProvider<T>(options: DefineProviderOptions<T>): ProviderDefinition<T>;
export function defineProvider<T>(options: DefineProviderOptions<T>): ProviderDefinition<T> {
  if ("useValue" in options) {
    return Object.freeze({
      ...(options.dispose === undefined
        ? {}
        : {
            dispose: (instance: T, signal: AbortSignal) => options.dispose?.(instance, signal),
          }),
      ...(options.final === undefined ? {} : { final: options.final }),
      ...(options.initialize === undefined
        ? {}
        : { initialize: (instance: T) => options.initialize?.(instance) }),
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
      ...(options.dispose === undefined
        ? {}
        : {
            dispose: (instance: T, signal: AbortSignal) => options.dispose?.(instance, signal),
          }),
      ...(options.final === undefined ? {} : { final: options.final }),
      ...(options.initialize === undefined
        ? {}
        : { initialize: (instance: T) => options.initialize?.(instance) }),
      ...(options.inject === undefined ? {} : { inject: Object.freeze([...options.inject]) }),
      factory: options.factory,
      kind: "factory",
      scope: options.scope ?? "singleton",
      token: options.provide,
    });
  }

  if ("useClass" in options) {
    return Object.freeze({
      ...(options.dispose === undefined
        ? {}
        : {
            dispose: (instance: T, signal: AbortSignal) => options.dispose?.(instance, signal),
          }),
      ...(options.final === undefined ? {} : { final: options.final }),
      ...(options.initialize === undefined
        ? {}
        : { initialize: (instance: T) => options.initialize?.(instance) }),
      ...(options.inject === undefined ? {} : { inject: Object.freeze([...options.inject]) }),
      kind: "class",
      scope: options.scope ?? "singleton",
      token: options.provide,
      useClass: options.useClass,
    });
  }

  throw new TypeError("Invalid provider definition options.");
}
