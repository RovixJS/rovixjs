import { describe, expect, it } from "vitest";

import {
  createApplication,
  defineFeature,
  type ApplicationContainer,
} from "../packages/core/src/index.js";
import {
  createPrismaFeature,
  getPrismaClient,
  getPrismaConnectionToken,
  getPrismaToken,
  isPrismaClientAvailable,
  type PrismaClientLike,
} from "../packages/db-prisma/src/index.js";

interface TestUser {
  readonly email: string;
  readonly id: string;
  readonly name: string;
}

class TestPrismaClient implements PrismaClientLike {
  connectCalls = 0;
  disconnectCalls = 0;
  shouldFailConnect = false;
  connectError?: Error;

  readonly user = {
    create: (args: {
      readonly data: { readonly email: string; readonly name: string };
    }): Promise<TestUser> => Promise.resolve({ id: "user-created-id", ...args.data }),

    findMany: (args?: {
      readonly where?: { readonly email?: string };
    }): Promise<readonly TestUser[]> => {
      const email = args?.where?.email ?? "alice@example.com";
      return Promise.resolve([{ email, id: "u-1", name: "Alice" }]);
    },
  };

  $connect(): Promise<void> {
    this.connectCalls += 1;
    if (this.shouldFailConnect) {
      return Promise.reject(
        this.connectError ??
          new Error("Failed connect to postgres://user:supersecret123@host:5432/db"),
      );
    }
    return Promise.resolve();
  }

  $disconnect(): Promise<void> {
    this.disconnectCalls += 1;
    return Promise.resolve();
  }

  lastQuery = "";

  $queryRawUnsafe(query: string): Promise<unknown> {
    this.lastQuery = query;
    return Promise.resolve([{ 1: 1 }]);
  }

  async $transaction<R>(
    arg: ((tx: TestPrismaClient) => Promise<R>) | readonly Promise<unknown>[],
  ): Promise<R> {
    if (typeof arg === "function") {
      return arg(this);
    }
    if (Array.isArray(arg)) {
      const results = await Promise.all(arg);
      return results as R;
    }
    throw new Error("Invalid transaction argument");
  }
}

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

describe("Phase 08.2 — Prisma Application Lifecycle Integration", () => {
  it("initializes Prisma feature, connects client, and disconnects on shutdown", async () => {
    const client = new TestPrismaClient();
    const prismaFeature = createPrismaFeature({
      client,
      name: "default",
      options: { datasourceUrl: "postgres://user:pass@localhost:5432/app" },
    });

    const app = createApplication({
      configuration: { input: {}, validate: (x) => x },
      features: [prismaFeature],
    });

    expect(client.connectCalls).toBe(0);

    await app.initialize();
    expect(app.state).toBe("ready");
    expect(client.connectCalls).toBe(1);

    const container = app.container as ApplicationContainer;
    const resolvedClient = getPrismaClient<TestPrismaClient>(container);
    expect(resolvedClient).toBe(client);
    expect(isPrismaClientAvailable(resolvedClient)).toBe(true);

    const users = await resolvedClient.user.findMany();
    expect(users).toHaveLength(1);
    expect(users[0]?.name).toBe("Alice");

    expect(client.disconnectCalls).toBe(0);
    await app.shutdown();
    expect(app.state).toBe("stopped");
    expect(client.disconnectCalls).toBe(1);

    // Repeated shutdown must not cause duplicate disconnect
    await app.shutdown();
    expect(client.disconnectCalls).toBe(1);
  });

  it("fails startup safely and triggers Core rollback when required connection fails", async () => {
    const client = new TestPrismaClient();
    client.shouldFailConnect = true;

    const prismaFeature = createPrismaFeature({
      client,
      name: "failing_prisma",
      options: {},
    });

    const app = createApplication({
      configuration: { input: {}, validate: (x) => x },
      features: [prismaFeature],
    });

    const cause = await getInitializationCause(app);
    expect(app.state).toBe("failed");
    expect(cause).toBeDefined();
    expect((cause as Error).name).toBe("DatabaseInitializationError");
    expect((cause as Error).message).toContain("failing_prisma");
    expect((cause as Error).message).not.toContain("supersecret123");
  });
});

