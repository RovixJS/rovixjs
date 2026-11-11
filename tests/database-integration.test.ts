import { describe, expect, it } from "vitest";

import {
  createApplication,
  defineFeature,
  type ApplicationContainer,
} from "../packages/core/src/index.js";
import {
  createDatabaseFeature,
  createDatabaseRegistry,
  createMockDatabaseAdapter,
  getDatabaseConnectionToken,
  getDatabaseToken,
  registerDatabaseConnection,
  type DatabaseConnection,
  type MockDatabaseClient,
} from "../packages/database/src/index.js";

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

describe("Phase 08.1 — Database Application Lifecycle Integration", () => {
  it("initializes database feature, binds tokens to container, and gracefully disposes on shutdown", async () => {
    const adapter = createMockDatabaseAdapter({ name: "primary_adapter" });
    const dbFeature = createDatabaseFeature({
      adapter,
      name: "primary",
      options: { url: "postgres://user:pass@localhost:5432/test" },
    });

    const app = createApplication({
      configuration: { input: {}, validate: (x) => x },
      features: [dbFeature],
    });

    expect(adapter.connectCalls).toBe(0);

    await app.initialize();
    expect(app.state).toBe("ready");
    expect(adapter.connectCalls).toBe(1);

    const container = app.container as ApplicationContainer;
    const client = container.get(getDatabaseToken<MockDatabaseClient>("primary"));
    const connection = container.get(getDatabaseConnectionToken<MockDatabaseClient>("primary"));

    expect(client).toBeDefined();
    expect(client.isMock).toBe(true);
    expect(connection).toBeDefined();
    expect(connection.state).toBe("connected");
    expect(connection.name).toBe("primary");

    const queryResult = await client.query("SELECT 1");
    expect(queryResult.rowCount).toBe(1);
    expect(client.queries).toContain("SELECT 1");

    expect(adapter.closeCalls).toBe(0);
    await app.shutdown();
    expect(app.state).toBe("stopped");
    expect(adapter.closeCalls).toBe(1);

    // Repeated shutdown call must not cause duplicate close
    await app.shutdown();
    expect(adapter.closeCalls).toBe(1);
  });

  it("fails startup safely and executes Core rollback if required database connection fails", async () => {
    const adapter = createMockDatabaseAdapter({
      name: "failing_adapter",
      shouldFailConnect: true,
    });

    const dbFeature = createDatabaseFeature({
      adapter,
      name: "failing_db",
      options: { url: "postgres://user:secret@localhost:5432/failed" },
    });

    let otherResourceDisposed = false;
    const testFeature = defineFeature({
      dispose: () => {
        otherResourceDisposed = true;
      },
      name: "prior_resource",
    });

    const app = createApplication({
      configuration: { input: {}, validate: (x) => x },
      features: [testFeature, dbFeature],
    });

    const cause = await getInitializationCause(app);
    expect(app.state).toBe("failed");
    expect(cause).toBeDefined();
    expect((cause as Error).name).toBe("DatabaseInitializationError");
    expect((cause as Error).message).toContain("failing_db");
    expect((cause as Error).message).not.toContain("secret");
    expect(otherResourceDisposed).toBe(false);
  });

  it("supports optional database connection: startup succeeds even if connection fails", async () => {
    const adapter = createMockDatabaseAdapter({
      name: "optional_failing_adapter",
      shouldFailConnect: true,
    });

    const optionalDbFeature = createDatabaseFeature({
      adapter,
      name: "optional_db",
      optional: true,
      options: { url: "mongodb://user:pass@localhost:27017/analytics" },
    });

    const app = createApplication({
      configuration: { input: {}, validate: (x) => x },
      features: [optionalDbFeature],
    });

    await app.initialize();
    expect(app.state).toBe("ready");

    const container = app.container as ApplicationContainer;
    const conn = container.get(getDatabaseConnectionToken("optional_db"));
    expect(conn.state).toBe("failed");
    expect(conn.client).toBeUndefined();

    const health = await conn.ping();
    expect(health.status).toBe("unavailable");

    await app.shutdown();
    expect(app.state).toBe("stopped");
  });

  it("manages multiple named database connections simultaneously without collision", async () => {
    const primaryAdapter = createMockDatabaseAdapter({ name: "primary_sql" });
    const analyticsAdapter = createMockDatabaseAdapter({
      kind: "mongodb",
      name: "analytics_mongo",
    });

    const primaryFeature = createDatabaseFeature({
      adapter: primaryAdapter,
      name: "primary",
      options: { url: "postgres://localhost/primary" },
    });

    const analyticsFeature = createDatabaseFeature({
      adapter: analyticsAdapter,
      name: "analytics",
      options: { url: "mongodb://localhost/analytics" },
    });

    const app = createApplication({
      configuration: { input: {}, validate: (x) => x },
      features: [primaryFeature, analyticsFeature],
    });

    await app.initialize();

    const container = app.container as ApplicationContainer;
    const primaryClient = container.get(getDatabaseToken<MockDatabaseClient>("primary"));
    const analyticsClient = container.get(getDatabaseToken<MockDatabaseClient>("analytics"));
    const primaryConn = container.get(getDatabaseConnectionToken("primary"));
    const analyticsConn = container.get(getDatabaseConnectionToken("analytics"));

    expect(primaryClient).not.toBe(analyticsClient);
    expect(primaryConn.kind).toBe("sql");
    expect(analyticsConn.kind).toBe("mongodb");

    await primaryClient.query("SELECT * FROM users");
    await analyticsClient.query("db.events.find()");

    expect(primaryClient.queries).toEqual(["SELECT * FROM users"]);
    expect(analyticsClient.queries).toEqual(["db.events.find()"]);

    await app.shutdown();
    expect(primaryAdapter.closeCalls).toBe(1);
    expect(analyticsAdapter.closeCalls).toBe(1);
  });
});

