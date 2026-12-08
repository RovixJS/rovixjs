import {
  PASSWORD_HASHER_TOKEN,
  PasswordHasherService,
  authenticate,
  createAuthFeature,
  getAuthPrincipal,
  type AuthStrategy,
} from "@rovixjs/auth";
import {
  JwtAuthService,
  RefreshTokenReuseError,
  RefreshTokenService,
  createJwtStrategy,
} from "@rovixjs/auth-jwt";
import { SessionService, createSessionStrategy } from "@rovixjs/auth-session";
import { CACHE_TOKEN, CacheManager, createCacheFeature, httpCache } from "@rovixjs/cache";
import { defineProvider } from "@rovixjs/core";
import { UnauthorizedError, type HttpRequest, type HttpResponse } from "@rovixjs/http";
import { createLogger, getRequestLogger, requestLogger } from "@rovixjs/logger-pino";
import {
  createApp,
  defineFeature,
  type NodeHttpApplication,
  type NodeHttpRequest,
  type RouteContext,
} from "@rovixjs/node";
import {
  InMemorySpanExporter,
  createHealthRegistry,
  createInfrastructureMetrics,
  createLivenessHandler,
  createObservabilityFeature,
  createObservabilityManager,
  createPrometheusMetricsHandler,
  createReadinessHandler,
  getActiveSpan,
  observability,
  traceOperation,
  type HealthCheckRegistry,
  type InfrastructureMetrics,
  type ObservabilityManager,
} from "@rovixjs/observability";
import {
  REDIS_MANAGER_TOKEN,
  RedisCacheStore,
  RedisDistributedRateLimitStore,
  RedisRefreshTokenStore,
  RedisRevocationStore,
  RedisSessionStore,
  createRedisClient,
  createRedisFeature,
  type RedisCommandClient,
  type RedisManager,
} from "@rovixjs/storage-redis";

import type { Writable } from "node:stream";

export interface DistributedNodeOptions {
  readonly clock?: (() => number) | undefined;
  readonly environment?: "development" | "production" | "test" | undefined;
  readonly instanceId: string;
  readonly jwtSecret: string;
  readonly keyPrefix?: string | undefined;
  readonly logDestination?: Writable | undefined;
  readonly rateLimitMax?: number | undefined;
  readonly redisClient?: RedisCommandClient | undefined;
  readonly redisUrl?: string | undefined;
  readonly style?: "class" | "functional" | undefined;
}

export interface DistributedNodeInstance {
  readonly app: NodeHttpApplication;
  readonly healthRegistry: HealthCheckRegistry;
  readonly infraMetrics: InfrastructureMetrics;
  readonly observabilityManager: ObservabilityManager;
  readonly redisManager: RedisManager;
  readonly spanExporter: InMemorySpanExporter;
}

export class DistributedCatalogController {
  static readonly inject = [CACHE_TOKEN, REDIS_MANAGER_TOKEN] as const;

  readonly #cache: CacheManager;
  readonly #redis: RedisManager;

  constructor(cache: CacheManager, redis: RedisManager) {
    this.#cache = cache;
    this.#redis = redis;
  }

