import { describe, expect, it } from "vitest";

import {
  createApplication,
  defineFeature,
  type ApplicationContainer,
} from "../packages/core/src/index.js";
import {
  createMongooseFeature,
  getMongooseClient,
  getMongooseConnectionToken,
  getMongooseModel,
  getMongooseModelToken,
  getMongooseToken,
  isMongooseClientAvailable,
  isMongooseModelAvailable,
  type MongooseClientSessionLike,
  type MongooseConnectionLike,
  type MongooseModelLike,
} from "../packages/db-mongoose/src/index.js";

interface TestUserDoc {
  readonly email: string;
  readonly id: string;
  readonly name: string;
}

class TestSession implements MongooseClientSessionLike {
  inTransaction = false;
  committed = false;
  aborted = false;
  ended = false;

  startTransaction(): void {
    this.inTransaction = true;
  }

  commitTransaction(): Promise<unknown> {
    this.committed = true;
    this.inTransaction = false;
    return Promise.resolve({ ok: 1 });
  }

  abortTransaction(): Promise<unknown> {
    this.aborted = true;
    this.inTransaction = false;
    return Promise.resolve({ ok: 1 });
  }

  endSession(): Promise<void> {
    this.ended = true;
    return Promise.resolve();
  }

  async withTransaction<T>(fn: (session: this) => Promise<T>): Promise<T> {
    this.startTransaction();
    try {
      const result = await fn(this);
      await this.commitTransaction();
      return result;
    } catch (error) {
      await this.abortTransaction();
      throw error;
    }
  }
}

class TestMongooseModel implements MongooseModelLike<TestUserDoc> {
  readonly modelName: string;
  readonly schema: unknown;
  createdDocs: unknown[] = [];

  constructor(modelName: string, schema: unknown = {}) {
    this.modelName = modelName;
    this.schema = schema;
  }

  find(filter?: { readonly email?: string }): unknown {
    const email = filter?.email ?? "alice@rovixjs.dev";
    return Promise.resolve<readonly TestUserDoc[]>([{ email, id: "u-101", name: "Alice" }]);
  }

  create(docs: unknown): Promise<unknown> {
    this.createdDocs.push(docs);
    return Promise.resolve(docs);
  }
}

class TestMongooseConnection implements MongooseConnectionLike {
  readyState = 1;
  closeCalls = 0;
  startSessionCalls = 0;
  models: Record<string, MongooseModelLike> = {};

  readonly db = {
    command: (): Promise<unknown> => {
      return Promise.resolve({ ok: 1 });
    },
  };

  model(name: string, schema?: unknown): MongooseModelLike {
    if (name in this.models) {
      return this.models[name] as MongooseModelLike;
    }
    const m = new TestMongooseModel(name, schema);
    this.models[name] = m;
    return m;
  }

  asPromise(): Promise<this> {
    return Promise.resolve(this);
  }

  close(): Promise<void> {
    this.closeCalls += 1;
    this.readyState = 0;
    return Promise.resolve();
  }

