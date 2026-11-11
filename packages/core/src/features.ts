import { FeatureActionError } from "./errors.js";

import type { Container } from "./container.js";
import type { ProviderDefinition, ProviderScope } from "./providers.js";
import type { ClassConstructor, ProviderToken } from "./tokens.js";

export type FeatureRoutesMap = {
  readonly controller?: ClassConstructor;
  readonly prefix?: string;
  readonly routes: Readonly<Record<string, unknown>>;
};

export type FeatureRoutesDefinition = FeatureRoutesMap | ((routes: unknown) => void);

export interface FeatureDefinition<TContext = unknown> {
  readonly context?: (container: Container) => TContext;
  readonly dependencies?: readonly FeatureDefinition[];
  readonly dispose?: (container: Container, signal: AbortSignal) => Promise<void> | void;
  readonly exports?: readonly ProviderToken[];
  readonly global?: boolean;
  readonly initialize?: (container: Container) => Promise<void> | void;
  readonly middleware?: readonly unknown[];
  readonly name: string;
  readonly providers?: readonly (ClassConstructor | ProviderDefinition)[];
  readonly routes?: FeatureRoutesDefinition;
}

export type FeatureHandlerContext<TContext, TRoot = Record<string, unknown>> = TRoot & {
  readonly context: TContext;
};

export interface CompiledFeatureRoute {
  readonly action?: string;
  readonly controller?: ClassConstructor;
  readonly feature: string;
  readonly handler: (context: unknown) => unknown;
  readonly method: string;
  readonly middleware: readonly unknown[];
  readonly path: string;
}

export type FeatureOverride =
  | { readonly action: "disable"; readonly feature: string }
  | { readonly action: "replace"; readonly feature: string; readonly with: FeatureDefinition };

export type ProviderOverride =
  | {
      readonly action: "replace";
      readonly inject?: readonly ProviderToken[];
      readonly scope?: ProviderScope;
      readonly token: ProviderToken;
      readonly useClass: ClassConstructor;
    }
  | {
      readonly action: "replace";
      readonly factory: (...dependencies: readonly unknown[]) => unknown;
      readonly inject?: readonly ProviderToken[];
      readonly scope?: ProviderScope;
      readonly token: ProviderToken;
    }
  | { readonly action: "replace"; readonly token: ProviderToken; readonly useValue: unknown };

export type ApplicationOverride = FeatureOverride | ProviderOverride;

export function defineFeature<TContext = unknown>(
  definition: FeatureDefinition<TContext>,
): FeatureDefinition<TContext> {
  if (typeof definition.name !== "string" || definition.name.trim().length === 0) {
    throw new TypeError("Feature name must be a non-empty string.");
  }

  return Object.freeze({
    ...definition,
    get dependencies() {
      return Object.freeze([...(definition.dependencies ?? [])]);
    },
    exports: Object.freeze([...(definition.exports ?? [])]),
    middleware: Object.freeze([...(definition.middleware ?? [])]),
    providers: Object.freeze([...(definition.providers ?? [])]),
  });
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

      if (typeof routeValue === "function") {
        rawHandler = routeValue;
      } else if (typeof routeValue === "string") {
        action = routeValue;
      } else if (typeof routeValue === "object" && routeValue !== null) {
        const item = routeValue as {
          action?: string;
          handler?: unknown;
          middleware?: readonly unknown[];
        };
        rawHandler = item.handler;
        action = item.action;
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
            method,
            middleware: allMiddleware,
            path: fullPath,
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
            method,
            middleware: allMiddleware,
            path: fullPath,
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