  async getCatalog(ctx: RouteContext<NodeHttpRequest>): Promise<HttpResponse> {
    const id = ctx.getParam("id") ?? "default";
    const value = await this.#cache.getOrSet(
      `catalog:${id}`,
      () => ({ id, loadedAt: Date.now(), name: `Catalog Item ${id}`, source: this.#redis.name }),
      { tags: ["catalog"], ttlSeconds: 60 },
    );
    return ctx.json(value);
  }
}

export function createDistributedNodeApp(options: DistributedNodeOptions): DistributedNodeInstance {
  const clock = options.clock ?? Date.now;
  const environment = options.environment ?? "test";
  const keyPrefix = options.keyPrefix ?? "p15:";
  const style = options.style ?? "functional";

  const spanExporter = new InMemorySpanExporter();
  const observabilityManager = createObservabilityManager({
    serviceName: `rovix-node-${options.instanceId}`,
    spanExporters: [spanExporter],
  });
  const infraMetrics = createInfrastructureMetrics(observabilityManager.metrics);

  const logger = createLogger({
    ...(options.logDestination !== undefined ? { destination: options.logDestination } : {}),
    level: "info",
    name: `node-${options.instanceId}`,
  });

  const redisManager = createRedisClient({
    ...(options.redisClient !== undefined ? { client: options.redisClient } : {}),
    ...(options.redisUrl !== undefined ? { url: options.redisUrl } : {}),
    commandTimeoutMs: 500,
    keyPrefix,
    logger: logger.asCoreLogger(),
    manageClient: options.redisClient !== undefined ? false : true,
    name: options.instanceId,
    telemetry: {
      recordConnectionState: (connName, state) => {
        infraMetrics.recordRedisConnectionState(connName, state);
      },
      recordOperation: (op, durationMs, status) => {
        infraMetrics.recordRedisOperation(op, durationMs, status);
      },
    },
  });

  const revocationStore = new RedisRevocationStore({ clock, manager: redisManager });
  const refreshTokenStore = new RedisRefreshTokenStore({ clock, manager: redisManager });
  const sessionStore = new RedisSessionStore({ clock, manager: redisManager });
  const cacheStore = new RedisCacheStore({ manager: redisManager, namespace: "shared" });
  const rateLimitStore = new RedisDistributedRateLimitStore({
    keyPrefix: "rl:",
    manager: redisManager,
    onRejected: () => {
      infraMetrics.recordRateLimitRejected("api");
    },
  });

  const cache = new CacheManager({
    defaultTtl: 60,
    readFailurePolicy: "fail-open",
    store: cacheStore,
    telemetry: {
      onError: (op) => {
        infraMetrics.recordCacheOperation(op as "get", 0, "error", "shared");
      },
      onHit: () => {
        infraMetrics.recordCacheHit("shared", "default");
      },
      onMiss: () => {
        infraMetrics.recordCacheMiss("shared", "default");
      },
      onSet: (_k, _ttl, d) => {
        infraMetrics.recordCacheOperation("set", d, "ok", "shared");
      },
    },
    writeFailurePolicy: "fail-open",
  });

  const jwtService = new JwtAuthService({
    algorithm: "HS256",
    clock,
    expiresIn: "15m",
    issuer: "rovix-distributed",
    revocationStore,
    secret: options.jwtSecret,
  });

  const sessionService = new SessionService({
    clock,
    cookie: { allowInsecureInProduction: true, secure: false },
    revocationStore,
    sliding: true,
    store: sessionStore,
    ttlMs: 60_000,
  });

  const jwtStrategy = createJwtStrategy(jwtService);
  const sessionStrategy = createSessionStrategy(sessionService);
  const authStrategies: readonly AuthStrategy[] = [jwtStrategy, sessionStrategy];

  const healthRegistry = createHealthRegistry({ defaultTimeoutMs: 500 });
  healthRegistry.register(redisManager.asHealthCheck(), { critical: true });
  healthRegistry.register(
    {
      check: () => cache.ping(),
      name: "shared-cache",
    },
    { critical: false },
  );

  const authServicesFeature = defineFeature({
    exports: [JwtAuthService, RefreshTokenService, SessionService],
    global: true,
    name: "distributed-auth-services",
    providers: [
      defineProvider({ provide: JwtAuthService, scope: "singleton", useValue: jwtService }),
      defineProvider({
        provide: RefreshTokenService,
        scope: "singleton",
        useValue: new RefreshTokenService({ clock, store: refreshTokenStore }),
      }),
      defineProvider({ provide: SessionService, scope: "singleton", useValue: sessionService }),
    ],
  });

  const appFeature = defineFeature({
    name: "distributed-app",
    providers: style === "class" ? [DistributedCatalogController] : [],
    routes(routes, container) {
      const hasher = container.get(PASSWORD_HASHER_TOKEN);
      const jwt = container.get(JwtAuthService);
      const refreshSvc = container.get(RefreshTokenService);
      const sessSvc = container.get(SessionService);
      const sharedCache = container.get(CACHE_TOKEN);

      // Health & metrics endpoints
      routes.get("/health/live", createLivenessHandler(healthRegistry));
      routes.get("/health/ready", createReadinessHandler(healthRegistry, { exposeDetails: true }));
      routes.get("/metrics", createPrometheusMetricsHandler(observabilityManager.metrics));

      // Login -> issues JWT + Refresh Token + Session Cookie
      routes.post("/api/login", async (ctx) => {
        const body = await ctx.readJson<{
          readonly userId: string;
          readonly roles?: string[];
        }>();
        const span = getActiveSpan(ctx);
        const log = getRequestLogger(ctx);

        const passwordCheck = await traceOperation(
          observabilityManager.tracer,
          "auth.login",
          async () => {
            // Simulate lightweight verification check via core hasher
            const h = await hasher.hash("demo-secret");
            return hasher.verify("demo-secret", h);
          },
          { target: ctx },
        );

        const roles = body.roles ?? ["member"];
        const access = await jwt.issueAccessToken({
          roles,
          subject: body.userId,
        });
        const refresh = await refreshSvc.issue({ userId: body.userId });
        const session = await sessSvc.createSession({ roles, userId: body.userId });

        infraMetrics.recordSessionOperation("create", "ok");
        log.info({ instanceId: options.instanceId, passwordCheck }, "User logged in");

        return ctx.json(
          {
            accessToken: access.token,
            instanceId: options.instanceId,
            jti: access.jti,
            refreshToken: refresh.refreshToken,
            sessionId: session.sessionId,
            traceId: span?.spanContext.traceId,
          },
          {
            headers: { "set-cookie": session.setCookieHeader },
            statusCode: 200,
          },
        );
      });

      // Protected route accepting JWT OR Session cookie
      routes.get("/api/profile", { middleware: [authenticate(authStrategies)] }, (ctx) => {
        const principal = getAuthPrincipal(ctx);
        const span = getActiveSpan(ctx);
        return ctx.json({
          authMethod: principal.authMethod,
          instanceId: options.instanceId,
          subject: principal.subject,
          traceId: span?.spanContext.traceId,
        });
      });

      // Refresh-token rotation across instances
      routes.post("/api/refresh", async (ctx) => {
        const body = await ctx.readJson<{ readonly refreshToken: string }>();
        try {
          const rotated = await refreshSvc.rotate(body.refreshToken);
          const access = await jwt.issueAccessToken({ subject: rotated.record.userId });
          return ctx.json({
            accessToken: access.token,
            generation: rotated.record.generation,
            instanceId: options.instanceId,
            refreshToken: rotated.refreshToken,
          });
        } catch (error) {
          if (error instanceof RefreshTokenReuseError) {
            infraMetrics.recordRefreshReuseDetected("revoked_family");
          } else {
            infraMetrics.recordAuthFailure("refresh", "invalid");
          }
          throw error;
        }
      });

      // Logout revoking JWT JTI + refresh family + session
      routes.post("/api/logout", { middleware: [authenticate(authStrategies)] }, async (ctx) => {
        const principal = getAuthPrincipal(ctx);
        const body = (await ctx.readJson().catch(() => ({}))) as {
          readonly refreshToken?: string;
          readonly revokeAllUserSessions?: boolean;
        };

        if (principal.tokenId !== undefined) {
          await revocationStore.revokeToken(
            principal.tokenId,
            principal.expiresAt !== undefined ? principal.expiresAt * 1000 : clock() + 900_000,
            "logout",
          );
        }
        if (body.refreshToken !== undefined) {
          await refreshSvc.revoke(body.refreshToken, "logout", true);
        }
        if (body.revokeAllUserSessions === true) {
          await revocationStore.revokeUser(principal.subject, clock(), "logout_all");
          await sessSvc.destroyAllUserSessions(principal.subject);
        }

        infraMetrics.recordSessionOperation("destroy", "ok");
        return ctx.json({ instanceId: options.instanceId, loggedOut: true });
      });

      // Shared cache & invalidation endpoints
      if (style === "class") {
        const ctrl = container.get(DistributedCatalogController);
        routes.get("/api/catalog/:id", (ctx) => ctrl.getCatalog(ctx));
      } else {
        routes.get("/api/catalog/:id", async (ctx) => {
          const id = ctx.getParam("id");
          const item = await sharedCache.getOrSet(
            `catalog:${id}`,
            () => ({ id, instanceId: options.instanceId, name: `Catalog Item ${id}` }),
            { tags: ["catalog"], ttlSeconds: 60 },
          );
          return ctx.json(item);
        });
      }

      routes.post("/api/catalog/invalidate", async (ctx) => {
        const removed = await sharedCache.invalidateByTag("catalog");
        return ctx.json({ invalidated: removed, instanceId: options.instanceId });
      });

      // Explicit HTTP response cache endpoint
      routes.get(
        "/api/public-summary",
        {
          middleware: [
            httpCache({
              cache: sharedCache,
              cacheControl: { maxAge: 30, public: true },
              ttlSeconds: 30,
            }),
          ],
        },
        (ctx) =>
          ctx.json({
            generatedBy: options.instanceId,
            timestamp: clock(),
          }),
      );

      // Rate-limited endpoint using shared Redis counters
      routes.get("/api/limited", (ctx) => ctx.json({ instanceId: options.instanceId, ok: true }));

      // Auth failure handler probe
      routes.get("/api/fail-auth", () => {
        infraMetrics.recordAuthFailure("jwt", "invalid_signature");
        throw new UnauthorizedError("Invalid credentials");
      });
    },
  });

  const app = createApp({
    environment,
    features: [
      createObservabilityFeature({
        healthRegistry,
        manager: observabilityManager,
      }),
      createRedisFeature({
        connectOnStart: false,
        manager: redisManager,
      }),
      createCacheFeature({
        manager: cache,
      }),
      createAuthFeature({
        passwordHasher: new PasswordHasherService({ algorithm: "scrypt" }),
        revocationStore,
        strategies: authStrategies,
      }),
      authServicesFeature,
      appFeature,
    ],
    logger: logger.asCoreLogger(),
    middleware: [requestLogger({ logger })],
    observability: observability<{ readonly request: HttpRequest }>(observabilityManager),
    rateLimit: {
      failureMode: "fail-closed",
      keyGenerator: (ctx) => {
        const forwarded = ctx.request.headers["x-client-id"];
        return typeof forwarded === "string" ? forwarded : "global";
      },
      maxRequests: options.rateLimitMax ?? 5,
      skip: (ctx) =>
        ctx.request.url.startsWith("/health/") ||
        ctx.request.url === "/metrics" ||
        ctx.request.url.startsWith("/api/catalog"),
      store: rateLimitStore,
      windowMs: 60_000,
    },
  });

  return {
    app,
    healthRegistry,
    infraMetrics,
    observabilityManager,
    redisManager,
    spanExporter,
  };
}