describe("Phase 08.2 — Optional Connection Failure Semantics", () => {
  it("startup succeeds when optional connection fails, client reports unavailable and throws upon access", async () => {
    const client = new TestPrismaClient();
    client.shouldFailConnect = true;

    const optionalFeature = createPrismaFeature({
      client,
      name: "optional_db",
      optional: true,
      options: {},
    });

    const app = createApplication({
      configuration: { input: {}, validate: (x) => x },
      features: [optionalFeature],
    });

    await app.initialize();
    expect(app.state).toBe("ready");

    const container = app.container as ApplicationContainer;

    // getPrismaClient throws an actionable error immediately
    expect(() => getPrismaClient(container, "optional_db")).toThrow(
      'Prisma client "optional_db" is unavailable because the database connection failed to initialize',
    );

    // Resolving raw token gives an unavailable proxy
    const clientToken = getPrismaToken<TestPrismaClient>("optional_db");
    const rawClient = container.get(clientToken);
    expect(isPrismaClientAvailable(rawClient)).toBe(false);

    // Any property access or query on the unavailable client throws actionable error with cause
    expect(() => rawClient.user).toThrow(
      'Prisma client "optional_db" is unavailable because the database connection failed to initialize',
    );
    expect(() => rawClient.user).toThrow("Failed connect to postgres://user:***@host:5432/db");
    expect(() => rawClient.user).not.toThrow("supersecret123");

    // $connect and $transaction on unavailable client throw actionable errors
    expect(() => (rawClient as PrismaClientLike).$connect()).toThrow(
      'Prisma client "optional_db" is unavailable',
    );
    expect(() => (rawClient as PrismaClientLike).$transaction?.([])).toThrow(
      'Prisma client "optional_db" is unavailable',
    );

    // Promise resolution safety
    const resolvedProxy = await Promise.resolve(rawClient);
    expect(resolvedProxy).toBe(rawClient);

    // Serialization and string representation
    expect((rawClient as { toString(): string }).toString()).toBe(
      "UnavailablePrismaClient(optional_db)",
    );
    expect(JSON.stringify(rawClient)).toBe(
      JSON.stringify({ name: "optional_db", unavailable: true }),
    );

    // Connection ping reports unavailable
    const connectionToken = getPrismaConnectionToken<TestPrismaClient>("optional_db");
    const connection = container.get(connectionToken);
    expect(connection.state).toBe("failed");
    const health = await connection.ping();
    expect(health.status).toBe("unavailable");
    expect(health.error).toBe("ConnectionUnavailable");
    expect(health.message).toContain("Failed connect to postgres://user:***@host:5432/db");

    await app.shutdown();
    expect(app.state).toBe("stopped");
  });
});

describe("Phase 08.2 — Multiple Named Prisma Connections", () => {
  it("manages independent named Prisma clients with isolated tokens and lifecycles", async () => {
    const primaryClient = new TestPrismaClient();
    const analyticsClient = new TestPrismaClient();

    const primaryFeature = createPrismaFeature({
      client: primaryClient,
      name: "primary",
      options: { datasourceUrl: "postgres://localhost/primary" },
    });

    const analyticsFeature = createPrismaFeature({
      client: analyticsClient,
      name: "analytics",
      options: { datasourceUrl: "postgres://localhost/analytics" },
    });

    const app = createApplication({
      configuration: { input: {}, validate: (x) => x },
      features: [primaryFeature, analyticsFeature],
    });

    await app.initialize();

    const container = app.container as ApplicationContainer;
    const primary = getPrismaClient<TestPrismaClient>(container, "primary");
    const analytics = getPrismaClient<TestPrismaClient>(container, "analytics");

    expect(primary).toBe(primaryClient);
    expect(analytics).toBe(analyticsClient);
    expect(primary).not.toBe(analytics);

    expect(primaryClient.connectCalls).toBe(1);
    expect(analyticsClient.connectCalls).toBe(1);

    await app.shutdown();
    expect(primaryClient.disconnectCalls).toBe(1);
    expect(analyticsClient.disconnectCalls).toBe(1);
  });
});

