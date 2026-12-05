import { FeatureActionError } from "./errors.js";

import type { Container } from "./container.js";
import type { ProviderDefinition, ProviderScope } from "./providers.js";
import type { ClassConstructor, ProviderToken } from "./tokens.js";

export type FeatureControllerActionKeys<TController> = {
  [K in keyof TController & string]: TController[K] extends (
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    context: any,
  ) => unknown
    ? K
    : never;
}[keyof TController & string];

export type FeatureActionValue<TController> =
  | FeatureControllerActionKeys<TController>
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  | ((context: any) => unknown)
  | {
      readonly action: FeatureControllerActionKeys<TController>;
      readonly id?: string | undefined;
      readonly metadata?: Readonly<Record<string, unknown>> | undefined;
      readonly middleware?: readonly unknown[] | undefined;
      readonly schema?: unknown;
    }
  | {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      readonly handler: (context: any) => unknown;
      readonly id?: string | undefined;
      readonly metadata?: Readonly<Record<string, unknown>> | undefined;
      readonly middleware?: readonly unknown[] | undefined;
      readonly schema?: unknown;
    };

export type TypedFeatureRoutesRecord<TController, TRoutes extends Record<string, unknown>> = {
  readonly [K in keyof TRoutes]: TRoutes[K] extends string
    ? [TController] extends [never]
      ? never
      : FeatureControllerActionKeys<TController>
    : TRoutes[K] extends { readonly action: unknown }
      ? [TController] extends [never]
        ? never
        : {
            readonly action: FeatureControllerActionKeys<TController>;
            readonly id?: string | undefined;
            readonly metadata?: Readonly<Record<string, unknown>> | undefined;
            readonly middleware?: readonly unknown[] | undefined;
            readonly schema?: unknown;
          }
      : FeatureActionValue<TController>;
};

export type FeatureRoutesMap<
  TController extends object = object,
  TRoutes extends Record<string, unknown> = Record<string, unknown>,
> = {
  readonly controller?: ClassConstructor<TController>;
  readonly prefix?: string;
  readonly routes: TypedFeatureRoutesRecord<TController, TRoutes>;
};

export type FeatureRoutesDefinition<TRoutes = unknown> =
  FeatureRoutesMap | ((routes: TRoutes, container: Container) => void);

export interface FeatureDefinition<TContext = unknown, TRoutes = never> {
  readonly context?: (container: Container) => TContext;
  readonly controllers?: readonly unknown[] | undefined;
  readonly dependencies?: readonly FeatureDefinition[];
  readonly dispose?: (container: Container, signal: AbortSignal) => Promise<void> | void;
  readonly exports?: readonly ProviderToken[];
  readonly global?: boolean;
  readonly initialize?: (container: Container) => Promise<void> | void;
  readonly middleware?: readonly unknown[];
  readonly name: string;
  readonly providers?: readonly (ClassConstructor | ProviderDefinition)[];
  readonly routes?: FeatureRoutesDefinition<TRoutes>;
}

export type FeatureHandlerContext<TContext, TRoot = Record<string, unknown>> = TRoot & {
  readonly context: TContext;
};

export interface CompiledFeatureRoute {
  readonly action?: string;
  readonly controller?: ClassConstructor;
  readonly feature: string;
  readonly handler: (context: unknown) => unknown;
  readonly id?: string;
  readonly metadata?: Readonly<Record<string, unknown>>;
  readonly method: string;
  readonly middleware: readonly unknown[];
  readonly path: string;
  readonly schema?: unknown;
}

export type FeatureOverride =
  | { readonly action: "disable"; readonly feature: string }
  | { readonly action: "replace"; readonly feature: string; readonly with: FeatureDefinition };

