import { createToken, type Token } from "@rovixjs/core";

import type { CacheManager } from "./cache-manager.js";
import type { CacheStore } from "./contracts.js";

export const CACHE_TOKEN: Token<CacheManager> = createToken<CacheManager>("CacheManager");
export const CACHE_STORE_TOKEN: Token<CacheStore> = createToken<CacheStore>("CacheStore");
