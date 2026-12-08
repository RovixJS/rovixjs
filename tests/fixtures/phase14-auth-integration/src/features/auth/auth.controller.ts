import {
  PASSWORD_HASHER_TOKEN,
  REVOCATION_STORE_TOKEN,
  getAuthPrincipal,
  type PasswordHasher,
  type RevocationStore,
} from "@rovixjs/auth";
import { JwtAuthService, RefreshTokenService } from "@rovixjs/auth-jwt";
import { SessionService, getSessionContext } from "@rovixjs/auth-session";
import {
  ConflictError,
  UnauthorizedError,
  getValidatedData,
  type ValidatedRequestData,
} from "@rovixjs/http";

import {
  type LoginPayload,
  type RefreshPayload,
  type RegisterPayload,
} from "../../schemas/auth.schemas.js";
import {
  USER_REPOSITORY_TOKEN,
  type UserRecord,
  type UserRepository,
} from "../../storage/user-store.js";

import type { NodeHttpRequest, RouteContext } from "@rovixjs/node";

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

export class AuthController {
  static readonly inject = [
    USER_REPOSITORY_TOKEN,
    PASSWORD_HASHER_TOKEN,
    JwtAuthService,
    RefreshTokenService,
    SessionService,
    REVOCATION_STORE_TOKEN,
  ] as const;

  readonly #users: UserRepository;
  readonly #hasher: PasswordHasher;
  readonly #jwt: JwtAuthService;
  readonly #refresh: RefreshTokenService;
  readonly #sessions: SessionService;
  readonly #revocation: RevocationStore;

  constructor(
    users: UserRepository,
    hasher: PasswordHasher,
    jwt: JwtAuthService,
    refresh: RefreshTokenService,
    sessions: SessionService,
    revocation: RevocationStore,
  ) {
    this.#users = users;
    this.#hasher = hasher;
    this.#jwt = jwt;
    this.#refresh = refresh;
    this.#sessions = sessions;
    this.#revocation = revocation;
  }

