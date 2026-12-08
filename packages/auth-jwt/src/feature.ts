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

import { JwtAuthService, type JwtAuthOptions } from "./jwt.js";
import {
  RefreshTokenService,
  type RefreshTokenServiceOptions,
  type RefreshTokenStore,
} from "./refresh.js";
import { createJwtStrategy } from "./strategy.js";
import {
  JWT_AUTH_TOKEN,
  REFRESH_TOKEN_SERVICE_TOKEN,
  REFRESH_TOKEN_STORE_TOKEN,
} from "./tokens.js";

export interface JwtAuthFeatureOptions {
  readonly extractor?: CredentialExtractor | undefined;
  readonly global?: boolean | undefined;
  readonly jwt: JwtAuthService | JwtAuthOptions;
  readonly name?: string | undefined;
  readonly refresh?:
    | RefreshTokenService
    | RefreshTokenServiceOptions
    | {
        readonly store: RefreshTokenStore;
        readonly ttlMs?: number | undefined;
        readonly familyTtlMs?: number | undefined;
      }
    | undefined;
}

/**
 * Create a RovixJS feature registering {@link JwtAuthService}, JWT {@link AuthStrategy},
 * {@link AuthService}, {@link AuthGuard}, request-scoped {@link AUTH_CONTEXT_TOKEN},
 * and optional {@link RefreshTokenService}.
 */
export function createJwtAuthFeature(options: JwtAuthFeatureOptions): FeatureDefinition {
  const jwtService =
    options.jwt instanceof JwtAuthService ? options.jwt : new JwtAuthService(options.jwt);
  const strategy = createJwtStrategy(jwtService, {
    ...(options.extractor !== undefined ? { extractor: options.extractor } : {}),
  });
  const authService = new AuthService(strategy);

  const providers: ProviderDefinition[] = [
    defineProvider({
      provide: JWT_AUTH_TOKEN,
      scope: "singleton",
      useValue: jwtService,
    }),
    defineProvider({
      provide: JwtAuthService,
      scope: "singleton",
      useValue: jwtService,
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
    JWT_AUTH_TOKEN,
    JwtAuthService,
    AUTH_STRATEGY_TOKEN,
    AUTH_SERVICE_TOKEN,
    AuthService,
    AuthGuard,
    AUTH_CONTEXT_TOKEN,
  ];

  let refreshStoreToDispose: RefreshTokenStore | undefined;

  if (options.refresh !== undefined) {
    const refreshService =
      options.refresh instanceof RefreshTokenService
        ? options.refresh
        : new RefreshTokenService(options.refresh);

    if (!(options.refresh instanceof RefreshTokenService)) {
      refreshStoreToDispose = options.refresh.store;
      providers.push(
        defineProvider({
          provide: REFRESH_TOKEN_STORE_TOKEN,
          scope: "singleton",
          useValue: options.refresh.store,
        }),
      );
      exportsList.push(REFRESH_TOKEN_STORE_TOKEN);
    }

    providers.push(
      defineProvider({
        provide: REFRESH_TOKEN_SERVICE_TOKEN,
        scope: "singleton",
        useValue: refreshService,
      }),
      defineProvider({
        provide: RefreshTokenService,
        scope: "singleton",
        useValue: refreshService,
      }),
    );
    exportsList.push(REFRESH_TOKEN_SERVICE_TOKEN, RefreshTokenService);
  }

  return defineFeature({
    dispose: async () => {
      if (refreshStoreToDispose?.dispose !== undefined) {
        await refreshStoreToDispose.dispose();
      }
    },
    exports: exportsList,
    global: options.global ?? true,
    name: options.name ?? "auth-jwt",
    providers,
  });
}