describe("Phase 08.2 — Functional & Class-Based DX Parity", () => {
  it("allows functional feature to access typed PrismaClient through context", async () => {
    const client = new TestPrismaClient();
    const prismaFeature = createPrismaFeature({
      client,
      name: "default",
    });

    interface UsersContext {
      readonly db: TestPrismaClient;
    }

    const usersFeature = defineFeature<UsersContext>({
      name: "users",
      context: (container) => ({
        db: getPrismaClient<TestPrismaClient>(container),
      }),
      routes: {
        routes: {
          "GET /users": async (ctx: unknown) => {
            const context = (ctx as { context: UsersContext }).context;
            const users = await context.db.user.findMany({
              where: { email: "alice@rovixjs.dev" },
            });
            return { body: JSON.stringify(users), statusCode: 200 };
          },
        },
      },
    });

    const app = createApplication({
      configuration: { input: {}, validate: (x) => x },
      features: [prismaFeature, usersFeature],
    });

    await app.initialize();

    const route = app.routes[0];
    expect(route?.path).toBe("/users");

    const response = (await route?.handler({})) as { body: string; statusCode: number };
    expect(response.statusCode).toBe(200);

    const parsed = JSON.parse(response.body) as TestUser[];
    expect(parsed[0]?.email).toBe("alice@rovixjs.dev");

    await app.shutdown();
  });

  it("allows class-based service and controller to inject Prisma client via constructor", async () => {
    const client = new TestPrismaClient();
    const prismaFeature = createPrismaFeature({
      client,
      name: "default",
    });

    const DbToken = getPrismaToken<TestPrismaClient>("default");

    class UsersRepository {
      static readonly inject = [DbToken] as const;
      constructor(readonly db: TestPrismaClient) {}

      findAll() {
        return this.db.user.findMany();
      }
    }

    class UsersController {
      static readonly inject = [UsersRepository] as const;
      constructor(readonly repo: UsersRepository) {}

      async list() {
        const users = await this.repo.findAll();
        return { body: JSON.stringify(users), statusCode: 200 };
      }
    }

    const usersFeature = defineFeature({
      name: "users_class",
      providers: [UsersRepository, UsersController],
      routes: {
        controller: UsersController,
        routes: {
          "GET /users": "list",
        },
      },
    });

    const app = createApplication({
      configuration: { input: {}, validate: (x) => x },
      features: [prismaFeature, usersFeature],
    });

    await app.initialize();

    const container = app.container as ApplicationContainer;
    const controller = container.get(UsersController);
    expect(controller).toBeInstanceOf(UsersController);
    expect(controller.repo.db).toBe(client);

    const result = await controller.list();
    expect(result.statusCode).toBe(200);

    await app.shutdown();
  });
});

describe("Phase 08.2 — Native Transactions & Batch Operations", () => {
  it("supports interactive transactions through native $transaction", async () => {
    const client = new TestPrismaClient();
    const prismaFeature = createPrismaFeature({ client });

    const app = createApplication({
      configuration: { input: {}, validate: (x) => x },
      features: [prismaFeature],
    });

    await app.initialize();
    const container = app.container as ApplicationContainer;
    const db = getPrismaClient<TestPrismaClient>(container);

    const createdUser = await db.$transaction(async (tx) => {
      const user = await tx.user.create({ data: { email: "tx@example.com", name: "TxUser" } });
      return user;
    });

    expect(createdUser.id).toBe("user-created-id");
    expect(createdUser.email).toBe("tx@example.com");

    await app.shutdown();
  });

  it("supports sequential batch transactions through native $transaction", async () => {
    const client = new TestPrismaClient();
    const prismaFeature = createPrismaFeature({ client });

    const app = createApplication({
      configuration: { input: {}, validate: (x) => x },
      features: [prismaFeature],
    });

    await app.initialize();
    const container = app.container as ApplicationContainer;
    const db = getPrismaClient<TestPrismaClient>(container);

    const [users] = await db.$transaction([
      db.user.findMany({ where: { email: "batch@example.com" } }),
    ]);

    expect((users as TestUser[])[0]?.email).toBe("batch@example.com");

    await app.shutdown();
  });
});

describe("Phase 08.2 — Opt-in Real Database Integration", () => {
  it("runs real database operations when TEST_PRISMA_DATABASE_URL is provided, or skips gracefully", async () => {
    const realDbUrl = process.env["TEST_PRISMA_DATABASE_URL"];

    if (!realDbUrl) {
      // Opt-in integration test gracefully skipped when no real database is configured
      expect(true).toBe(true);
      return;
    }

    // When TEST_PRISMA_DATABASE_URL is set, dynamic import and verify real Prisma Client
    const prismaModule = (await import("@prisma/client")) as unknown as {
      PrismaClient: new (options?: { datasourceUrl?: string }) => PrismaClientLike;
    };
    const realClient: PrismaClientLike = new prismaModule.PrismaClient({
      datasourceUrl: realDbUrl,
    });

    const feature = createPrismaFeature({
      client: realClient,
      name: "real_pg",
      options: { datasourceUrl: realDbUrl },
    });

    const app = createApplication({
      configuration: { input: {}, validate: (x) => x },
      features: [feature],
    });

    await app.initialize();
    expect(app.state).toBe("ready");

    const container = app.container as ApplicationContainer;
    const db = getPrismaClient(container, "real_pg");
    expect(isPrismaClientAvailable(db)).toBe(true);

    await app.shutdown();
    expect(app.state).toBe("stopped");
  });
});