describe("Phase 08.1 — Functional & Class-Based DX Parity", () => {
  it("allows functional feature to consume database client via context", async () => {
    const adapter = createMockDatabaseAdapter({ name: "mock_postgres" });
    const dbFeature = createDatabaseFeature({
      adapter,
      name: "default",
      options: {},
    });

    interface UsersContext {
      readonly db: MockDatabaseClient;
    }

    const usersFeature = defineFeature<UsersContext>({
      context: (container) => ({
        db: container.get(getDatabaseToken<MockDatabaseClient>("default")),
      }),
      name: "users",
      routes: {
        routes: {
          "GET /users": async (ctx: unknown) => {
            const context = (ctx as { context: UsersContext }).context;
            const res = await context.db.query("SELECT * FROM users");
            return { body: JSON.stringify(res.rows), statusCode: 200 };
          },
        },
      },
    });

    const app = createApplication({
      configuration: { input: {}, validate: (x) => x },
      features: [dbFeature, usersFeature],
    });

    await app.initialize();

    expect(app.routes).toHaveLength(1);
    const route = app.routes[0];
    expect(route?.path).toBe("/users");

    const handlerResult = (await route?.handler({})) as { body: string; statusCode: number };
    expect(handlerResult.statusCode).toBe(200);

    const client = app.container?.get(getDatabaseToken<MockDatabaseClient>("default"));
    expect(client?.queries).toContain("SELECT * FROM users");

    await app.shutdown();
  });

  it("allows class-based service and controller to inject database client via constructor", async () => {
    const adapter = createMockDatabaseAdapter({ name: "mock_postgres" });
    const dbFeature = createDatabaseFeature({
      adapter,
      name: "default",
      options: {},
    });

    const DbClientToken = getDatabaseToken<MockDatabaseClient>("default");

    class UsersRepository {
      static readonly inject = [DbClientToken] as const;
      constructor(readonly db: MockDatabaseClient) {}

      async findAll() {
        return this.db.query("SELECT id, name FROM users");
      }
    }

    class UsersController {
      static readonly inject = [UsersRepository] as const;
      constructor(readonly repo: UsersRepository) {}

      async list() {
        const res = await this.repo.findAll();
        return { body: JSON.stringify(res.rows), statusCode: 200 };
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
      features: [dbFeature, usersFeature],
    });

    await app.initialize();

    const container = app.container as ApplicationContainer;
    const controller = container.get(UsersController);
    expect(controller).toBeInstanceOf(UsersController);
    expect(controller.repo).toBeInstanceOf(UsersRepository);
    expect(controller.repo.db.isMock).toBe(true);

    const result = await controller.list();
    expect(result.statusCode).toBe(200);
    expect(controller.repo.db.queries).toContain("SELECT id, name FROM users");

    await app.shutdown();
  });

  it("verifies database-free Core operation: application functions normally without database", async () => {
    const pureFeature = defineFeature({
      name: "pure",
      routes: {
        routes: {
          "GET /health": () => ({ body: "OK", statusCode: 200 }),
        },
      },
    });

    const app = createApplication({
      configuration: { input: {}, validate: (x) => x },
      features: [pureFeature],
    });

    await app.initialize();
    expect(app.state).toBe("ready");
    expect(app.routes).toHaveLength(1);

    await app.shutdown();
    expect(app.state).toBe("stopped");
  });

  it("registerDatabaseConnection integrates directly with Core registerResource callback", async () => {
    const adapter = createMockDatabaseAdapter({ name: "direct_adapter" });
    let registeredConnection: DatabaseConnection | undefined;

    const app = createApplication({
      configuration: { input: {}, validate: (x) => x },
      initialize: async ({ registerResource }) => {
        registeredConnection = await registerDatabaseConnection({
          adapter,
          name: "direct_conn",
          options: {},
          registerResource,
        });
      },
    });

    await app.initialize();
    expect(registeredConnection).toBeDefined();
    expect(registeredConnection?.state).toBe("connected");
    expect(adapter.connectCalls).toBe(1);
    expect(adapter.closeCalls).toBe(0);

    await app.shutdown();
    expect(adapter.closeCalls).toBe(1);
  });

  it("initializes DatabaseRegistry feature in live application with required and optional connections", async () => {
    const registry = createDatabaseRegistry();
    const primaryAdapter = createMockDatabaseAdapter({ name: "reg_primary" });
    const failingOptionalAdapter = createMockDatabaseAdapter({
      name: "reg_optional",
      shouldFailConnect: true,
    });

    registry.register({
      adapter: primaryAdapter,
      name: "reg_primary",
      options: { url: "postgres://localhost/primary" },
    });

    registry.register({
      adapter: failingOptionalAdapter,
      name: "reg_optional",
      optional: true,
      options: { url: "mongodb://localhost/optional" },
    });

    const registryFeature = registry.toFeature({ name: "app:databases" });

    const app = createApplication({
      configuration: { input: {}, validate: (x) => x },
      features: [registryFeature],
    });

    await app.initialize();
    expect(app.state).toBe("ready");

    const container = app.container as ApplicationContainer;
    const primaryClient = container.get(getDatabaseToken<MockDatabaseClient>("reg_primary"));
    const optionalConn = container.get(getDatabaseConnectionToken("reg_optional"));

    expect(primaryClient).toBeDefined();
    expect(optionalConn.state).toBe("failed");
    expect(optionalConn.client).toBeUndefined();

    await app.shutdown();
    expect(primaryAdapter.closeCalls).toBe(1);
  });

  it("registerDatabaseConnection handles required failures and optional failures safely", async () => {
    const failingAdapter = createMockDatabaseAdapter({
      name: "failing_direct",
      shouldFailConnect: true,
    });

    // Required connection throws DatabaseInitializationError
    await expect(
      registerDatabaseConnection({
        adapter: failingAdapter,
        name: "fail_req",
        options: {},
        registerResource: () => {},
      }),
    ).rejects.toThrow("Failed to initialize database connection");

    // Optional connection returns unavailable connection without throwing
    const optionalConn = await registerDatabaseConnection({
      adapter: failingAdapter,
      name: "fail_opt",
      optional: true,
      options: {},
      registerResource: () => {},
    });

    expect(optionalConn.state).toBe("failed");
    expect(optionalConn.client).toBeUndefined();
    const health = await optionalConn.ping();
    expect(health.status).toBe("unavailable");
  });
});