  startSession(): Promise<MongooseClientSessionLike> {
    this.startSessionCalls += 1;
    return Promise.resolve(new TestSession());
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

describe("Phase 08.4 — Mongoose Application Lifecycle Integration", () => {
  it("initializes Mongoose feature, compiles models, executes operations, and disconnects on shutdown", async () => {
    const connection = new TestMongooseConnection();

    const mongooseFeature = createMongooseFeature({
      connection,
      manageConnection: true,
      models: [{ name: "User", schema: { name: String } }],
      name: "default",
    });

    const app = createApplication({
      configuration: { input: {}, validate: (x) => x },
      features: [mongooseFeature],
    });

    expect(connection.closeCalls).toBe(0);

    await app.initialize();
    expect(app.state).toBe("ready");

    const container = app.container as ApplicationContainer;
    const resolvedConn = getMongooseClient(container);
    expect(resolvedConn).toBe(connection);
    expect(isMongooseClientAvailable(resolvedConn)).toBe(true);

    const userModel = getMongooseModel<TestMongooseModel>(container, "User");
    expect(userModel).toBeDefined();
    expect(userModel.modelName).toBe("User");
    expect(isMongooseModelAvailable(userModel)).toBe(true);

    const users = (await userModel.find()) as readonly TestUserDoc[];
    expect(users).toHaveLength(1);
    expect(users[0]?.name).toBe("Alice");

    expect(connection.closeCalls).toBe(0);
    await app.shutdown();
    expect(app.state).toBe("stopped");
    expect(connection.closeCalls).toBe(1);

    // Idempotent shutdown
    await app.shutdown();
    expect(connection.closeCalls).toBe(1);
  });

  it("fails startup safely and triggers Core rollback when required connection fails", async () => {
    const conn1 = new TestMongooseConnection();

    const feature1 = createMongooseFeature({
      connection: conn1,
      manageConnection: true,
      name: "healthy_mongo",
    });

    const feature2 = createMongooseFeature({
      connection: () => {
        throw new Error("Failed connect to mongodb://user:supersecret123@host:27017/db");
      },
      name: "failing_mongo",
    });

    const app = createApplication({
      configuration: { input: {}, validate: (x) => x },
      features: [feature1, feature2],
    });

    const cause = await getInitializationCause(app);
    expect(app.state).toBe("failed");
    expect(cause).toBeDefined();
    expect((cause as Error).name).toBe("DatabaseInitializationError");
    expect((cause as Error).message).toContain("failing_mongo");
    expect((cause as Error).message).not.toContain("supersecret123");

    // First initialized connection must be rolled back during startup failure
    expect(conn1.closeCalls).toBe(1);
  });
});

describe("Phase 08.4 — Optional Connection Failure Semantics", () => {
  it("startup succeeds when optional connection fails, client and models throw upon access", async () => {
    const optionalFeature = createMongooseFeature({
      connection: () => {
        throw new Error("Failed connect to mongodb://user:supersecret123@host:27017/opt_mongo");
      },
      models: [{ name: "User", schema: {} }],
      name: "optional_mongo",
      optional: true,
    });

    const app = createApplication({
      configuration: { input: {}, validate: (x) => x },
      features: [optionalFeature],
    });

    await app.initialize();
    expect(app.state).toBe("ready");

    const container = app.container as ApplicationContainer;

    // getMongooseClient throws an actionable error immediately
    expect(() => getMongooseClient(container, "optional_mongo")).toThrow(
      'Mongoose client "optional_mongo" is unavailable because the database connection failed to initialize',
    );

    // getMongooseModel throws an actionable error immediately
    expect(() => getMongooseModel(container, "User", "optional_mongo")).toThrow(
      'Mongoose model "User" on connection "optional_mongo" is unavailable',
    );

    // Resolving raw tokens gives unavailable proxies
    const clientToken = getMongooseToken("optional_mongo");
    const rawClient = container.get(clientToken);
    expect(isMongooseClientAvailable(rawClient)).toBe(false);

    const modelToken = getMongooseModelToken("User", "optional_mongo");
    const rawModel = container.get(modelToken);
    expect(isMongooseModelAvailable(rawModel)).toBe(false);

    // Any property access or method call on unavailable proxies throws actionable error with cause
    expect(() => (rawClient as Record<string, unknown>)["model"]).toThrow(
      'Mongoose client "optional_mongo" is unavailable because the database connection failed to initialize',
    );
    expect(() => (rawClient as Record<string, unknown>)["model"]).toThrow(
      "Failed connect to mongodb://user:***@host:27017/opt_mongo",
    );
    expect(() => (rawClient as Record<string, unknown>)["model"]).not.toThrow("supersecret123");

    expect(() => (rawModel as Record<string, unknown>)["find"]).toThrow(
      'Mongoose model "User" on connection "optional_mongo" is unavailable',
    );
    expect(() => (rawModel as Record<string, unknown>)["find"]).toThrow(
      "Failed connect to mongodb://user:***@host:27017/opt_mongo",
    );

    // Function calls throw actionable error
    expect(() => (rawClient as () => unknown)()).toThrow(
      'Mongoose client "optional_mongo" is unavailable',
    );
    expect(() => (rawModel as () => unknown)()).toThrow(
      'Mongoose model "User" on connection "optional_mongo" is unavailable',
    );

    // Promise resolution safety: Thenable traps return undefined
    const resolvedClient = await Promise.resolve(rawClient);
    expect(resolvedClient).toBe(rawClient);

    const resolvedModel = await Promise.resolve(rawModel);
    expect(resolvedModel).toBe(rawModel);

    // Connection ping reports unavailable
    const connectionToken = getMongooseConnectionToken("optional_mongo");
    const connection = container.get(connectionToken);
    expect(connection.state).toBe("failed");
    const health = await connection.ping();
    expect(health.status).toBe("unavailable");
    expect(health.error).toBe("ConnectionUnavailable");

    await app.shutdown();
    expect(app.state).toBe("stopped");
  });
});

describe("Phase 08.4 — Multiple Named Mongoose Connections", () => {
  it("manages independent named Mongoose clients and models with isolated tokens", async () => {
    const primaryConn = new TestMongooseConnection();
    const analyticsConn = new TestMongooseConnection();

    const primaryFeature = createMongooseFeature({
      connection: primaryConn,
      manageConnection: true,
      models: [{ name: "User", schema: {} }],
      name: "primary",
    });

    const analyticsFeature = createMongooseFeature({
      connection: analyticsConn,
      manageConnection: true,
      models: [{ name: "Log", schema: {} }],
      name: "analytics",
    });

    const app = createApplication({
      configuration: { input: {}, validate: (x) => x },
      features: [primaryFeature, analyticsFeature],
    });

    await app.initialize();

    const container = app.container as ApplicationContainer;
    const primary = getMongooseClient(container, "primary");
    const analytics = getMongooseClient(container, "analytics");

    expect(primary).toBe(primaryConn);
    expect(analytics).toBe(analyticsConn);
    expect(primary).not.toBe(analytics);

    const userModel = getMongooseModel(container, "User", "primary");
    const logModel = getMongooseModel(container, "Log", "analytics");

    expect(userModel.modelName).toBe("User");
    expect(logModel.modelName).toBe("Log");

    await app.shutdown();
    expect(primaryConn.closeCalls).toBe(1);
    expect(analyticsConn.closeCalls).toBe(1);
  });
});

describe("Phase 08.4 — Functional & Class-Based DX Parity", () => {
  it("allows functional feature to access typed Mongoose model through context", async () => {
    const connection = new TestMongooseConnection();

    const mongooseFeature = createMongooseFeature({
      connection,
      manageConnection: true,
      models: [{ name: "User", schema: {} }],
      name: "default",
    });

    interface UsersContext {
      readonly userModel: TestMongooseModel;
    }

    const usersFeature = defineFeature<UsersContext>({
      context: (container) => ({
        userModel: getMongooseModel<TestMongooseModel>(container, "User"),
      }),
      name: "users_func",
      routes: {
        routes: {
          "GET /users": async (ctx: unknown) => {
            const context = (ctx as { context: UsersContext }).context;
            const users = (await context.userModel.find({
              email: "alice@rovixjs.dev",
            })) as readonly TestUserDoc[];
            return { body: JSON.stringify(users), statusCode: 200 };
          },
        },
      },
    });

    const app = createApplication({
      configuration: { input: {}, validate: (x) => x },
      features: [mongooseFeature, usersFeature],
    });

    await app.initialize();

    const route = app.routes[0];
    expect(route?.path).toBe("/users");

    const response = (await route?.handler({})) as { body: string; statusCode: number };
    expect(response.statusCode).toBe(200);

    const parsed = JSON.parse(response.body) as TestUserDoc[];
    expect(parsed[0]?.email).toBe("alice@rovixjs.dev");

    await app.shutdown();
  });

  it("allows class-based service and controller to inject Mongoose model via constructor", async () => {
    const connection = new TestMongooseConnection();

    const mongooseFeature = createMongooseFeature({
      connection,
      manageConnection: true,
      models: [{ name: "User", schema: {} }],
      name: "default",
    });

    const UserModelToken = getMongooseModelToken<TestMongooseModel>("User");

    class UsersRepository {
      static readonly inject = [UserModelToken] as const;
      constructor(readonly userModel: TestMongooseModel) {}

      findAll() {
        return this.userModel.find();
      }
    }

    class UsersController {
      static readonly inject = [UsersRepository] as const;
      constructor(readonly repo: UsersRepository) {}

      async list() {
        const users = (await this.repo.findAll()) as readonly TestUserDoc[];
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
      features: [mongooseFeature, usersFeature],
    });

    await app.initialize();

    const container = app.container as ApplicationContainer;
    const controller = container.get(UsersController);
    expect(controller).toBeInstanceOf(UsersController);
    expect(controller.repo.userModel).toBe(connection.models["User"]);

    const result = await controller.list();
    expect(result.statusCode).toBe(200);

    await app.shutdown();
  });
});

describe("Phase 08.4 — Native Mongoose Sessions & Transactions", () => {
  it("supports client sessions and multi-document transactions", async () => {
    const connection = new TestMongooseConnection();

    const mongooseFeature = createMongooseFeature({
      connection,
      manageConnection: true,
      models: [{ name: "User", schema: {} }],
    });

    const app = createApplication({
      configuration: { input: {}, validate: (x) => x },
      features: [mongooseFeature],
    });

    await app.initialize();
    const container = app.container as ApplicationContainer;
    const client = getMongooseClient(container);

    const session = (await client.startSession()) as TestSession;
    expect(connection.startSessionCalls).toBe(1);

    const userModel = getMongooseModel<TestMongooseModel>(container, "User");

    // Execute transaction via withTransaction
    const txResult = await session.withTransaction(async () => {
      await userModel.create({ email: "tx@example.com", name: "TxUser" });
      return { status: "committed" };
    });

    expect(txResult.status).toBe("committed");
    expect(session.committed).toBe(true);
    expect(session.inTransaction).toBe(false);
    expect(userModel.createdDocs).toHaveLength(1);

    await session.endSession();
    expect(session.ended).toBe(true);

    await app.shutdown();
  });
});

describe("Phase 08.4 — Opt-in Real MongoDB Integration", () => {
  it("runs real MongoDB operations when TEST_MONGODB_URI is provided, or skips gracefully", async () => {
    const realMongoUri = process.env["TEST_MONGODB_URI"];

    if (!realMongoUri) {
      // Opt-in test gracefully skipped when no real MongoDB server is configured
      expect(true).toBe(true);
      return;
    }

    const { default: mongoose } = (await import("mongoose")) as unknown as {
      default: {
        createConnection: (uri: string) => MongooseConnectionLike;
      };
    };

    const realConnection = mongoose.createConnection(realMongoUri);

    const feature = createMongooseFeature({
      connection: realConnection,
      manageConnection: true,
      name: "real_mongo",
    });

    const app = createApplication({
      configuration: { input: {}, validate: (x) => x },
      features: [feature],
    });

    await app.initialize();
    expect(app.state).toBe("ready");

    const container = app.container as ApplicationContainer;
    const client = getMongooseClient(container, "real_mongo");
    expect(isMongooseClientAvailable(client)).toBe(true);

    await app.shutdown();
    expect(app.state).toBe("stopped");
  });
});
