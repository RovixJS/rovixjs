import { createToken, type Token } from "@rovixjs/core";

import type { RedisRefreshTokenStore } from "./auth/refresh-token-store.js";
import type { RedisRevocationStore } from "./auth/revocation-store.js";
import type { RedisSessionStore } from "./auth/session-store.js";
import type { RedisCacheStore } from "./cache-store.js";
import type { RedisManager } from "./client.js";
import type {
  DistributedKeyValueStore,
  DistributedLockManager,
  StorageHealthCheck,
} from "./contracts.js";
import type { RedisQueueStore } from "./jobs/redis-queue-store.js";
import type { RedisSchedulerStore } from "./jobs/redis-scheduler-store.js";
import type { RedisDistributedRateLimitStore } from "./rate-limit-store.js";

const managerTokens = new Map<string, Token<RedisManager>>();

export function getRedisManagerToken(name = "default"): Token<RedisManager> {
  const existing = managerTokens.get(name);
  if (existing !== undefined) {
    return existing;
  }
  const token = createToken<RedisManager>(`redis.manager:${name}`);
  managerTokens.set(name, token);
  return token;
}

export const REDIS_MANAGER_TOKEN: Token<RedisManager> = getRedisManagerToken("default");
export const REDIS_KV_STORE_TOKEN: Token<DistributedKeyValueStore> =
  createToken<DistributedKeyValueStore>("redis.kvStore");
export const REDIS_LOCK_MANAGER_TOKEN: Token<DistributedLockManager> =
  createToken<DistributedLockManager>("redis.lockManager");
export const REDIS_HEALTH_CHECK_TOKEN: Token<StorageHealthCheck> =
  createToken<StorageHealthCheck>("redis.healthCheck");
export const REDIS_CACHE_STORE_TOKEN: Token<RedisCacheStore> =
  createToken<RedisCacheStore>("redis.cacheStore");
export const REDIS_RATE_LIMIT_STORE_TOKEN: Token<RedisDistributedRateLimitStore> =
  createToken<RedisDistributedRateLimitStore>("redis.rateLimitStore");
export const REDIS_REFRESH_TOKEN_STORE_TOKEN: Token<RedisRefreshTokenStore> =
  createToken<RedisRefreshTokenStore>("redis.refreshTokenStore");
export const REDIS_SESSION_STORE_TOKEN: Token<RedisSessionStore> =
  createToken<RedisSessionStore>("redis.sessionStore");
export const REDIS_REVOCATION_STORE_TOKEN: Token<RedisRevocationStore> =
  createToken<RedisRevocationStore>("redis.revocationStore");
export const REDIS_QUEUE_STORE_TOKEN: Token<RedisQueueStore> =
  createToken<RedisQueueStore>("redis.queueStore");
export const REDIS_SCHEDULER_STORE_TOKEN: Token<RedisSchedulerStore> =
  createToken<RedisSchedulerStore>("redis.schedulerStore");
