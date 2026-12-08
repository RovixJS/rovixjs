import {
  defineFeature,
  defineProvider,
  type FeatureDefinition,
  type ProviderToken,
} from "@rovixjs/core";

import { CacheManager, type CacheOptions } from "./cache-manager.js";
import { MemoryCacheStore } from "./memory-store.js";
import { CACHE_STORE_TOKEN, CACHE_TOKEN } from "./tokens.js";

export interface CacheFeatureOptions extends CacheOptions {
  readonly global?: boolean | undefined;
  readonly manager?: CacheManager | undefined;
  readonly name?: string | undefined;
}

/**
 * Registers `CacheStore`, `CacheManager`, and `CACHE_TOKEN` in a RovixJS feature
 * with bounded reverse-order disposal on shutdown.
 */
export function createCacheFeature(options: CacheFeatureOptions = {}): FeatureDefinition {
  const store = options.manager?.store ?? options.store ?? new MemoryCacheStore();
  const manager =
    options.manager ??
    new CacheManager({
      ...options,
      store,
    });

  const exportsList: ProviderToken[] = [CACHE_STORE_TOKEN, CACHE_TOKEN, CacheManager];

  return defineFeature({
    dispose: async () => {
      await manager.dispose();
    },
    exports: exportsList,
    global: options.global ?? true,
    name: options.name ?? "cache",
    providers: [
      defineProvider({
        provide: CACHE_STORE_TOKEN,
        scope: "singleton",
        useValue: store,
      }),
      defineProvider({
        provide: CACHE_TOKEN,
        scope: "singleton",
        useValue: manager,
      }),
      defineProvider({
        provide: CacheManager,
        scope: "singleton",
        useValue: manager,
      }),
    ],
  });
}
