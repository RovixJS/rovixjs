import {
  AuthGuard,
  AuthService,
  AUTH_CONTEXT_TOKEN,
  AUTH_SERVICE_TOKEN,
  AUTH_STRATEGY_TOKEN,
  createRequestAuthContext,
  type CredentialExtractor,
} from "@rovixjs/auth";
import {
  defineFeature,
  defineProvider,
  type FeatureDefinition,
  type ProviderDefinition,
  type ProviderToken,
} from "@rovixjs/core";

import { createSessionStrategy } from "./middleware.js";
import { SessionService, type SessionServiceOptions } from "./session.js";
import { SESSION_SERVICE_TOKEN, SESSION_STORE_TOKEN } from "./tokens.js";

import type { SessionStore } from "./store.js";

export interface SessionAuthFeatureOptions<TData = Readonly<Record<string, unknown>>> {
  readonly extractor?: CredentialExtractor | undefined;
  readonly global?: boolean | undefined;
  readonly name?: string | undefined;
  readonly session: SessionService<TData> | SessionServiceOptions<TData>;
}

/**
 * Create a RovixJS feature registering {@link SessionService}, {@link SessionStore},
 * session {@link AuthStrategy}, {@link AuthService}, {@link AuthGuard}, and
 * request-scoped {@link AUTH_CONTEXT_TOKEN}.
 */
export function createSessionAuthFeature<TData = Readonly<Record<string, unknown>>>(
  options: SessionAuthFeatureOptions<TData>,
): FeatureDefinition {
  const sessionService =
    options.session instanceof SessionService
      ? options.session
      : new SessionService<TData>(options.session);

  const strategy = createSessionStrategy(sessionService, {
    ...(options.extractor !== undefined ? { extractor: options.extractor } : {}),
  });
  const authService = new AuthService(strategy);

  const providers: ProviderDefinition[] = [
    defineProvider({
      provide: SESSION_SERVICE_TOKEN,
      scope: "singleton",
      useValue: sessionService as SessionService,
    }),
    defineProvider({
      provide: SessionService,
      scope: "singleton",
      useValue: sessionService,
    }),
    defineProvider({
      provide: AUTH_STRATEGY_TOKEN,
      scope: "singleton",
      useValue: strategy,
    }),
    defineProvider({
      provide: AUTH_SERVICE_TOKEN,
      scope: "singleton",
      useValue: authService,
    }),
    defineProvider({
      provide: AuthService,
      scope: "singleton",
      useValue: authService,
    }),
    defineProvider({
      provide: AuthGuard,
      scope: "singleton",
      useValue: new AuthGuard(authService),
    }),
    defineProvider({
      factory: () => createRequestAuthContext(),
      provide: AUTH_CONTEXT_TOKEN,
      scope: "request",
    }),
  ];

  const exportsList: ProviderToken[] = [
    SESSION_SERVICE_TOKEN,
    SessionService,
    AUTH_STRATEGY_TOKEN,
    AUTH_SERVICE_TOKEN,
    AuthService,
    AuthGuard,
    AUTH_CONTEXT_TOKEN,
  ];

  let storeToDispose: SessionStore<TData> | undefined;
  if (!(options.session instanceof SessionService)) {
    storeToDispose = options.session.store;
    providers.push(
      defineProvider({
        provide: SESSION_STORE_TOKEN,
        scope: "singleton",
        useValue: options.session.store as SessionStore,
      }),
    );
    exportsList.push(SESSION_STORE_TOKEN);
  }

  return defineFeature({
    dispose: async () => {
      if (storeToDispose?.dispose !== undefined) {
        await storeToDispose.dispose();
      }
    },
    exports: exportsList,
    global: options.global ?? true,
    name: options.name ?? "auth-session",
    providers,
  });
}
