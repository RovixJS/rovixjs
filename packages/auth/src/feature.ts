import {
  defineFeature,
  defineProvider,
  type FeatureDefinition,
  type ProviderDefinition,
  type ProviderToken,
} from "@rovixjs/core";

import {
  AuthorizationGuard,
  AuthorizationService,
  RbacPolicy,
  type RbacPolicyOptions,
} from "./authorization.js";
import { createRequestAuthContext } from "./context.js";
import { AuthGuard, AuthService } from "./guards.js";
import {
  PasswordHasherService,
  type PasswordHasher,
  type PasswordHasherOptions,
} from "./password.js";
import {
  AUTH_CONTEXT_TOKEN,
  AUTH_SERVICE_TOKEN,
  AUTH_STRATEGY_TOKEN,
  AUTHORIZATION_SERVICE_TOKEN,
  PASSWORD_HASHER_TOKEN,
  RBAC_POLICY_TOKEN,
  REVOCATION_STORE_TOKEN,
  SUBJECT_ACCESS_RESOLVER_TOKEN,
} from "./tokens.js";

import type { AuthStrategy, RevocationStore, SubjectAccessResolver } from "./contracts.js";

export interface AuthFeatureOptions {
  readonly global?: boolean | undefined;
  readonly name?: string | undefined;
  readonly passwordHasher?: PasswordHasher | PasswordHasherOptions | undefined;
  readonly rbac?: RbacPolicy | RbacPolicyOptions | undefined;
  readonly revocationStore?: RevocationStore | undefined;
  readonly strategies?: readonly AuthStrategy[] | undefined;
  readonly strategy?: AuthStrategy | undefined;
  readonly subjectAccessResolver?: SubjectAccessResolver | undefined;
  readonly wildcardPermissions?: boolean | undefined;
}

function isPasswordHasherInstance(value: unknown): value is PasswordHasher {
  return (
    typeof value === "object" &&
    value !== null &&
    "hash" in value &&
    typeof value.hash === "function" &&
    "verify" in value &&
    typeof value.verify === "function"
  );
}

/**
 * Create a RovixJS feature registering authentication, authorization,
 * password hashing, revocation, and request-scoped auth context providers.
 */
export function createAuthFeature(options: AuthFeatureOptions = {}): FeatureDefinition {
  const featureName = options.name ?? "auth";
  const isGlobal = options.global ?? true;

  const providers: ProviderDefinition[] = [];
  const exportsList: ProviderToken[] = [
    AUTH_CONTEXT_TOKEN,
    PASSWORD_HASHER_TOKEN,
    AUTHORIZATION_SERVICE_TOKEN,
  ];

  // Password hasher (always registered; defaults to Argon2id or explicit options)
  const hasherInstance: PasswordHasher = isPasswordHasherInstance(options.passwordHasher)
    ? options.passwordHasher
    : new PasswordHasherService(options.passwordHasher);

  providers.push(
    defineProvider({
      provide: PASSWORD_HASHER_TOKEN,
      scope: "singleton",
      useValue: hasherInstance,
    }),
  );

  // Request-scoped auth context
  providers.push(
    defineProvider({
      factory: () => createRequestAuthContext(),
      provide: AUTH_CONTEXT_TOKEN,
      scope: "request",
    }),
  );

  // Strategies & AuthService / AuthGuard
  const strategies: readonly AuthStrategy[] =
    options.strategies ?? (options.strategy !== undefined ? [options.strategy] : []);

  if (strategies.length > 0) {
    const primaryStrategy = strategies[0];
    if (primaryStrategy !== undefined) {
      providers.push(
        defineProvider({
          provide: AUTH_STRATEGY_TOKEN,
          scope: "singleton",
          useValue: primaryStrategy,
        }),
      );
      exportsList.push(AUTH_STRATEGY_TOKEN);
    }

    const authService = new AuthService(strategies);
    providers.push(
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
    );
    exportsList.push(AUTH_SERVICE_TOKEN, AuthService, AuthGuard);
  }

  // RBAC Policy
  const rbacPolicy =
    options.rbac instanceof RbacPolicy
      ? options.rbac
      : options.rbac !== undefined
        ? new RbacPolicy(options.rbac)
        : undefined;

  if (rbacPolicy !== undefined) {
    providers.push(
      defineProvider({
        provide: RBAC_POLICY_TOKEN,
        scope: "singleton",
        useValue: rbacPolicy,
      }),
    );
    exportsList.push(RBAC_POLICY_TOKEN);
  }

  // Subject access resolver
  if (options.subjectAccessResolver !== undefined) {
    providers.push(
      defineProvider({
        provide: SUBJECT_ACCESS_RESOLVER_TOKEN,
        scope: "singleton",
        useValue: options.subjectAccessResolver,
      }),
    );
    exportsList.push(SUBJECT_ACCESS_RESOLVER_TOKEN);
  }

  // AuthorizationService & AuthorizationGuard
  const authzService = new AuthorizationService({
    ...(rbacPolicy !== undefined ? { rbac: rbacPolicy } : {}),
    ...(options.subjectAccessResolver !== undefined
      ? { resolver: options.subjectAccessResolver }
      : {}),
    ...(options.wildcardPermissions !== undefined ? { wildcard: options.wildcardPermissions } : {}),
  });
  providers.push(
    defineProvider({
      provide: AUTHORIZATION_SERVICE_TOKEN,
      scope: "singleton",
      useValue: authzService,
    }),
    defineProvider({
      provide: AuthorizationService,
      scope: "singleton",
      useValue: authzService,
    }),
    defineProvider({
      provide: AuthorizationGuard,
      scope: "singleton",
      useValue: new AuthorizationGuard(authzService),
    }),
  );
  exportsList.push(AuthorizationService, AuthorizationGuard);

  // Optional RevocationStore
  const revocationStore = options.revocationStore;
  if (revocationStore !== undefined) {
    providers.push(
      defineProvider({
        provide: REVOCATION_STORE_TOKEN,
        scope: "singleton",
        useValue: revocationStore,
      }),
    );
    exportsList.push(REVOCATION_STORE_TOKEN);
  }

  return defineFeature({
    dispose: async () => {
      if (revocationStore?.dispose !== undefined) {
        await revocationStore.dispose();
      }
    },
    exports: exportsList,
    global: isGlobal,
    name: featureName,
    providers,
  });
}
