import { describe, expect, it } from "vitest";

import {
  createApplication,
  defineFeature,
  type ApplicationContainer,
} from "../packages/core/src/index.js";
import {
  createDrizzleFeature,
  getDrizzleClient,
  getDrizzleConnectionToken,
  getDrizzleToken,
  isDrizzleClientAvailable,
  type DrizzleDatabaseLike,
} from "../packages/db-drizzle/src/index.js";

interface TestUser {
  readonly email: string;
  readonly id: string;
  readonly name: string;
}

class TestDriverPool {
  endCalls = 0;
  shouldFailConnect = false;
  connectError?: Error;

  end(): Promise<void> {
    this.endCalls += 1;
    return Promise.resolve();
  }
}

class TestDrizzleDb implements DrizzleDatabaseLike {
  readonly $client: TestDriverPool;

  constructor(pool = new TestDriverPool()) {
    this.$client = pool;
  }

  readonly user = {
    insert: (data: { readonly email: string; readonly name: string }) => ({
      returning: (): Promise<readonly TestUser[]> =>
        Promise.resolve([{ id: "u-created-1", ...data }]),
    }),
  };

  select() {
    return {
      from: () => ({
        where: (condition?: { readonly email?: string }) => {
          const email = condition?.email ?? "alice@rovixjs.dev";
          return Promise.resolve<readonly TestUser[]>([{ email, id: "u-1", name: "Alice" }]);
        },
      }),
    };
  }

  execute(): Promise<unknown> {
    return Promise.resolve([{ 1: 1 }]);
  }

