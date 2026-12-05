import { describe, expect, it } from "vitest";

import {
  createApplication,
  createToken,
  defineFeature,
  defineProvider,
  FeatureActionError,
  FeatureCycleError,
  FeatureDuplicateError,
  FeatureVisibilityError,
  isToken,
  ProviderCycleError,
  ProviderDuplicateError,
  ProviderMetadataError,
  ProviderMissingError,
  ProviderOverrideError,
  ProviderScopeError,
  tokenName,
  type FeatureDefinition,
} from "../packages/core/src/index.js";

async function getInitializationCause(app: { initialize: () => Promise<void> }): Promise<unknown> {
  try {
    await app.initialize();
    throw new Error("Expected initialization to fail, but it succeeded.");
  } catch (error: unknown) {
    if (error instanceof Error && error.cause !== undefined) {
      return error.cause;
    }
    return error;
  }
}

describe("Phase 06 — Tokens & Metadata", () => {
  it("creates branded, typed tokens with descriptions", () => {
    interface Database {
      query(): string;
    }
    const dbToken = createToken<Database>("database");

    expect(isToken(dbToken)).toBe(true);
    expect(dbToken.description).toBe("database");
    expect(tokenName(dbToken)).toBe("database");
    expect(dbToken.toString()).toBe("Token(database)");
    expect(isToken({})).toBe(false);
    expect(isToken("not-a-token")).toBe(false);
  });

  it("rejects empty token descriptions", () => {
    expect(() => createToken("")).toThrow(TypeError);
    expect(() => createToken("   ")).toThrow(TypeError);
  });

  it("formats token names correctly for functions, symbols, and strings", () => {
    class MyService {
      readonly name = "my-service";
    }
    const mySymbol = Symbol("customSymbol");

    expect(tokenName(MyService)).toBe("MyService");
    expect(tokenName(mySymbol)).toBe("Symbol(customSymbol)");
    expect(tokenName("config.port")).toBe("config.port");
  });

  it("enforces dependency metadata on classes with constructor parameters", async () => {
    class ParameterizedClass {
      readonly dep1: unknown;
      readonly dep2: unknown;
      constructor(dep1: unknown, dep2: unknown) {
        this.dep1 = dep1;
        this.dep2 = dep2;
      }
    }

    const app = createApplication({
      configuration: { input: {}, validate: (x) => x },
      providers: [ParameterizedClass],
    });

    const cause = await getInitializationCause(app);
    expect(cause).toBeInstanceOf(ProviderMetadataError);
  });

  it("supports classes without constructor parameters without explicit metadata", async () => {
    class ZeroArgClass {
      value = 42;
    }

    const app = createApplication({
      configuration: { input: {}, validate: (x) => x },
      providers: [ZeroArgClass],
    });

    await app.initialize();
    expect(app.container?.get(ZeroArgClass).value).toBe(42);
    await app.shutdown();
  });

  it("supports static readonly inject metadata on classes", async () => {
    const configToken = createToken<{ port: number }>("config");

    class Service {
      static readonly inject = [configToken] as const;
      constructor(readonly config: { port: number }) {}
    }

    const app = createApplication({
      configuration: { input: {}, validate: (x) => x },
      providers: [defineProvider({ provide: configToken, useValue: { port: 8080 } }), Service],
    });

    await app.initialize();
    const service = app.container?.get(Service);
    expect(service?.config.port).toBe(8080);
    await app.shutdown();
  });

  it("supports defineProvider with useClass and explicit inject", async () => {
    class PureClass {
      constructor(readonly value: string) {}
    }

    const strToken = createToken<string>("str");

    const app = createApplication({
      configuration: { input: {}, validate: (x) => x },
      providers: [
        defineProvider({ provide: strToken, useValue: "hello" }),
        defineProvider({
          inject: [strToken],
          provide: PureClass,
          useClass: PureClass,
        }),
      ],
    });

    await app.initialize();
    expect(app.container?.get(PureClass).value).toBe("hello");
    await app.shutdown();
  });

  it("supports alias providers with useExisting", async () => {
    const originalToken = createToken<string>("original");
    const aliasToken = createToken<string>("alias");

    const app = createApplication({
      configuration: { input: {}, validate: (x) => x },
      providers: [
        defineProvider({ provide: originalToken, useValue: "aliased value" }),
        defineProvider({ provide: aliasToken, useExisting: originalToken }),
      ],
    });

    await app.initialize();
    expect(app.container?.get(aliasToken)).toBe("aliased value");
    await app.shutdown();
  });

  it("rejects invalid options in defineProvider", () => {
    expect(() => defineProvider({} as unknown as Parameters<typeof defineProvider>[0])).toThrow(
      TypeError,
    );
  });

  it("rejects empty feature names", () => {
    expect(() => defineFeature({ name: "" })).toThrow(TypeError);
    expect(() => defineFeature({ name: "   " })).toThrow(TypeError);
  });
});

