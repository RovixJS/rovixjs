import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

import { createToken, type Container } from "@rovixjs/core";
import { UnauthorizedError } from "@rovixjs/http";
import { type RouteMiddleware } from "@rovixjs/router";

import { CONFIG_TOKEN, type TodoAppConfig } from "../config.js";

export interface AuthenticatedUser {
  readonly email: string;
  readonly name: string;
  readonly role: "admin" | "user";
  readonly userId: string;
}

export interface RequestAuthContext {
  readonly requestId: string;
  user?: AuthenticatedUser | undefined;
}

export const AUTH_SERVICE_TOKEN = createToken<AuthService>("AuthService");
export const REQUEST_AUTH_TOKEN = createToken<RequestAuthContext>("RequestAuthContext");

export class AuthService {
  static readonly inject = [CONFIG_TOKEN] as const;
  readonly #secret: string;

  constructor(config: TodoAppConfig) {
    this.#secret = config.authSecret;
  }

  hashPassword(password: string): string {
    const salt = randomBytes(16).toString("hex");
    const derived = scryptSync(password, salt, 64).toString("hex");
    return `${salt}:${derived}`;
  }

  verifyPassword(password: string, storedHash: string): boolean {
    const parts = storedHash.split(":");
    const salt = parts[0];
    const hashHex = parts[1];
    if (!salt || !hashHex) {
      return false;
    }
    const derived = scryptSync(password, salt, 64);
    const expected = Buffer.from(hashHex, "hex");
    if (derived.length !== expected.length) {
      return false;
    }
    return timingSafeEqual(derived, expected);
  }

  signToken(user: AuthenticatedUser, ttlSeconds = 3600): string {
    const payload = {
      email: user.email,
      exp: Math.floor(Date.now() / 1000) + ttlSeconds,
      name: user.name,
      role: user.role,
      sub: user.userId,
    };
    const encodedHeader = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString(
      "base64url",
    );
    const encodedPayload = Buffer.from(JSON.stringify(payload)).toString("base64url");
    const signingInput = `${encodedHeader}.${encodedPayload}`;
    const signature = createHmac("sha256", this.#secret).update(signingInput).digest("base64url");
    return `${signingInput}.${signature}`;
  }

  verifyToken(token: string): AuthenticatedUser {
    const parts = token.split(".");
    if (parts.length !== 3) {
      throw new UnauthorizedError("Invalid authentication token format.");
    }
    const [encodedHeader, encodedPayload, providedSig] = parts;
    if (!encodedHeader || !encodedPayload || !providedSig) {
      throw new UnauthorizedError("Invalid authentication token format.");
    }

    const expectedSig = createHmac("sha256", this.#secret)
      .update(`${encodedHeader}.${encodedPayload}`)
      .digest("base64url");

    const providedBuf = Buffer.from(providedSig, "utf8");
    const expectedBuf = Buffer.from(expectedSig, "utf8");
    if (providedBuf.length !== expectedBuf.length || !timingSafeEqual(providedBuf, expectedBuf)) {
      throw new UnauthorizedError("Invalid authentication token signature.");
    }

    let decoded: { exp?: unknown; sub?: unknown; email?: unknown; name?: unknown; role?: unknown };
    try {
      decoded = JSON.parse(
        Buffer.from(encodedPayload, "base64url").toString("utf8"),
      ) as typeof decoded;
    } catch {
      throw new UnauthorizedError("Malformed authentication token payload.");
    }

    if (typeof decoded.exp !== "number" || decoded.exp < Math.floor(Date.now() / 1000)) {
      throw new UnauthorizedError("Authentication token has expired.");
    }
    if (
      typeof decoded.sub !== "string" ||
      typeof decoded.email !== "string" ||
      typeof decoded.name !== "string"
    ) {
      throw new UnauthorizedError("Authentication token is missing required claims.");
    }

    return Object.freeze({
      email: decoded.email,
      name: decoded.name,
      role: decoded.role === "admin" ? "admin" : "user",
      userId: decoded.sub,
    });
  }
}

export function createAuthMiddleware(authService: AuthService): RouteMiddleware {
  return async (ctx, next) => {
    const authHeader = ctx.getHeader("authorization");
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      throw new UnauthorizedError("Missing or invalid Bearer authorization header.");
    }

    const token = authHeader.slice("Bearer ".length).trim();
    if (token.length === 0) {
      throw new UnauthorizedError("Authentication token cannot be empty.");
    }

    const user = authService.verifyToken(token);
    ctx.state["user"] = user;

    if (
      ctx.container !== undefined &&
      ctx.container !== null &&
      typeof (ctx.container as Container).has === "function" &&
      (ctx.container as Container).has(REQUEST_AUTH_TOKEN)
    ) {
      const reqAuth = (ctx.container as Container).get(REQUEST_AUTH_TOKEN);
      reqAuth.user = user;
    }

    return next();
  };
}

export function getAuthenticatedUser(ctx: {
  readonly state: Record<string, unknown>;
}): AuthenticatedUser {
  const user = ctx.state["user"] as AuthenticatedUser | undefined;
  if (!user) {
    throw new UnauthorizedError("Authenticated user context is missing.");
  }
  return user;
}
