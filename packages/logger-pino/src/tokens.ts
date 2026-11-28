import { createToken, type Token } from "@rovixjs-internal/core";

import type { Logger } from "./contracts.js";

const tokenCache = new Map<string, Token<Logger>>();

export const LOGGER_TOKEN = getLoggerToken("default");

export const REQUEST_LOGGER_TOKEN = createToken<Logger>("logger.pino.request");

export function getLoggerToken(name = "default"): Token<Logger> {
  const normalized = typeof name === "string" && name.trim().length > 0 ? name.trim() : "default";
  const cacheKey = `logger.pino.${normalized}`;

  let token = tokenCache.get(cacheKey);
  if (token === undefined) {
    token = createToken<Logger>(cacheKey);
    tokenCache.set(cacheKey, token);
  }

  return token;
}