describe("Phase 06 — Scopes & Resolution Invariants", () => {
  it("resolves singletons once and caches them", async () => {
    let callCount = 0;
    class Counter {
      readonly id = ++callCount;
    }

    const app = createApplication({
      configuration: { input: {}, validate: (x) => x },
      providers: [Counter],
    });

    await app.initialize();
    const first = app.container?.get(Counter);
    const second = app.container?.get(Counter);
    expect(first).toBe(second);
    expect(first?.id).toBe(1);
    await app.shutdown();
  });

  it("resolves transient providers anew upon each resolution", async () => {
    let callCount = 0;
    const token = createToken<{ id: number }>("transient.counter");

    const app = createApplication({
      configuration: { input: {}, validate: (x) => x },
      providers: [
        defineProvider({
          factory: () => ({ id: ++callCount }),
          provide: token,
          scope: "transient",
        }),
      ],
    });

    await app.initialize();
    const first = app.container?.get(token);
    const second = app.container?.get(token);
    expect(first?.id).toBe(1);
    expect(second?.id).toBe(2);
    expect(first).not.toBe(second);
    await app.shutdown();
  });

  it("resolves request-scoped providers within request containers", async () => {
    let callCount = 0;
    const token = createToken<{ id: number }>("request.item");
    const disposed: number[] = [];

    const app = createApplication({
      configuration: { input: {}, validate: (x) => x },
      providers: [
        defineProvider({
          dispose: (item) => disposed.push(item.id),
          factory: () => ({ id: ++callCount }),
          provide: token,
          scope: "request",
        }),
      ],
    });

    await app.initialize();
    const container = app.container;
    expect(container).toBeDefined();
    if (container === undefined) {
      return;
    }

    // Resolving request scope from app container directly must fail
    expect(() => container.get(token)).toThrow(ProviderScopeError);

    // Within a request container:
    const req1 = container.createRequestScope();
    const val1 = req1.get(token);
    const val2 = req1.get(token);
    expect(val1).toBe(val2);
    expect(val1.id).toBe(1);

    const req2 = container.createRequestScope();
    const val3 = req2.get(token);
    expect(val3.id).toBe(2);

    await req1.dispose();
    expect(disposed).toEqual([1]);
    expect(() => req1.get(token)).toThrow(ProviderMissingError);

    await req2.dispose();
    expect(disposed).toEqual([1, 2]);

    await app.shutdown();
  });

  it("rejects singleton depending on request-scoped provider (scope violation)", async () => {
    const requestToken = createToken<string>("request.token");

    class InvalidSingleton {
      static readonly inject = [requestToken] as const;
      constructor(readonly req: string) {}
    }

    const app = createApplication({
      configuration: { input: {}, validate: (x) => x },
      providers: [
        defineProvider({
          factory: () => "request-data",
          provide: requestToken,
          scope: "request",
        }),
        InvalidSingleton,
      ],
    });

    const cause = await getInitializationCause(app);
    expect(cause).toBeInstanceOf(ProviderScopeError);
  });
});

