# Class-Based Authentication

## 1. What It Does

Every RovixJS authentication capability has full class-based DI parity using `static readonly inject` (zero decorators, zero `reflect-metadata`): `JwtAuthService`, `RefreshTokenService`, `SessionService`, `PasswordHasherService`, `AuthService`, `AuthGuard`, `AuthorizationService`, and `AuthorizationGuard`.

## 2. Complete Class-Based Application Example

**File:** `src/class-auth-app.ts`

```ts
import {
  AUTH_CONTEXT_TOKEN,
  AuthGuard,
  AuthorizationGuard,
  PASSWORD_HASHER_TOKEN,
  PasswordHasherService,
  createAuthFeature,
  createRbacPolicy,
  getAuthPrincipal,
  type MutableAuthContext,
} from "@rovixjs/auth";
import {
  JWT_AUTH_TOKEN,
  JwtAuthService,
  createJwtAuth,
  createJwtStrategy,
} from "@rovixjs/auth-jwt";
import { defineProvider } from "@rovixjs/core";
import { createApp, defineFeature, type NodeHttpRequest, type RouteContext } from "@rovixjs/node";
import { withTestServer } from "@rovixjs/testing";

const jwt = createJwtAuth({
  secret: "class-based-jwt-secret-at-least-32-bytes!",
});

class AuthController {
  static readonly inject = [PASSWORD_HASHER_TOKEN, JWT_AUTH_TOKEN] as const;
  readonly #hasher: PasswordHasherService;
  readonly #jwt: JwtAuthService;

  constructor(hasher: PasswordHasherService, jwt: JwtAuthService) {
    this.#hasher = hasher;
    this.#jwt = jwt;
  }

  async login(ctx: RouteContext<NodeHttpRequest>) {
    const body = await ctx.readJson<{ password: string }>();
    const expectedHash = await this.#hasher.hash("ClassPassword!123");
    if (!(await this.#hasher.verify(body.password, expectedHash))) {
      return ctx.json({ error: "Unauthorized" }, 401);
    }
    const token = await this.#jwt.signAccessToken({
      permissions: ["users.manage"],
      roles: ["admin"],
      subject: "class-user-1",
    });
    return ctx.json({ token });
  }

  me(ctx: RouteContext<NodeHttpRequest>) {
    const principal = getAuthPrincipal(ctx);
    const reqContext = (
      ctx.container as { get(token: typeof AUTH_CONTEXT_TOKEN): MutableAuthContext }
    ).get(AUTH_CONTEXT_TOKEN);
    return ctx.json({
      authenticated: reqContext.authenticated,
      subject: principal.subject,
    });
  }
}

const app = createApp({
  features: [
    createAuthFeature({
      passwordHasher: { algorithm: "scrypt", scrypt: { cost: 16_384, keyLength: 32 } },
      rbac: createRbacPolicy({ roles: { admin: ["users.manage"] } }),
      strategy: createJwtStrategy(jwt),
    }),
    defineFeature({
      name: "auth-endpoints",
      providers: [
        defineProvider({ provide: JWT_AUTH_TOKEN, scope: "singleton", useValue: jwt }),
        AuthController,
      ],
      routes(routes, container) {
        const ctrl = container.get(AuthController);
        const authGuard = container.get(AuthGuard);
        const authzGuard = container.get(AuthorizationGuard);

        routes.post("/login", (ctx) => ctrl.login(ctx));
        routes.get("/me", { middleware: [authGuard.handle] }, (ctx) => ctrl.me(ctx));
        routes.get(
          "/admin",
          { middleware: [authGuard.handle, authzGuard.requireRole("admin")] },
          (ctx) => ctx.json({ ok: true }),
        );
      },
    }),
  ],
  observability: false,
  rateLimit: false,
});

await withTestServer(app, async ({ client }) => {
  const login = await client.post("/login", { json: { password: "ClassPassword!123" } });
  const { token } = login.json<{ token: string }>();
  const me = await client.get("/me", { headers: { authorization: `Bearer ${token}` } });
  const admin = await client.get("/admin", { headers: { authorization: `Bearer ${token}` } });
  console.log("Class /me:", me.statusCode, me.json());
  console.log("Class /admin:", admin.statusCode, admin.json());
});
```

## 3. Related Guides

- [Functional Authentication](./functional-authentication.md)
- [Dependency Injection and Features](./dependency-injection-and-features.md)
