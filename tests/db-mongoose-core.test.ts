import { describe, expect, it } from "vitest";

import {
  createMongooseAdapter,
  createUnavailableMongooseClient,
  createUnavailableMongooseModel,
  getMongooseConnectionToken,
  getMongooseModelToken,
  getMongooseToken,
  registerMongooseModel,
  type MongooseConnectionLike,
  type MongooseModelLike,
} from "../packages/db-mongoose/src/index.js";

interface TestUserDoc {
  readonly email: string;
  readonly id: string;
  readonly name: string;
}

class TestMongooseModel implements MongooseModelLike<TestUserDoc> {
  readonly modelName: string;
  readonly schema: unknown;
  createCalls = 0;
  findCalls = 0;

  constructor(modelName: string, schema: unknown = {}) {
    this.modelName = modelName;
    this.schema = schema;
  }

  find(): unknown {
    this.findCalls += 1;
    return Promise.resolve<readonly TestUserDoc[]>([
      { email: "alice@example.com", id: "u-1", name: "Alice" },
    ]);
  }

  create(docs: unknown): Promise<unknown> {
    this.createCalls += 1;
    return Promise.resolve(docs);
  }
}

class TestMongooseConnection implements MongooseConnectionLike {
  readyState = 1;
  closeCalls = 0;
  destroyCalls = 0;
  startSessionCalls = 0;
  models: Record<string, MongooseModelLike> = {};
  shouldFailPing = false;