describe("Phase 06 — Cycle & Missing Dependency Diagnostics", () => {
  it("detects circular provider dependencies and prints the full cycle path", async () => {
    const a = createToken("a");
    const b = createToken("b");
    const c = createToken("c");

    const app = createApplication({
      configuration: { input: {}, validate: (x) => x },
      providers: [
        defineProvider({ factory: () => ({}), inject: [b], provide: a }),
        defineProvider({ factory: () => ({}), inject: [c], provide: b }),
        defineProvider({ factory: () => ({}), inject: [a], provide: c }),
      ],
    });

    const cause = (await getInitializationCause(app)) as ProviderCycleError;
    expect(cause).toBeInstanceOf(ProviderCycleError);
    expect(cause.code).toBe("ROVIX_CORE_PROVIDER_CYCLE");
    expect(cause.context["path"]).toBe("a -> b -> c -> a");
  });

  it("reports missing dependencies with the complete safe path", async () => {
    const root = createToken("root");
    const leaf = createToken("missingLeaf");

    const app = createApplication({
      configuration: { input: {}, validate: (x) => x },
      providers: [defineProvider({ factory: () => ({}), inject: [leaf], provide: root })],
    });

    const cause = (await getInitializationCause(app)) as ProviderMissingError;
    expect(cause).toBeInstanceOf(ProviderMissingError);
    expect(cause.code).toBe("ROVIX_CORE_PROVIDER_MISSING");
    expect(cause.context["path"]).toBe("root -> missingLeaf");
  });

  it("rejects duplicate provider registration", async () => {
    const token = createToken("duplicate");

    const app = createApplication({
      configuration: { input: {}, validate: (x) => x },
      providers: [
        defineProvider({ provide: token, useValue: 1 }),
        defineProvider({ provide: token, useValue: 2 }),
      ],
    });

    const cause = await getInitializationCause(app);
    expect(cause).toBeInstanceOf(ProviderDuplicateError);
  });
});

describe("Phase 06 — Feature Boundaries & Visibility", () => {
  it("permits consuming exported providers from declared feature dependencies", async () => {
    const dbToken = createToken<{ query: () => string }>("database.client");

    const databaseFeature = defineFeature({
      exports: [dbToken],
      name: "database",
      providers: [
        defineProvider({
          provide: dbToken,
          useValue: { query: () => "results" },
        }),
      ],
    });

    class UsersService {
      static readonly inject = [dbToken] as const;
      constructor(readonly db: { query: () => string }) {}
    }

    const usersFeature = defineFeature({
      dependencies: [databaseFeature],
      exports: [UsersService],
      name: "users",
      providers: [UsersService],
    });

    const app = createApplication({
      configuration: { input: {}, validate: (x) => x },
      features: [databaseFeature, usersFeature],
    });

    await app.initialize();
    const service = app.container?.get(UsersService);
    expect(service?.db.query()).toBe("results");
    await app.shutdown();
  });

  it("rejects consuming unexported (private) providers from another feature", async () => {
    const privateHelperToken = createToken("private.helper");

    const featureA = defineFeature({
      exports: [], // private!
      name: "featureA",
      providers: [defineProvider({ provide: privateHelperToken, useValue: "secret" })],
    });

    class ServiceB {
      static readonly inject = [privateHelperToken] as const;
      constructor(readonly secret: string) {}
    }

    const featureB = defineFeature({
      dependencies: [featureA],
      name: "featureB",
      providers: [ServiceB],
    });

    const app = createApplication({
      configuration: { input: {}, validate: (x) => x },
      features: [featureA, featureB],
    });

    const cause = await getInitializationCause(app);
    expect(cause).toBeInstanceOf(FeatureVisibilityError);
  });

  it("rejects consuming exported provider without declaring the dependency", async () => {
    const publicToken = createToken("public.token");

    const featureA = defineFeature({
      exports: [publicToken],
      name: "featureA",
      providers: [defineProvider({ provide: publicToken, useValue: "public" })],
    });

    class ServiceB {
      static readonly inject = [publicToken] as const;
      constructor(readonly pub: string) {}
    }

    const featureB = defineFeature({
      dependencies: [], // did not declare featureA!
      name: "featureB",
      providers: [ServiceB],
    });

    const app = createApplication({
      configuration: { input: {}, validate: (x) => x },
      features: [featureA, featureB],
    });

    const cause = await getInitializationCause(app);
    expect(cause).toBeInstanceOf(FeatureVisibilityError);
  });

  it("allows consuming exported providers from global features without explicit dependency", async () => {
    const logToken = createToken<{ log: (msg: string) => void }>("logger");

    const loggerFeature = defineFeature({
      exports: [logToken],
      global: true,
      name: "logger",
      providers: [defineProvider({ provide: logToken, useValue: { log: () => {} } })],
    });

    class AnyService {
      static readonly inject = [logToken] as const;
      constructor(readonly logger: { log: (msg: string) => void }) {}
    }

    const appFeature = defineFeature({
      dependencies: [], // No explicit dependency needed because logger is global
      name: "appFeature",
      providers: [AnyService],
    });

    const app = createApplication({
      configuration: { input: {}, validate: (x) => x },
      features: [loggerFeature, appFeature],
    });

    await app.initialize();
    expect(app.container?.get(AnyService).logger).toBeDefined();
    await app.shutdown();
  });

  it("detects circular feature dependencies", async () => {
    const featureList: FeatureDefinition[] = [];

    const featureA = defineFeature({
      name: "featureA",
      get dependencies(): readonly FeatureDefinition[] {
        return featureList.filter((f) => f.name === "featureB");
      },
    });

    const featureB = defineFeature({
      name: "featureB",
      get dependencies(): readonly FeatureDefinition[] {
        return featureList.filter((f) => f.name === "featureA");
      },
    });

    featureList.push(featureA, featureB);

    const app = createApplication({
      configuration: { input: {}, validate: (x) => x },
      features: [featureA, featureB],
    });

    const cause = await getInitializationCause(app);
    expect(cause).toBeInstanceOf(FeatureCycleError);
  });

  it("rejects duplicate feature names", async () => {
    const f1 = defineFeature({ name: "myFeature" });
    const f2 = defineFeature({ name: "myFeature" });

    const app = createApplication({
      configuration: { input: {}, validate: (x) => x },
      features: [f1, f2],
    });

    const cause = await getInitializationCause(app);
    expect(cause).toBeInstanceOf(FeatureDuplicateError);
  });
});