export type ProviderOverride<T = unknown> =
  | {
      readonly action: "replace";
      readonly inject?: readonly ProviderToken[];
      readonly scope?: ProviderScope;
      readonly token: ProviderToken<T>;
      readonly useClass: ClassConstructor<T>;
    }
  | {
      readonly action: "replace";
      readonly factory: (...dependencies: readonly unknown[]) => Promise<T> | T;
      readonly inject?: readonly ProviderToken[];
      readonly scope?: ProviderScope;
      readonly token: ProviderToken<T>;
    }
  | { readonly action: "replace"; readonly token: ProviderToken<T>; readonly useValue: T };

export type ApplicationOverride = FeatureOverride | ProviderOverride;

export function defineFeature<
  TContext = unknown,
  TController extends object = object,
  TRoutes extends Record<string, unknown> = Record<string, unknown>,
>(
  definition: Omit<FeatureDefinition<TContext>, "routes"> & {
    readonly routes: {
      readonly controller: ClassConstructor<TController>;
      readonly prefix?: string;
      readonly routes: TypedFeatureRoutesRecord<TController, TRoutes>;
    };
  },
): FeatureDefinition<TContext>;
export function defineFeature<
  TContext = unknown,
  TRoutes = unknown,
  TRouteMap extends Record<string, unknown> = Record<string, unknown>,
>(
  definition: Omit<FeatureDefinition<TContext, TRoutes>, "routes"> & {
    readonly routes?:
      | {
          readonly controller?: undefined;
          readonly prefix?: string;
          readonly routes: TypedFeatureRoutesRecord<never, TRouteMap>;
        }
      | ((routes: TRoutes, container: Container) => void)
      | undefined;
  },
): FeatureDefinition<TContext, TRoutes>;
export function defineFeature<TContext = unknown, TRoutes = unknown>(
  definition: Omit<FeatureDefinition<TContext, TRoutes>, "routes"> & {
    readonly routes?:
      | FeatureRoutesDefinition<TRoutes>
      | {
          readonly controller?: ClassConstructor | undefined;
          readonly prefix?: string;
          readonly routes: Readonly<Record<string, unknown>>;
        }
      | undefined;
  },
): FeatureDefinition<TContext, TRoutes> {
  if (typeof definition.name !== "string" || definition.name.trim().length === 0) {
    throw new TypeError("Feature name must be a non-empty string.");
  }

  return Object.freeze({
    ...definition,
    ...(definition.controllers === undefined
      ? {}
      : { controllers: Object.freeze([...definition.controllers]) }),
    get dependencies() {
      return Object.freeze([...(definition.dependencies ?? [])]);
    },
    exports: Object.freeze([...(definition.exports ?? [])]),
    middleware: Object.freeze([...(definition.middleware ?? [])]),
    providers: Object.freeze([...(definition.providers ?? [])]),
  }) as FeatureDefinition<TContext, TRoutes>;
}

function normalizeRoutePath(prefix: string | undefined, subpath: string): string {
  const cleanPrefix = (prefix ?? "").trim().replace(/\/+$/, "");
  const cleanSubpath = subpath.trim().replace(/^\/+/, "");

  if (cleanPrefix.length === 0) {
    return `/${cleanSubpath}`;
  }

  if (cleanSubpath.length === 0) {
    return cleanPrefix.startsWith("/") ? cleanPrefix : `/${cleanPrefix}`;
  }

  const base = cleanPrefix.startsWith("/") ? cleanPrefix : `/${cleanPrefix}`;
  return `${base}/${cleanSubpath}`;
}

