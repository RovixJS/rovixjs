import {
  AuthGuard,
  AuthorizationGuard,
  PASSWORD_HASHER_TOKEN,
  REVOCATION_STORE_TOKEN,
  authenticate,
  getAuthPrincipal,
  requirePermission,
  requirePermissions,
  requireRole,
} from "@rovixjs/auth";
import { JwtAuthService, RefreshTokenService } from "@rovixjs/auth-jwt";
import { SessionService, getSessionContext } from "@rovixjs/auth-session";
import { defineProvider } from "@rovixjs/core";
import { ConflictError, UnauthorizedError } from "@rovixjs/http";
import { defineFeature } from "@rovixjs/node";

import {
  loginBodySchema,
  refreshBodySchema,
  registerBodySchema,
} from "../../schemas/auth.schemas.js";
import {
  USER_REPOSITORY_TOKEN,
  type UserRecord,
  type UserRepository,
} from "../../storage/user-store.js";

import { AuthController } from "./auth.controller.js";

function toPublicUser(user: UserRecord) {
  return {
    createdAt: user.createdAt,
    email: user.email,
    id: user.id,
    name: user.name,
    permissions: user.permissions,
    roles: user.roles,
  };
}

export function createDemoAuthApiFeature(options: {
  readonly style: "class" | "functional";
  readonly users: UserRepository;
}) {
  if (options.style === "class") {
    return defineFeature({
      name: "demo-auth-api",
      providers: [
        defineProvider({
          provide: USER_REPOSITORY_TOKEN,
          scope: "singleton",
          useValue: options.users,
        }),
        AuthController,
      ],
      routes(routes, container) {
        const ctrl = container.get(AuthController);
        const authGuard = container.get(AuthGuard);
        const authzGuard = container.get(AuthorizationGuard);

        routes.post("/api/auth/register", { schema: { body: registerBodySchema } }, (ctx) =>
          ctrl.register(ctx),
        );
        routes.post("/api/auth/login", { schema: { body: loginBodySchema } }, (ctx) =>
          ctrl.login(ctx),
        );
        routes.post("/api/auth/refresh", { schema: { body: refreshBodySchema } }, (ctx) =>
          ctrl.refreshTokens(ctx),
        );
        routes.get("/api/auth/me", { middleware: [authGuard.handle] }, (ctx) => ctrl.me(ctx));
        routes.post("/api/auth/logout", { middleware: [authGuard.handle] }, (ctx) =>
          ctrl.logout(ctx),
        );
        routes.post("/api/auth/logout-all", { middleware: [authGuard.handle] }, (ctx) =>
          ctrl.logoutAll(ctx),
        );

        routes.post("/api/session/login", { schema: { body: loginBodySchema } }, (ctx) =>
          ctrl.sessionLogin(ctx),
        );
        routes.get("/api/session/me", { middleware: [authGuard.handle] }, (ctx) => ctrl.me(ctx));
        routes.post("/api/session/logout", { middleware: [authGuard.handle] }, (ctx) =>
          ctrl.sessionLogout(ctx),
        );

        routes.get(
          "/api/admin/users",
          { middleware: [authGuard.handle, authzGuard.requireRole("admin")] },
          (ctx) => ctrl.listUsers(ctx),
        );
        routes.get(
          "/api/reports",
          { middleware: [authGuard.handle, authzGuard.requirePermission("reports.read")] },
          (ctx) => ctrl.readReports(ctx),
        );
        routes.post(
          "/api/reports/export",
          {
            middleware: [
              authGuard.handle,
              authzGuard.requirePermissions(["reports.read", "reports.export"], { mode: "all" }),
            ],
          },
          (ctx) => ctrl.exportReports(ctx),
        );
      },
    });
  }

  return defineFeature({
    name: "demo-auth-api",
    providers: [
      defineProvider({
        provide: USER_REPOSITORY_TOKEN,
        scope: "singleton",
        useValue: options.users,
      }),
    ],
    routes(routes, container) {
      const users = container.get(USER_REPOSITORY_TOKEN);
      const hasher = container.get(PASSWORD_HASHER_TOKEN);
      const jwt = container.get(JwtAuthService);
      const refresh = container.get(RefreshTokenService);
      const sessions = container.get(SessionService);
      const revocation = container.get(REVOCATION_STORE_TOKEN);

      routes.post("/api/auth/register", { schema: { body: registerBodySchema } }, async (ctx) => {
        const body = ctx.validated.body;
        const existing = await users.findByEmail(body.email);
        if (existing !== undefined) {
          throw new ConflictError("Email is already registered.", { code: "AUTH_EMAIL_TAKEN" });
        }

        const passwordHash = await hasher.hash(body.password);
        const user = await users.create({
          email: body.email,
          name: body.name,
          passwordHash,
          roles: ["member"],
        });

        const accessToken = await jwt.signAccessToken({
          claims: { email: user.email, name: user.name },
          permissions: user.permissions,
          roles: user.roles,
          subject: user.id,
        });
        const issuedRefresh = await refresh.issue({ userId: user.id });

        return ctx.json(
          {
            accessToken,
            refreshToken: issuedRefresh.refreshToken,
            user: toPublicUser(user),
          },
          201,
        );
      });

      routes.post("/api/auth/login", { schema: { body: loginBodySchema } }, async (ctx) => {
        const body = ctx.validated.body;
        const user = await users.findByEmail(body.email);
        if (user === undefined || !(await hasher.verify(body.password, user.passwordHash))) {
          throw new UnauthorizedError("Invalid email or password.", {
            code: "AUTH_INVALID_CREDENTIALS",
          });
        }

        if (hasher.needsRehash(user.passwordHash)) {
          await users.updatePasswordHash(user.id, await hasher.hash(body.password));
        }

        const accessToken = await jwt.signAccessToken({
          claims: { email: user.email, name: user.name },
          permissions: user.permissions,
          roles: user.roles,
          subject: user.id,
        });
        const issuedRefresh = await refresh.issue({ userId: user.id });

        return ctx.json({
          accessToken,
          refreshToken: issuedRefresh.refreshToken,
          user: toPublicUser(user),
        });
      });

      routes.post("/api/auth/refresh", { schema: { body: refreshBodySchema } }, async (ctx) => {
        const body = ctx.validated.body;
        const rotated = await refresh.rotate(body.refreshToken);
        const user = await users.findById(rotated.record.userId);
        if (user === undefined) {
          throw new UnauthorizedError("User account no longer exists.");
        }

        const accessToken = await jwt.signAccessToken({
          claims: { email: user.email, name: user.name },
          permissions: user.permissions,
          roles: user.roles,
          subject: user.id,
        });

        return ctx.json({
          accessToken,
          refreshToken: rotated.refreshToken,
        });
      });

      routes.get("/api/auth/me", { middleware: [authenticate()] }, async (ctx) => {
        const principal = getAuthPrincipal(ctx);
        const user = await users.findById(principal.subject);
        if (user === undefined) {
          throw new UnauthorizedError("User account no longer exists.");
        }
        return ctx.json({
          authMethod: principal.authMethod,
          user: toPublicUser(user),
        });
      });

      routes.post("/api/auth/logout", { middleware: [authenticate()] }, async (ctx) => {
        const principal = getAuthPrincipal(ctx);
        if (principal.tokenId !== undefined) {
          await revocation.revokeToken(principal.tokenId, principal.expiresAt, "user_logout");
        }
        const parsedBody = (await ctx.readJson<{ refreshToken?: string }>().catch(() => ({}))) as {
          refreshToken?: string;
        };
        if (typeof parsedBody.refreshToken === "string") {
          await refresh.revoke(parsedBody.refreshToken, "user_logout", true);
        }
        return ctx.json({ loggedOut: true });
      });

      routes.post("/api/auth/logout-all", { middleware: [authenticate()] }, async (ctx) => {
        const principal = getAuthPrincipal(ctx);
        await revocation.revokeUser(principal.subject, Date.now(), "logout_all");
        await refresh.revokeAllForUser(principal.subject, "logout_all");
        await sessions.destroyAllUserSessions(principal.subject);
        return ctx.json({ loggedOutAll: true });
      });

      routes.post("/api/session/login", { schema: { body: loginBodySchema } }, async (ctx) => {
        const body = ctx.validated.body;
        const user = await users.findByEmail(body.email);
        if (user === undefined || !(await hasher.verify(body.password, user.passwordHash))) {
          throw new UnauthorizedError("Invalid email or password.", {
            code: "AUTH_INVALID_CREDENTIALS",
          });
        }
        const session = await sessions.createSession({
          data: { email: user.email, name: user.name },
          permissions: user.permissions,
          roles: user.roles,
          userId: user.id,
        });
        return ctx.json(
          { user: toPublicUser(user) },
          { headers: { "set-cookie": session.setCookieHeader }, statusCode: 200 },
        );
      });

      routes.get("/api/session/me", { middleware: [authenticate()] }, async (ctx) => {
        const principal = getAuthPrincipal(ctx);
        const user = await users.findById(principal.subject);
        if (user === undefined) {
          throw new UnauthorizedError("User account no longer exists.");
        }
        return ctx.json({
          authMethod: principal.authMethod,
          user: toPublicUser(user),
        });
      });

      routes.post("/api/session/logout", { middleware: [authenticate()] }, async (ctx) => {
        const session = getSessionContext(ctx);
        const clearCookie =
          session !== undefined
            ? await sessions.destroySession(session.sessionId)
            : sessions.serializeLogoutCookie();
        return ctx.json(
          { loggedOut: true },
          { headers: { "set-cookie": clearCookie }, statusCode: 200 },
        );
      });

      routes.get(
        "/api/admin/users",
        { middleware: [authenticate(), requireRole("admin")] },
        async (ctx) => {
          const all = await users.listAll();
          return ctx.json({ users: all.map(toPublicUser) });
        },
      );

      routes.get(
        "/api/reports",
        { middleware: [authenticate(), requirePermission("reports.read")] },
        (ctx) => {
          const principal = getAuthPrincipal(ctx);
          return ctx.json({
            items: [{ id: "rep-1", title: "Monthly Auth Audit" }],
            requestedBy: principal.subject,
          });
        },
      );

      routes.post(
        "/api/reports/export",
        {
          middleware: [
            authenticate(),
            requirePermissions(["reports.read", "reports.export"], { mode: "all" }),
          ],
        },
        (ctx) => {
          const principal = getAuthPrincipal(ctx);
          return ctx.json({
            exported: true,
            requestedBy: principal.subject,
          });
        },
      );
    },
  });
}