describe("Phase 06 — Overrides & Application Isolation", () => {
  it("allows disabling a feature via overrides", async () => {
    const optToken = createToken("optional.token");
    const optionalFeature = defineFeature({
      name: "optional",
      providers: [defineProvider({ provide: optToken, useValue: "enabled" })],
    });

    const app = createApplication({
      configuration: { input: {}, validate: (x) => x },
      features: [optionalFeature],
      overrides: [{ action: "disable", feature: "optional" }],
    });

    await app.initialize();
    expect(app.container?.has(optToken)).toBe(false);
    await app.shutdown();
  });

  it("allows replacing a provider with a mock value", async () => {
    const serviceToken = createToken<{ get(): string }>("service");
    const defaultFeature = defineFeature({
      name: "serviceFeature",
      providers: [
        defineProvider({
          provide: serviceToken,
          useValue: { get: () => "real" },
        }),
      ],
    });

    const app = createApplication({
      configuration: { input: {}, validate: (x) => x },
      features: [defaultFeature],
      overrides: [
        {
          action: "replace",
          token: serviceToken,
          useValue: { get: () => "mocked" },
        },
      ],
    });

    await app.initialize();
    expect(app.container?.get(serviceToken).get()).toBe("mocked");
    await app.shutdown();
  });

  it("rejects overriding a provider marked final", async () => {
    const securityToken = createToken("security.validator");
    const securityFeature = defineFeature({
      name: "security",
      providers: [
        defineProvider({
          final: true,
          provide: securityToken,
          useValue: "immutable",
        }),
      ],
    });

    const app = createApplication({
      configuration: { input: {}, validate: (x) => x },
      features: [securityFeature],
      overrides: [
        {
          action: "replace",
          token: securityToken,
          useValue: "tampered",
        },
      ],
    });

    const cause = await getInitializationCause(app);
    expect(cause).toBeInstanceOf(ProviderOverrideError);
  });

  it("maintains strict isolation between two concurrent applications", async () => {
    const configToken = createToken<{ env: string }>("env.config");

    const app1 = createApplication({
      configuration: { input: {}, validate: (x) => x },
      providers: [defineProvider({ provide: configToken, useValue: { env: "app1" } })],
    });

    const app2 = createApplication({
      configuration: { input: {}, validate: (x) => x },
      providers: [defineProvider({ provide: configToken, useValue: { env: "app2" } })],
    });

    await Promise.all([app1.initialize(), app2.initialize()]);

    expect(app1.container?.get(configToken).env).toBe("app1");
    expect(app2.container?.get(configToken).env).toBe("app2");

    await Promise.all([app1.shutdown(), app2.shutdown()]);
  });
});