  readonly db = {
    command: (cmd: Readonly<Record<string, unknown>>): Promise<unknown> => {
      if (this.shouldFailPing) {
        return Promise.reject(
          new Error("Authentication failed on mongodb://admin:secret123@localhost:27017/testdb"),
        );
      }
      if (cmd["ping"] === 1) {
        return Promise.resolve({ ok: 1 });
      }
      return Promise.resolve({});
    },
    admin: () => ({
      ping: (): Promise<unknown> => {
        if (this.shouldFailPing) {
          return Promise.reject(new Error("Admin ping failed"));
        }
        return Promise.resolve({ ok: 1 });
      },
    }),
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

  destroy(): Promise<void> {
    this.destroyCalls += 1;
    this.readyState = 0;
    return Promise.resolve();
  }
}

describe("Phase 08.4 — Mongoose Tokens & Metadata", () => {
  it("getMongooseToken and getMongooseConnectionToken return branded tokens", () => {
    const defaultToken = getMongooseToken();
    const primaryToken = getMongooseToken("primary");
    const analyticsToken = getMongooseToken("analytics");

    expect(defaultToken.description).toBe("database.client.default");
    expect(primaryToken.description).toBe("database.client.primary");
    expect(analyticsToken.description).toBe("database.client.analytics");
    expect(primaryToken).not.toBe(analyticsToken);

    const defaultConnToken = getMongooseConnectionToken();
    const primaryConnToken = getMongooseConnectionToken("primary");

    expect(defaultConnToken.description).toBe("database.connection.default");
    expect(primaryConnToken.description).toBe("database.connection.primary");
    expect(primaryConnToken).not.toBe(primaryToken);
  });

  it("getMongooseModelToken returns scoped token for named connection", () => {
    const defaultUserToken = getMongooseModelToken("User");
    const primaryUserToken = getMongooseModelToken("User", "primary");
    const logsToken = getMongooseModelToken("Log", "analytics");

    expect(defaultUserToken.description).toBe("database.mongoose.model.default.User");
    expect(primaryUserToken.description).toBe("database.mongoose.model.primary.User");
    expect(logsToken.description).toBe("database.mongoose.model.analytics.Log");
    expect(defaultUserToken).not.toBe(primaryUserToken);
  });
});

describe("Phase 08.4 — Mongoose Adapter Construction & Sources", () => {
  it("creates adapter from existing connection and closes by default", async () => {
    const connection = new TestMongooseConnection();
    const adapter = createMongooseAdapter({
      connection,
      manageConnection: true,
      name: "existing_conn",
    });

    expect(adapter.name).toBe("existing_conn");
    expect(adapter.kind).toBe("mongodb");

    const conn = await adapter.connect({ name: "existing_conn" });
    expect(conn.name).toBe("existing_conn");
    expect(conn.state).toBe("connected");
    expect(conn.client).toBe(connection);

    await conn.close();
    expect(connection.closeCalls).toBe(1);
    expect(conn.state).toBe("disconnected");

    // Idempotent close
    await conn.close();
    expect(connection.closeCalls).toBe(1);
  });

  it("preserves external ownership when manageConnection is false", async () => {
    const connection = new TestMongooseConnection();
    const adapter = createMongooseAdapter({
      connection,
      manageConnection: false,
      name: "external_conn",
    });

    const conn = await adapter.connect({ name: "external_conn" });
    expect(conn.state).toBe("connected");

    await conn.close();
    // External connection must NOT be closed!
    expect(connection.closeCalls).toBe(0);
    expect(conn.state).toBe("disconnected");
  });

  it("creates adapter from descriptor with custom close", async () => {
    const connection = new TestMongooseConnection();
    let customCloseCalled = false;

    const adapter = createMongooseAdapter({
      connection: {
        close: () => {
          customCloseCalled = true;
          return connection.close();
        },
        connection,
      },
    });

    const conn = await adapter.connect({ name: "descriptor_conn" });
    await conn.close();

    expect(customCloseCalled).toBe(true);
    expect(connection.closeCalls).toBe(1);
  });

  it("creates adapter from factory returning connection", async () => {
    let factoryCalled = false;
    const connection = new TestMongooseConnection();

    const adapter = createMongooseAdapter({
      connection: (options) => {
        factoryCalled = true;
        expect(options?.uri).toBe("mongodb://localhost/factory");
        return connection;
      },
    });

    const conn = await adapter.connect({ uri: "mongodb://localhost/factory" });
    expect(factoryCalled).toBe(true);
    expect(conn.client).toBe(connection);
    await conn.close();
    expect(connection.closeCalls).toBe(1);
  });

  it("rejects connection immediately when signal is already aborted", async () => {
    const connection = new TestMongooseConnection();
    const adapter = createMongooseAdapter({ connection });

    const controller = new AbortController();
    controller.abort();

    await expect(adapter.connect({ name: "aborted_db" }, controller.signal)).rejects.toThrow(
      "Mongoose connection aborted by signal",
    );
  });

  it("redacts credentials from error messages when connection fails", async () => {
    const adapter = createMongooseAdapter({
      connection: () => {
        throw new Error("Cannot reach mongodb://appuser:supersecret123@host:27017/prod");
      },
    });

    const connectPromise = adapter.connect({ name: "failing_factory" });
    await expect(connectPromise).rejects.toThrow("Cannot reach");
    await expect(connectPromise).rejects.toThrow("mongodb://appuser:***@host:27017/prod");
    await expect(connectPromise).rejects.not.toThrow("supersecret123");
  });

  it("invokes emergency destroy() when close() teardown times out or aborts", async () => {
    let destroyCalls = 0;
    const controller = new AbortController();

    const hangingConnection = new TestMongooseConnection();
    hangingConnection.close = () => {
      controller.abort();
      return new Promise<void>((resolve) => setTimeout(resolve, 500));
    };
    hangingConnection.destroy = () => {
      destroyCalls += 1;
      return Promise.resolve();
    };

    const adapter = createMongooseAdapter({
      connection: hangingConnection,
      manageConnection: true,
    });
    const conn = await adapter.connect({ name: "emergency_destroy_db" });

    await expect(conn.close(controller.signal)).rejects.toThrow();
    expect(destroyCalls).toBe(1);
  });
});

describe("Phase 08.4 — Mongoose Model Registration", () => {
  it("registers new model on connection or reuses existing model safely", () => {
    const connection = new TestMongooseConnection();
    const schema = { name: String };

    const model1 = registerMongooseModel(connection, { name: "User", schema });
    expect(model1.modelName).toBe("User");
    expect(connection.models["User"]).toBe(model1);

    // Repeated registration reuses existing compiled model without OverwriteModelError
    const model2 = registerMongooseModel(connection, { name: "User", schema });
    expect(model2).toBe(model1);
  });
});

describe("Phase 08.4 — Mongoose Health Checks & Ping", () => {
  it("executes default ping via connection.db.command({ ping: 1 })", async () => {
    const connection = new TestMongooseConnection();
    const adapter = createMongooseAdapter({ connection });

    const conn = await adapter.connect({ name: "health_mongoose" });
    const health = await conn.ping();

    expect(health.status).toBe("healthy");
    expect(health.name).toBe("health_mongoose");
    expect(health.latencyMs).toBeGreaterThanOrEqual(0);

    await conn.close();
  });

  it("reports unhealthy when connection.readyState is not connected (1)", async () => {
    const connection = new TestMongooseConnection();
    connection.readyState = 0; // Disconnected

    const adapter = createMongooseAdapter({ connection });
    const conn = await adapter.connect({ name: "disconnected_db" });
    const health = await conn.ping();

    expect(health.status).toBe("unhealthy");
    expect(health.message).toContain("readyState: 0");

    await conn.close();
  });

  it("supports custom ping function", async () => {
    const connection = new TestMongooseConnection();
    let customPingInvoked = false;

    const adapter = createMongooseAdapter({
      connection,
      ping: (conn) => {
        customPingInvoked = true;
        expect(conn).toBe(connection);
        return {
          latencyMs: 12,
          name: "custom_ping",
          status: "healthy",
          timestamp: Date.now(),
        };
      },
    });

    const conn = await adapter.connect({ name: "custom_ping_conn" });
    const health = await conn.ping();

    expect(customPingInvoked).toBe(true);
    expect(health.status).toBe("healthy");
    expect(health.latencyMs).toBe(12);

    await conn.close();
  });

  it("catches ping errors and redacts credentials in health diagnostic", async () => {
    const connection = new TestMongooseConnection();
    connection.shouldFailPing = true;

    const adapter = createMongooseAdapter({ connection });
    const conn = await adapter.connect({ name: "failing_ping_db" });

    const health = await conn.ping();
    expect(health.status).toBe("unhealthy");
    expect(health.message).toContain("mongodb://admin:***@localhost:27017/testdb");
    expect(health.message).not.toContain("secret123");

    await conn.close();
  });

  it("handles aborted signal during health check ping", async () => {
    const connection = new TestMongooseConnection();
    const adapter = createMongooseAdapter({ connection });
    const conn = await adapter.connect({ name: "aborted_ping_db" });

    const controller = new AbortController();
    controller.abort();

    const health = await conn.ping(controller.signal);
    expect(health.status).toBe("unhealthy");
    expect(health.error).toBe("AbortError");

    await conn.close();
  });
});

describe("Phase 08.4 — Unavailable Proxies", () => {
  it("unavailable client and model proxies throw actionable error with cause", () => {
    const client = createUnavailableMongooseClient(
      "opt_conn",
      new Error("Failed connect: mongodb://admin:secret123@host/db"),
    );
    const model = createUnavailableMongooseModel(
      "User",
      "opt_conn",
      new Error("Failed connect: mongodb://admin:secret123@host/db"),
    );

    // Function invocation throws actionable error
    expect(() => (client as () => unknown)()).toThrow('Mongoose client "opt_conn" is unavailable');
    expect(() => (client as () => unknown)()).toThrow("mongodb://admin:***@host/db");
    expect(() => (client as () => unknown)()).not.toThrow("secret123");

    expect(() => (model as () => unknown)()).toThrow(
      'Mongoose model "User" on connection "opt_conn" is unavailable',
    );
    expect(() => (model as () => unknown)()).toThrow("mongodb://admin:***@host/db");
    expect(() => (model as () => unknown)()).not.toThrow("secret123");

    // Property access throws actionable error
    expect(() => (client as Record<string, unknown>)["model"]).toThrow(
      'Mongoose client "opt_conn" is unavailable',
    );
    expect(() => (model as Record<string, unknown>)["find"]).toThrow(
      'Mongoose model "User" on connection "opt_conn" is unavailable',
    );

    // Thenable traps return undefined for promise resolution
    expect((client as Record<string, unknown>)["then"]).toBeUndefined();
    expect((model as Record<string, unknown>)["then"]).toBeUndefined();
  });
});