  async transaction<R>(cb: (tx: this) => Promise<R>): Promise<R> {
    return cb(this);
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

describe("Phase 08.3 — Drizzle Application Lifecycle Integration", () => {
  it("initializes Drizzle feature, executes queries, and disconnects on shutdown", async () => {
    const pool = new TestDriverPool();
    const db = new TestDrizzleDb(pool);

    const drizzleFeature = createDrizzleFeature({
      db: { client: pool, db },
      name: "default",
      options: { datasourceUrl: "postgres://user:pass@localhost:5432/app" },
    });

    const app = createApplication({
      configuration: { input: {}, validate: (x) => x },
      features: [drizzleFeature],
    });

    expect(pool.endCalls).toBe(0);

    await app.initialize();
    expect(app.state).toBe("ready");

    const container = app.container as ApplicationContainer;
    const resolvedDb = getDrizzleClient<TestDrizzleDb>(container);
    expect(resolvedDb).toBe(db);
    expect(isDrizzleClientAvailable(resolvedDb)).toBe(true);

    const users = await resolvedDb.select().from("users").where();
    expect(users).toHaveLength(1);
    expect(users[0]?.name).toBe("Alice");

    expect(pool.endCalls).toBe(0);
    await app.shutdown();
    expect(app.state).toBe("stopped");
    expect(pool.endCalls).toBe(1);

    // Repeated shutdown must not trigger duplicate pool.end calls
    await app.shutdown();
    expect(pool.endCalls).toBe(1);
  });

  it("fails startup safely and triggers Core rollback when required connection fails", async () => {
    const pool1 = new TestDriverPool();
    const db1 = new TestDrizzleDb(pool1);

    const feature1 = createDrizzleFeature({
      db: { client: pool1, db: db1 },
      name: "healthy_drizzle",
    });

    const feature2 = createDrizzleFeature({
      db: () => {
        throw new Error("Failed connect to postgres://user:supersecret123@host:5432/drizzle_db");
      },
      name: "failing_drizzle",
    });

    const app = createApplication({
      configuration: { input: {}, validate: (x) => x },
      features: [feature1, feature2],
    });

    const cause = await getInitializationCause(app);
    expect(app.state).toBe("failed");
    expect(cause).toBeDefined();
    expect((cause as Error).name).toBe("DatabaseInitializationError");
    expect((cause as Error).message).toContain("failing_drizzle");
    expect((cause as Error).message).not.toContain("supersecret123");

    // First initialized connection must be rolled back during startup failure
    expect(pool1.endCalls).toBe(1);
  });
});

describe("Phase 08.3 — Optional Connection Failure Semantics", () => {
  it("startup succeeds when optional connection fails, client reports unavailable and throws upon access", async () => {
    const optionalFeature = createDrizzleFeature({
      db: () => {
        throw new Error("Failed connect to postgres://user:supersecret123@host:5432/drizzle_opt");
      },
      name: "optional_db",
      optional: true,
    });

    const app = createApplication({
      configuration: { input: {}, validate: (x) => x },
      features: [optionalFeature],
    });

    await app.initialize();
    expect(app.state).toBe("ready");

    const container = app.container as ApplicationContainer;

    // getDrizzleClient throws an actionable error immediately
    expect(() => getDrizzleClient(container, "optional_db")).toThrow(
      'Drizzle client "optional_db" is unavailable because the database connection failed to initialize',
    );

    // Resolving raw token gives an unavailable proxy
    const clientToken = getDrizzleToken<TestDrizzleDb>("optional_db");
    const rawClient = container.get(clientToken);
    expect(isDrizzleClientAvailable(rawClient)).toBe(false);

    // Any property access or query on the unavailable client throws actionable error with cause
    expect(() => (rawClient as Record<string, unknown>)["query"]).toThrow(
      'Drizzle client "optional_db" is unavailable because the database connection failed to initialize',
    );
    expect(() => (rawClient as Record<string, unknown>)["query"]).toThrow(
      "Failed connect to postgres://user:***@host:5432/drizzle_opt",
    );
    expect(() => (rawClient as Record<string, unknown>)["query"]).not.toThrow("supersecret123");

    // Methods on unavailable client throw actionable errors
    expect(() => (rawClient as DrizzleDatabaseLike).execute?.("SELECT 1")).toThrow(
      'Drizzle client "optional_db" is unavailable',
    );

    // Promise resolution safety
    const resolvedProxy = await Promise.resolve(rawClient);
    expect(resolvedProxy).toBe(rawClient);

    // Serialization and string representation
    expect((rawClient as { toString(): string }).toString()).toBe(
      "UnavailableDrizzleClient(optional_db)",
    );
    expect(JSON.stringify(rawClient)).toBe(
      JSON.stringify({ name: "optional_db", unavailable: true }),
    );

    // Connection ping reports unavailable
    const connectionToken = getDrizzleConnectionToken<TestDrizzleDb>("optional_db");
    const connection = container.get(connectionToken);
    expect(connection.state).toBe("failed");
    const health = await connection.ping();
    expect(health.status).toBe("unavailable");
    expect(health.error).toBe("ConnectionUnavailable");
    expect(health.message).toContain("Failed connect to postgres://user:***@host:5432/drizzle_opt");

    await app.shutdown();
    expect(app.state).toBe("stopped");
  });
});

describe("Phase 08.3 — Multiple Named Drizzle Connections", () => {
  it("manages independent named Drizzle clients with isolated tokens and pools", async () => {
    const primaryPool = new TestDriverPool();
    const primaryDb = new TestDrizzleDb(primaryPool);

    const analyticsPool = new TestDriverPool();
    const analyticsDb = new TestDrizzleDb(analyticsPool);

    const primaryFeature = createDrizzleFeature({
      db: { client: primaryPool, db: primaryDb },
      name: "primary",
    });

    const analyticsFeature = createDrizzleFeature({
      db: { client: analyticsPool, db: analyticsDb },
      name: "analytics",
    });

    const app = createApplication({
      configuration: { input: {}, validate: (x) => x },
      features: [primaryFeature, analyticsFeature],
    });

    await app.initialize();

    const container = app.container as ApplicationContainer;
    const primary = getDrizzleClient<TestDrizzleDb>(container, "primary");
    const analytics = getDrizzleClient<TestDrizzleDb>(container, "analytics");

    expect(primary).toBe(primaryDb);
    expect(analytics).toBe(analyticsDb);
    expect(primary).not.toBe(analytics);

    await app.shutdown();
    expect(primaryPool.endCalls).toBe(1);
    expect(analyticsPool.endCalls).toBe(1);
  });
});

describe("Phase 08.3 — Functional & Class-Based DX Parity", () => {
  it("allows functional feature to access typed Drizzle instance through context", async () => {
    const pool = new TestDriverPool();
    const db = new TestDrizzleDb(pool);

    const drizzleFeature = createDrizzleFeature({
      db: { client: pool, db },
      name: "default",
    });

    interface UsersContext {
      readonly db: TestDrizzleDb;
    }

    const usersFeature = defineFeature<UsersContext>({
      context: (container) => ({
        db: getDrizzleClient<TestDrizzleDb>(container),
      }),
      name: "users",
      routes: {
        routes: {
          "GET /users": async (ctx: unknown) => {
            const context = (ctx as { context: UsersContext }).context;
            const users = await context.db
              .select()
              .from("users")
              .where({ email: "alice@rovixjs.dev" });
            return { body: JSON.stringify(users), statusCode: 200 };
          },
        },
      },
    });

    const app = createApplication({
      configuration: { input: {}, validate: (x) => x },
      features: [drizzleFeature, usersFeature],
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

  it("allows class-based service and controller to inject Drizzle client via constructor", async () => {
    const pool = new TestDriverPool();
    const db = new TestDrizzleDb(pool);

    const drizzleFeature = createDrizzleFeature({
      db: { client: pool, db },
      name: "default",
    });

    const DbToken = getDrizzleToken<TestDrizzleDb>("default");

    class UsersRepository {
      static readonly inject = [DbToken] as const;
      constructor(readonly db: TestDrizzleDb) {}

      findAll() {
        return this.db.select().from("users").where();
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
      features: [drizzleFeature, usersFeature],
    });

    await app.initialize();

    const container = app.container as ApplicationContainer;
    const controller = container.get(UsersController);
    expect(controller).toBeInstanceOf(UsersController);
    expect(controller.repo.db).toBe(db);

    const result = await controller.list();
    expect(result.statusCode).toBe(200);

    await app.shutdown();
  });
});

describe("Phase 08.3 — Native Drizzle Transactions", () => {
  it("supports interactive transactions through native db.transaction", async () => {
    const pool = new TestDriverPool();
    const db = new TestDrizzleDb(pool);

    const drizzleFeature = createDrizzleFeature({
      db: { client: pool, db },
    });

    const app = createApplication({
      configuration: { input: {}, validate: (x) => x },
      features: [drizzleFeature],
    });

    await app.initialize();
    const container = app.container as ApplicationContainer;
    const client = getDrizzleClient<TestDrizzleDb>(container);

    const createdUsers = await client.transaction(async (tx) => {
      const res = await tx.user.insert({ email: "tx@example.com", name: "TxUser" }).returning();
      return res;
    });

    expect(createdUsers).toHaveLength(1);
    expect(createdUsers[0]?.email).toBe("tx@example.com");

    await app.shutdown();
  });
});

describe("Phase 08.3 — Opt-in Real Database Integration", () => {
  it("runs real database operations when TEST_DRIZZLE_DATABASE_URL is provided, or skips gracefully", async () => {
    const realDbUrl = process.env["TEST_DRIZZLE_DATABASE_URL"];

    if (!realDbUrl) {
      // Opt-in integration test gracefully skipped when no real database is configured
      expect(true).toBe(true);
      return;
    }

    // Dynamic import to avoid hard dependency on drizzle-orm in root test runner
    const { drizzle } = (await import("drizzle-orm/node-postgres")) as unknown as {
      drizzle: (pool: unknown) => DrizzleDatabaseLike;
    };
    const { default: pg } = (await import("pg")) as unknown as {
      default: { Pool: new (opts: { connectionString: string }) => { end(): Promise<void> } };
    };

    const pool = new pg.Pool({ connectionString: realDbUrl });
    const realDb = drizzle(pool);

    const feature = createDrizzleFeature({
      db: { client: pool, db: realDb },
      name: "real_pg_drizzle",
    });

    const app = createApplication({
      configuration: { input: {}, validate: (x) => x },
      features: [feature],
    });

    await app.initialize();
    expect(app.state).toBe("ready");

    const container = app.container as ApplicationContainer;
    const db = getDrizzleClient(container, "real_pg_drizzle");
    expect(isDrizzleClientAvailable(db)).toBe(true);

    await app.shutdown();
    expect(app.state).toBe("stopped");
  });
});