describe("Phase 06 — Route Compilation & Controller Method Binding", () => {
  it("guarantees controller method 'this' binding for class controllers", async () => {
    class Service {
      value = "hello from service";
    }

    class Controller {
      static readonly inject = [Service] as const;
      constructor(readonly service: Service) {}

      action(context: { id: string }) {
        // Must be able to read `this.service` without `TypeError: Cannot read properties of undefined`
        return { message: `${this.service.value} - id:${context.id}` };
      }
    }

    const feature = defineFeature({
      name: "classFeature",
      providers: [Service, Controller],
      routes: {
        controller: Controller,
        prefix: "/api",
        routes: {
          "GET /item/:id": "action",
        },
      },
    });

    const app = createApplication({
      configuration: { input: {}, validate: (x) => x },
      features: [feature],
    });

    await app.initialize();
    expect(app.routes).toHaveLength(1);
    const route = app.routes[0];
    expect(route).toBeDefined();
    if (route === undefined) {
      return;
    }
    expect(route.method).toBe("GET");
    expect(route.path).toBe("/api/item/:id");

    // Execute compiled route handler
    const response = (await route.handler({ id: "123" })) as { message: string };
    expect(response.message).toBe("hello from service - id:123");

    await app.shutdown();
  });

  it("throws FeatureActionError when controller method does not exist", async () => {
    class Controller {
      readonly dummy = 1;
    }

    const feature = defineFeature({
      name: "badControllerFeature",
      providers: [Controller],
      routes: {
        controller: Controller,
        routes: {
          // @ts-expect-error Intentional invalid method name to verify runtime FeatureActionError
          "GET /test": "nonExistentMethod",
        },
      },
    });

    const app = createApplication({
      configuration: { input: {}, validate: (x) => x },
      features: [feature],
    });

    const cause = await getInitializationCause(app);
    expect(cause).toBeInstanceOf(FeatureActionError);
  });

  it("provides type-safe FeatureHandlerContext to functional route handlers", async () => {
    const repoToken = createToken<{ findById: (id: string) => string }>("repo");

    interface UsersContext {
      repo: { findById: (id: string) => string };
    }

    // Functional service
    const findUser = (ctx: UsersContext, id: string) => ctx.repo.findById(id);

    // Functional handler
    const getUserHandler = (ctx: { context: UsersContext; params: { id: string } }) => {
      const name = findUser(ctx.context, ctx.params.id);
      return { body: name, statusCode: 200 };
    };

    const usersFeature = defineFeature<UsersContext>({
      context: (container) => ({
        repo: container.get(repoToken),
      }),
      name: "usersFunctional",
      providers: [
        defineProvider({
          provide: repoToken,
          useValue: { findById: (id) => `User_${id}` },
        }),
      ],
      routes: {
        prefix: "/users",
        routes: {
          "GET /:id": getUserHandler,
        },
      },
    });

    const app = createApplication({
      configuration: { input: {}, validate: (x) => x },
      features: [usersFeature],
    });

    await app.initialize();
    expect(app.routes).toHaveLength(1);
    const route = app.routes[0];
    expect(route).toBeDefined();
    if (route === undefined) {
      return;
    }

    const response = (await route.handler({ params: { id: "42" } })) as {
      body: string;
      statusCode: number;
    };
    expect(response.statusCode).toBe(200);
    expect(response.body).toBe("User_42");

    await app.shutdown();
  });

  it("supports route-level middleware and expanded route object definitions", async () => {
    class Controller {
      get() {
        return { ok: true };
      }
    }

    const feature = defineFeature({
      middleware: ["featureMiddleware"],
      name: "middlewareFeature",
      providers: [Controller],
      routes: {
        controller: Controller,
        routes: {
          "GET /test": {
            action: "get",
            middleware: ["routeMiddleware"],
          },
        },
      },
    });

    const app = createApplication({
      configuration: { input: {}, validate: (x) => x },
      features: [feature],
    });

    await app.initialize();
    expect(app.routes[0]?.middleware).toEqual(["featureMiddleware", "routeMiddleware"]);
    await app.shutdown();
  });

  it("rejects invalid route key format", async () => {
    const feature = defineFeature({
      name: "badRouteKeyFeature",
      routes: {
        routes: {
          INVALID_KEY_NO_PATH: () => ({}),
        },
      },
    });

    const app = createApplication({
      configuration: { input: {}, validate: (x) => x },
      features: [feature],
    });

    const cause = await getInitializationCause(app);
    expect(cause).toBeInstanceOf(TypeError);
  });

  it("rejects route with invalid handler or action", async () => {
    const feature = defineFeature({
      name: "badRouteValueFeature",
      routes: {
        routes: {
          "GET /test": 12345,
        },
      },
    });

    const app = createApplication({
      configuration: { input: {}, validate: (x) => x },
      features: [feature],
    });

    const cause = await getInitializationCause(app);
    expect(cause).toBeInstanceOf(TypeError);
  });
});

