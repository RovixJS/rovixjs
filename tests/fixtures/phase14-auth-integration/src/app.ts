import {
  InMemoryRevocationStore,
  createAuthFeature,
  createPasswordHasher,
  createRbacPolicy,
} from "@rovixjs/auth";
import {
  InMemoryRefreshTokenStore,
  JwtAuthService,
  RefreshTokenService,
  createJwtStrategy,
} from "@rovixjs/auth-jwt";
import { InMemorySessionStore, SessionService, createSessionStrategy } from "@rovixjs/auth-session";
import { defineProvider } from "@rovixjs/core";
import { createApp, defineFeature, type NodeHttpApplication } from "@rovixjs/node";

import { createDemoAuthApiFeature } from "./features/auth/auth.feature.js";
import { InMemoryUserRepository, type UserRepository } from "./storage/user-store.js";

export interface CreateAuthDemoAppOptions {
  readonly clock?: (() => number) | undefined;
  readonly environment?: "development" | "production" | "test" | undefined;
  readonly jwtSecret?: string | undefined;
  readonly style?: "class" | "functional" | undefined;
  readonly users?: UserRepository | undefined;
}

export interface CreatedAuthDemoApp {
  readonly app: NodeHttpApplication;
  readonly jwt: JwtAuthService;
  readonly refresh: RefreshTokenService;
  readonly refreshStore: InMemoryRefreshTokenStore;
  readonly revocationStore: InMemoryRevocationStore;
  readonly sessionStore: InMemorySessionStore;
  readonly sessions: SessionService;
  readonly users: UserRepository;
}

const DEFAULT_DEMO_JWT_SECRET = "phase14-demo-jwt-secret-key-at-least-32-bytes!";

export function createAuthDemoApp(options: CreateAuthDemoAppOptions = {}): CreatedAuthDemoApp {
  const clock = options.clock ?? Date.now;
  const environment = options.environment ?? "test";
  const users = options.users ?? new InMemoryUserRepository();

  const revocationStore = new InMemoryRevocationStore({ cleanupIntervalMs: 0, clock });
  const refreshStore = new InMemoryRefreshTokenStore({ cleanupIntervalMs: 0, clock });
  const sessionStore = new InMemorySessionStore({ cleanupIntervalMs: 0, clock });

  const jwt = new JwtAuthService({
    algorithm: "HS256",
    audience: "rovixjs-auth-demo-api",
    clock,
    clockTolerance: 0,
    expiresIn: "15m",
    issuer: "rovixjs-auth-demo",
    revocationStore,
    secret: options.jwtSecret ?? DEFAULT_DEMO_JWT_SECRET,
  });

  const refresh = new RefreshTokenService({
    clock,
    familyTtlMs: 7 * 24 * 60 * 60 * 1000,
    store: refreshStore,
    ttlMs: 24 * 60 * 60 * 1000,
  });

  const sessions = new SessionService({
    clock,
    cookie: {
      environment,
      httpOnly: true,
      sameSite: "lax",
      secure: environment === "production",
    },
    cookieName: "rvx_demo_session",
    revocationStore,
    sliding: true,
    store: sessionStore,
    ttlMs: 60 * 60 * 1000,
  });

  const rbac = createRbacPolicy({
    hierarchy: {
      admin: ["analyst"],
      analyst: ["member"],
    },
    roles: {
      admin: ["users.manage", "reports.export"],
      analyst: ["reports.read"],
      member: ["profile.read"],
    },
  });

  const passwordHasher = createPasswordHasher({
    algorithm: "scrypt",
    scrypt: { cost: 16_384, keyLength: 32 },
  });

  const authFeature = createAuthFeature({
    passwordHasher,
    rbac,
    revocationStore,
    strategies: [createJwtStrategy(jwt), createSessionStrategy(sessions)],
  });

  const servicesFeature = defineFeature({
    exports: [JwtAuthService, RefreshTokenService, SessionService],
    global: true,
    name: "auth-tokens-and-sessions",
    providers: [
      defineProvider({ provide: JwtAuthService, scope: "singleton", useValue: jwt }),
      defineProvider({ provide: RefreshTokenService, scope: "singleton", useValue: refresh }),
      defineProvider({ provide: SessionService, scope: "singleton", useValue: sessions }),
    ],
    dispose: () => {
      refreshStore.dispose();
      sessionStore.dispose();
    },
  });

  const demoApiFeature = createDemoAuthApiFeature({
    style: options.style ?? "functional",
    users,
  });

  const app = createApp({
    environment,
    features: [authFeature, servicesFeature, demoApiFeature],
    observability: false,
    rateLimit: false,
  });

  return {
    app,
    jwt,
    refresh,
    refreshStore,
    revocationStore,
    sessionStore,
    sessions,
    users,
  };
}
