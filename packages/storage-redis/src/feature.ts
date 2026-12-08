import {
  defineFeature,
  defineProvider,
  type FeatureDefinition,
  type ProviderDefinition,
  type ProviderToken,
} from "@rovixjs/core";

import { RedisRefreshTokenStore } from "./auth/refresh-token-store.js";
import { RedisRevocationStore } from "./auth/revocation-store.js";
import { RedisSessionStore } from "./auth/session-store.js";
import { RedisCacheStore } from "./cache-store.js";
import { createRedisClient, RedisManager, type RedisConnectionOptions } from "./client.js";
import { RedisConnectionError } from "./errors.js";
import { RedisQueueStore } from "./jobs/redis-queue-store.js";
import { RedisSchedulerStore } from "./jobs/redis-scheduler-store.js";
import { RedisDistributedLock, RedisKeyValueStore } from "./kv-store.js";
import { RedisDistributedRateLimitStore } from "./rate-limit-store.js";
import { redactRedisError } from "./redact.js";
import {
  getRedisManagerToken,
  REDIS_CACHE_STORE_TOKEN,
  REDIS_HEALTH_CHECK_TOKEN,
  REDIS_KV_STORE_TOKEN,
  REDIS_LOCK_MANAGER_TOKEN,
  REDIS_MANAGER_TOKEN,
  REDIS_QUEUE_STORE_TOKEN,
  REDIS_RATE_LIMIT_STORE_TOKEN,
  REDIS_REFRESH_TOKEN_STORE_TOKEN,
  REDIS_REVOCATION_STORE_TOKEN,
  REDIS_SCHEDULER_STORE_TOKEN,
  REDIS_SESSION_STORE_TOKEN,
} from "./tokens.js";

export interface RedisFeatureOptions extends RedisConnectionOptions {
  readonly connectOnStart?: boolean | undefined;
  readonly global?: boolean | undefined;
  readonly manager?: RedisManager | undefined;
  readonly optional?: boolean | undefined;
}

/**
 * Registers `RedisManager` (plus KV, Lock, HealthCheck, Cache, RateLimit, and Auth stores)
 * inside a RovixJS feature with transactional initialization and bounded reverse disposal.
 */
export function createRedisFeature(options: RedisFeatureOptions = {}): FeatureDefinition {
  const connectionName = options.name ?? "default";
  const managerToken = getRedisManagerToken(connectionName);
  const manager = options.manager ?? createRedisClient(options);
  const connectOnStart = options.connectOnStart ?? !(options.lazyConnect ?? true);
  const isOptional = options.optional ?? false;

  const kvStore = new RedisKeyValueStore({ manager });
  const lockManager = new RedisDistributedLock({ manager });
  const healthCheck = manager.asHealthCheck();
  const cacheStore = new RedisCacheStore({ manager });
  const rateLimitStore = new RedisDistributedRateLimitStore({ manager });
  const refreshTokenStore = new RedisRefreshTokenStore({ manager });
  const sessionStore = new RedisSessionStore({ manager });
  const revocationStore = new RedisRevocationStore({ manager });
  const queueStore = new RedisQueueStore({ manager });
  const schedulerStore = new RedisSchedulerStore({ manager });

  const providers: ProviderDefinition[] = [
    defineProvider({
      dispose: async (_instance, signal) => {
        await manager.close(signal);
      },
      initialize: async () => {
        if (!connectOnStart) {
          return;
        }
        try {
          await manager.connect();
        } catch (cause) {
          if (isOptional) {
            options.logger?.warn?.({
              event: "redis.initialization.optional_failure",
              resource: connectionName,
              state: redactRedisError(cause),
            });
            return;
          }
          throw cause instanceof RedisConnectionError
            ? cause
            : new RedisConnectionError(
                `Failed to initialize Redis "${connectionName}": ${redactRedisError(cause)}`,
                { cause, connectionName },
              );
        }
      },
      provide: managerToken,
      scope: "singleton",
      useValue: manager,
    }),
    defineProvider({
      provide: RedisManager,
      scope: "singleton",
      useValue: manager,
    }),
    defineProvider({
      provide: REDIS_KV_STORE_TOKEN,
      scope: "singleton",
      useValue: kvStore,
    }),
    defineProvider({
      provide: REDIS_LOCK_MANAGER_TOKEN,
      scope: "singleton",
      useValue: lockManager,
    }),
    defineProvider({
      provide: REDIS_HEALTH_CHECK_TOKEN,
      scope: "singleton",
      useValue: healthCheck,
    }),
    defineProvider({
      provide: REDIS_CACHE_STORE_TOKEN,
      scope: "singleton",
      useValue: cacheStore,
    }),
    defineProvider({
      provide: REDIS_RATE_LIMIT_STORE_TOKEN,
      scope: "singleton",
      useValue: rateLimitStore,
    }),
    defineProvider({
      provide: REDIS_REFRESH_TOKEN_STORE_TOKEN,
      scope: "singleton",
      useValue: refreshTokenStore,
    }),
    defineProvider({
      provide: REDIS_SESSION_STORE_TOKEN,
      scope: "singleton",
      useValue: sessionStore,
    }),
    defineProvider({
      provide: REDIS_REVOCATION_STORE_TOKEN,
      scope: "singleton",
      useValue: revocationStore,
    }),
    defineProvider({
      provide: REDIS_QUEUE_STORE_TOKEN,
      scope: "singleton",
      useValue: queueStore,
    }),
    defineProvider({
      provide: REDIS_SCHEDULER_STORE_TOKEN,
      scope: "singleton",
      useValue: schedulerStore,
    }),
  ];

  const exportsList: ProviderToken[] = [
    managerToken,
    RedisManager,
    REDIS_KV_STORE_TOKEN,
    REDIS_LOCK_MANAGER_TOKEN,
    REDIS_HEALTH_CHECK_TOKEN,
    REDIS_CACHE_STORE_TOKEN,
    REDIS_RATE_LIMIT_STORE_TOKEN,
    REDIS_REFRESH_TOKEN_STORE_TOKEN,
    REDIS_SESSION_STORE_TOKEN,
    REDIS_REVOCATION_STORE_TOKEN,
    REDIS_QUEUE_STORE_TOKEN,
    REDIS_SCHEDULER_STORE_TOKEN,
  ];

  if (managerToken !== REDIS_MANAGER_TOKEN) {
    providers.push(
      defineProvider({
        provide: REDIS_MANAGER_TOKEN,
        scope: "singleton",
        useValue: manager,
      }),
    );
    exportsList.push(REDIS_MANAGER_TOKEN);
  }

  return defineFeature({
    exports: exportsList,
    global: options.global ?? true,
    name: `redis:${connectionName}`,
    providers,
  });
}