  async register(ctx: RouteContext<NodeHttpRequest>) {
    const { body } = getValidatedData<ValidatedRequestData<RegisterPayload>>(ctx);
    const existing = await this.#users.findByEmail(body.email);
    if (existing !== undefined) {
      throw new ConflictError("Email is already registered.", { code: "AUTH_EMAIL_TAKEN" });
    }

    const passwordHash = await this.#hasher.hash(body.password);
    const user = await this.#users.create({
      email: body.email,
      name: body.name,
      passwordHash,
      roles: ["member"],
    });

    const accessToken = await this.#jwt.signAccessToken({
      claims: { email: user.email, name: user.name },
      permissions: user.permissions,
      roles: user.roles,
      subject: user.id,
    });
    const issuedRefresh = await this.#refresh.issue({ userId: user.id });

    return ctx.json(
      {
        accessToken,
        refreshToken: issuedRefresh.refreshToken,
        user: toPublicUser(user),
      },
      201,
    );
  }

  async login(ctx: RouteContext<NodeHttpRequest>) {
    const { body } = getValidatedData<ValidatedRequestData<LoginPayload>>(ctx);
    const user = await this.#users.findByEmail(body.email);
    if (user === undefined || !(await this.#hasher.verify(body.password, user.passwordHash))) {
      throw new UnauthorizedError("Invalid email or password.", {
        code: "AUTH_INVALID_CREDENTIALS",
      });
    }

    if (this.#hasher.needsRehash(user.passwordHash)) {
      await this.#users.updatePasswordHash(user.id, await this.#hasher.hash(body.password));
    }

    const accessToken = await this.#jwt.signAccessToken({
      claims: { email: user.email, name: user.name },
      permissions: user.permissions,
      roles: user.roles,
      subject: user.id,
    });
    const issuedRefresh = await this.#refresh.issue({ userId: user.id });

    return ctx.json({
      accessToken,
      refreshToken: issuedRefresh.refreshToken,
      user: toPublicUser(user),
    });
  }

  async refreshTokens(ctx: RouteContext<NodeHttpRequest>) {
    const { body } = getValidatedData<ValidatedRequestData<RefreshPayload>>(ctx);
    const rotated = await this.#refresh.rotate(body.refreshToken);
    const user = await this.#users.findById(rotated.record.userId);
    if (user === undefined) {
      throw new UnauthorizedError("User account no longer exists.");
    }

    const accessToken = await this.#jwt.signAccessToken({
      claims: { email: user.email, name: user.name },
      permissions: user.permissions,
      roles: user.roles,
      subject: user.id,
    });

    return ctx.json({
      accessToken,
      refreshToken: rotated.refreshToken,
    });
  }

  async me(ctx: RouteContext<NodeHttpRequest>) {
    const principal = getAuthPrincipal(ctx);
    const user = await this.#users.findById(principal.subject);
    if (user === undefined) {
      throw new UnauthorizedError("User account no longer exists.");
    }
    return ctx.json({
      authMethod: principal.authMethod,
      user: toPublicUser(user),
    });
  }

  async logout(ctx: RouteContext<NodeHttpRequest>) {
    const principal = getAuthPrincipal(ctx);
    if (principal.tokenId !== undefined) {
      await this.#revocation.revokeToken(principal.tokenId, principal.expiresAt, "user_logout");
    }

    const parsedBody = (await ctx.readJson<{ refreshToken?: string }>().catch(() => ({}))) as {
      refreshToken?: string;
    };
    if (typeof parsedBody.refreshToken === "string") {
      await this.#refresh.revoke(parsedBody.refreshToken, "user_logout", true);
    }

    return ctx.json({ loggedOut: true });
  }

  async logoutAll(ctx: RouteContext<NodeHttpRequest>) {
    const principal = getAuthPrincipal(ctx);
    await this.#revocation.revokeUser(principal.subject, Date.now(), "logout_all");
    await this.#refresh.revokeAllForUser(principal.subject, "logout_all");
    await this.#sessions.destroyAllUserSessions(principal.subject);
    return ctx.json({ loggedOutAll: true });
  }

  async sessionLogin(ctx: RouteContext<NodeHttpRequest>) {
    const { body } = getValidatedData<ValidatedRequestData<LoginPayload>>(ctx);
    const user = await this.#users.findByEmail(body.email);
    if (user === undefined || !(await this.#hasher.verify(body.password, user.passwordHash))) {
      throw new UnauthorizedError("Invalid email or password.", {
        code: "AUTH_INVALID_CREDENTIALS",
      });
    }

    const session = await this.#sessions.createSession({
      data: { email: user.email, name: user.name },
      permissions: user.permissions,
      roles: user.roles,
      userId: user.id,
    });

    return ctx.json(
      { user: toPublicUser(user) },
      { headers: { "set-cookie": session.setCookieHeader }, statusCode: 200 },
    );
  }

  async sessionLogout(ctx: RouteContext<NodeHttpRequest>) {
    const session = getSessionContext(ctx);
    const clearCookie =
      session !== undefined
        ? await this.#sessions.destroySession(session.sessionId)
        : this.#sessions.serializeLogoutCookie();
    return ctx.json(
      { loggedOut: true },
      { headers: { "set-cookie": clearCookie }, statusCode: 200 },
    );
  }

  async listUsers(ctx: RouteContext<NodeHttpRequest>) {
    const users = await this.#users.listAll();
    return ctx.json({ users: users.map(toPublicUser) });
  }

  readReports(ctx: RouteContext<NodeHttpRequest>) {
    const principal = getAuthPrincipal(ctx);
    return ctx.json({
      items: [{ id: "rep-1", title: "Monthly Auth Audit" }],
      requestedBy: principal.subject,
    });
  }

  exportReports(ctx: RouteContext<NodeHttpRequest>) {
    const principal = getAuthPrincipal(ctx);
    return ctx.json({
      exported: true,
      requestedBy: principal.subject,
    });
  }
}