export function compileFeatureRoutes(
  features: readonly FeatureDefinition[],
  container: Container,
): readonly CompiledFeatureRoute[] {
  const compiledRoutes: CompiledFeatureRoute[] = [];

  for (const feature of features) {
    if (feature.routes === undefined || typeof feature.routes === "function") {
      continue;
    }

    const routeMap = feature.routes;
    const prefix = routeMap.prefix;
    const controllerClass = routeMap.controller;
    const featureMiddleware = feature.middleware ?? [];

    const featureContext = feature.context === undefined ? undefined : feature.context(container);

    let controllerInstance: unknown;
    if (controllerClass !== undefined) {
      controllerInstance = container.get(controllerClass);
    }

    for (const [routeKey, routeValue] of Object.entries(routeMap.routes)) {
      const match = /^([A-Za-z]+)\s+(\S+)$/.exec(routeKey.trim());
      if (match === null) {
        throw new TypeError(
          `Invalid route definition "${routeKey}" in feature "${feature.name}". Expected format: "METHOD /path".`,
        );
      }

      const method = (match[1] ?? "GET").toUpperCase();
      const rawSubpath = match[2] ?? "/";
      const fullPath = normalizeRoutePath(prefix, rawSubpath);

      let action: string | undefined;
      let rawHandler: unknown;
      let routeMiddleware: readonly unknown[] = [];
      let routeId: string | undefined;
      let routeMetadata: Readonly<Record<string, unknown>> | undefined;
      let routeSchema: unknown;

      const rawRouteValue: unknown = routeValue;
      if (typeof rawRouteValue === "function") {
        rawHandler = rawRouteValue;
      } else if (typeof rawRouteValue === "string") {
        action = rawRouteValue;
      } else if (typeof rawRouteValue === "object" && rawRouteValue !== null) {
        const item = rawRouteValue as {
          action?: string;
          handler?: unknown;
          id?: string;
          metadata?: Readonly<Record<string, unknown>>;
          middleware?: unknown;
          schema?: unknown;
        };
        rawHandler = item.handler;
        action = item.action;
        routeId = item.id;
        routeMetadata = item.metadata;
        routeSchema = item.schema;
        if (Array.isArray(item.middleware)) {
          routeMiddleware = item.middleware;
        }
      }

      const allMiddleware = Object.freeze([...featureMiddleware, ...routeMiddleware]);

      if (controllerClass !== undefined && action !== undefined) {
        const targetMethod = (controllerInstance as Record<string, unknown>)[action];
        if (typeof targetMethod !== "function") {
          throw new FeatureActionError(
            `Controller ${controllerClass.name} does not have a method named "${action}".`,
            { action, controller: controllerClass.name },
          );
        }

        const boundHandler = (context: unknown) =>
          (targetMethod as (ctx: unknown) => unknown).call(controllerInstance, context);

        compiledRoutes.push(
          Object.freeze({
            action,
            controller: controllerClass,
            feature: feature.name,
            handler: boundHandler,
            ...(routeId !== undefined ? { id: routeId } : {}),
            ...(routeMetadata !== undefined ? { metadata: routeMetadata } : {}),
            method,
            middleware: allMiddleware,
            path: fullPath,
            ...(routeSchema !== undefined ? { schema: routeSchema } : {}),
          }),
        );
      } else if (typeof rawHandler === "function") {
        const fn = rawHandler as (ctx: unknown) => unknown;
        const boundHandler = (context: unknown) => {
          if (featureContext === undefined) {
            return fn(context);
          }

          const base = typeof context === "object" && context !== null ? context : {};
          const handlerContext: unknown = Object.assign(
            Object.create(base),
            { context: featureContext },
            featureContext as object,
          );

          return fn(handlerContext);
        };

        compiledRoutes.push(
          Object.freeze({
            feature: feature.name,
            handler: boundHandler,
            ...(routeId !== undefined ? { id: routeId } : {}),
            ...(routeMetadata !== undefined ? { metadata: routeMetadata } : {}),
            method,
            middleware: allMiddleware,
            path: fullPath,
            ...(routeSchema !== undefined ? { schema: routeSchema } : {}),
          }),
        );
      } else {
        throw new TypeError(
          `Route "${routeKey}" in feature "${feature.name}" must provide either a handler function or a controller action.`,
        );
      }
    }
  }

  return Object.freeze(compiledRoutes);
}