describe("Phase 06 — Lifecycle, Rollback & Reverse Disposal", () => {
  it("rolls back already initialized providers in reverse topological order if startup fails", async () => {
    const order: string[] = [];

    const first = createToken("first");
    const second = createToken("second");

    const app = createApplication({
      configuration: { input: {}, validate: (x) => x },
      providers: [
        defineProvider({
          dispose: () => {
            order.push("dispose:first");
          },
          initialize: () => {
            order.push("init:first");
          },
          provide: first,
          useValue: { name: "first" },
        }),
        defineProvider({
          dispose: () => {
            order.push("dispose:second");
          },
          initialize: () => {
            order.push("init:second");
            throw new Error("Startup explosion in second provider");
          },
          inject: [first],
          provide: second,
          useValue: { name: "second" },
        }),
      ],
    });

    await expect(() => app.initialize()).rejects.toThrow();
    expect(order).toEqual(["init:first", "init:second", "dispose:second", "dispose:first"]);
    expect(app.state).toBe("failed");
  });

  it("disposes features and providers in reverse order on graceful shutdown", async () => {
    const order: string[] = [];

    const dbToken = createToken("db");
    const dbFeature = defineFeature({
      dispose: () => {
        order.push("dispose:dbFeature");
      },
      name: "dbFeature",
      providers: [
        defineProvider({
          dispose: () => {
            order.push("dispose:dbProvider");
          },
          provide: dbToken,
          useValue: { status: "connected" },
        }),
      ],
    });

    const userFeature = defineFeature({
      dependencies: [dbFeature],
      dispose: () => {
        order.push("dispose:userFeature");
      },
      name: "userFeature",
      providers: [
        defineProvider({
          dispose: () => {
            order.push("dispose:userProvider");
          },
          inject: [dbToken],
          provide: createToken("userService"),
          useValue: {},
        }),
      ],
    });

    const app = createApplication({
      configuration: { input: {}, validate: (x) => x },
      features: [dbFeature, userFeature],
    });

    await app.initialize();
    expect(app.state).toBe("ready");

    await app.shutdown();
    expect(app.state).toBe("stopped");

    // Reverse order: user feature/providers disposed before database
    expect(order.indexOf("dispose:userProvider")).toBeLessThan(order.indexOf("dispose:dbProvider"));
    expect(order.indexOf("dispose:userFeature")).toBeLessThan(order.indexOf("dispose:dbFeature"));
  });
});
