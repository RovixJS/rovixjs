import { randomUUID } from "node:crypto";

import { defineProvider } from "@rovixjs/core";
import { getDrizzleToken } from "@rovixjs/db-drizzle";
import { ConflictError, UnauthorizedError } from "@rovixjs/http";
import { defineFeature } from "@rovixjs/node";

import { type PostgresDrizzleClient } from "../../database/postgres-store.js";
import { loginSchema, registerSchema } from "../../schemas/todo.schemas.js";
import {
  AUTH_SERVICE_TOKEN,
  AuthService,
  createAuthMiddleware,
  getAuthenticatedUser,
  REQUEST_AUTH_TOKEN,
} from "../../security/auth.js";

function toPublicUser(user: {
  readonly createdAt: string;
  readonly email: string;
  readonly id: string;
  readonly name: string;
  readonly role: "admin" | "user";
  readonly updatedAt: string;
}) {
  return {
    createdAt: user.createdAt,
    email: user.email,
    id: user.id,
    name: user.name,
    role: user.role,
    updatedAt: user.updatedAt,
  };
}

export function createAuthFeature() {
  const dbToken = getDrizzleToken<PostgresDrizzleClient>("default");

  return defineFeature({
    exports: [AUTH_SERVICE_TOKEN, REQUEST_AUTH_TOKEN],
    name: "auth",
    providers: [
      AuthService,
      defineProvider({
        provide: AUTH_SERVICE_TOKEN,
        useExisting: AuthService,
      }),
      defineProvider({
        factory: () => ({ requestId: randomUUID(), user: undefined }),
        provide: REQUEST_AUTH_TOKEN,
        scope: "request",
      }),
    ],
    routes(routes, container) {
      const db = container.get(dbToken);
      const authService = container.get(AuthService);
      const requireAuth = createAuthMiddleware(authService);

      routes.post("/api/auth/register", { schema: { body: registerSchema } }, async (ctx) => {
        const input = ctx.validated.body;
        const existing = await db.findUserByEmail(input.email);
        if (existing !== null) {
          throw new ConflictError(`An account with email "${input.email}" already exists.`, {
            code: "AUTH_EMAIL_TAKEN",
          });
        }

        const passwordHash = authService.hashPassword(input.password);
        const created = await db.insertUser({
          email: input.email,
          name: input.name,
          passwordHash,
        });
        const token = authService.signToken({
          email: created.email,
          name: created.name,
          role: created.role,
          userId: created.id,
        });

        return ctx.json({ token, user: toPublicUser(created) }, 201);
      });

      routes.post("/api/auth/login", { schema: { body: loginSchema } }, async (ctx) => {
        const input = ctx.validated.body;
        const user = await db.findUserByEmail(input.email);
        if (user === null || !authService.verifyPassword(input.password, user.passwordHash)) {
          throw new UnauthorizedError("Invalid email or password.", {
            code: "AUTH_INVALID_CREDENTIALS",
          });
        }

        const token = authService.signToken({
          email: user.email,
          name: user.name,
          role: user.role,
          userId: user.id,
        });

        return ctx.json({ token, user: toPublicUser(user) });
      });

      routes.get("/api/auth/me", { middleware: [requireAuth] }, async (ctx) => {
        const authUser = getAuthenticatedUser(ctx);
        const record = await db.findUserById(authUser.userId);
        if (record === null) {
          throw new UnauthorizedError("User account no longer exists.");
        }
        const reqAuth = (
          ctx.container as { get(token: typeof REQUEST_AUTH_TOKEN): { requestId: string } }
        ).get(REQUEST_AUTH_TOKEN);

        return ctx.json({
          requestId: reqAuth.requestId,
          user: toPublicUser(record),
        });
      });
    },
  });
}
