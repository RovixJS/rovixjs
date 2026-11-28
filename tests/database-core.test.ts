import { describe, expect, it } from "vitest";

import {
  clearDatabaseTokenCache,
  createDatabaseConnection,
  createDatabaseHealthCheck,
  createDatabaseHealthChecker,
  createDatabaseRegistry,
  createDatabaseToken,
  createMockDatabaseAdapter,
  createUnavailableConnection,
  DatabaseConnectionError,
  DatabaseDisposalError,
  DatabaseDuplicateConnectionError,
  DatabaseError,
  DatabaseNotFoundError,
  getDatabaseConnectionToken,
  getDatabaseToken,
  normalizeConnectionName,
  redactDatabaseError,
  redactDatabaseSecrets,
  redactDatabaseUrl,
} from "../packages/database/src/index.js";

describe("Phase 08.1 — Database Tokens & Naming", () => {
  it("normalizes and validates database connection names", () => {
    expect(normalizeConnectionName()).toBe("default");
    expect(normalizeConnectionName("default")).toBe("default");
    expect(normalizeConnectionName("primary_db")).toBe("primary_db");
    expect(normalizeConnectionName("analytics-replica")).toBe("analytics-replica");

    expect(() => normalizeConnectionName("")).toThrow(DatabaseError);
    expect(() => normalizeConnectionName("   ")).toThrow(DatabaseError);
    expect(() => normalizeConnectionName("db with spaces")).toThrow(DatabaseError);
    expect(() => normalizeConnectionName("db/slash")).toThrow(DatabaseError);
    expect(() => normalizeConnectionName(123 as unknown as string)).toThrow(TypeError);
  });

  it("returns cached branded tokens for identical connection names", () => {
    clearDatabaseTokenCache();
    const token1 = getDatabaseToken("primary");
    const token2 = getDatabaseToken("primary");
    const defaultToken = getDatabaseToken();

    expect(token1).toBe(token2);
    expect(token1.description).toBe("database.client.primary");
    expect(defaultToken.description).toBe("database.client.default");
  });

  it("produces distinct tokens for different connection names without collision", () => {
    clearDatabaseTokenCache();
    const tokenPrimary = getDatabaseToken("primary");
    const tokenAnalytics = getDatabaseToken("analytics");
    const connTokenPrimary = getDatabaseConnectionToken("primary");
    const connTokenAnalytics = getDatabaseConnectionToken("analytics");

    expect(tokenPrimary).not.toBe(tokenAnalytics);
    expect(tokenPrimary).not.toBe(connTokenPrimary);
    expect(tokenAnalytics).not.toBe(connTokenAnalytics);
    expect(connTokenPrimary).not.toBe(connTokenAnalytics);

    expect(tokenPrimary.description).toBe("database.client.primary");
    expect(tokenAnalytics.description).toBe("database.client.analytics");
    expect(connTokenPrimary.description).toBe("database.connection.primary");
    expect(connTokenAnalytics.description).toBe("database.connection.analytics");
  });

  it("createDatabaseToken returns fresh un-cached tokens", () => {
    const fresh1 = createDatabaseToken("primary");
    const fresh2 = createDatabaseToken("primary");

    expect(fresh1).not.toBe(fresh2);
    expect(fresh1.description).toBe("database.client.primary");
    expect(fresh2.description).toBe("database.client.primary");
  });
});

describe("Phase 08.1 — Secret Redaction", () => {
  it("redacts credentials from standard database URIs", () => {
    expect(redactDatabaseSecrets("postgres://admin:s3cr3tP@ss!@localhost:5432/production")).toBe(
      "postgres://admin:***@localhost:5432/production",
    );

    expect(
      redactDatabaseSecrets(
        "mongodb+srv://app_user:complex%20pass@cluster0.abc.mongodb.net/app?retryWrites=true",
      ),
    ).toBe("mongodb+srv://app_user:***@cluster0.abc.mongodb.net/app?retryWrites=true");

    expect(redactDatabaseSecrets("mysql://root:mypassword@127.0.0.1:3306/test")).toBe(
      "mysql://root:***@127.0.0.1:3306/test",
    );
  });

  it("redacts query parameters containing secrets", () => {
    expect(
      redactDatabaseSecrets("postgres://localhost:5432/db?password=supersecret&ssl=true"),
    ).toBe("postgres://localhost:5432/db?password=***&ssl=true");

    expect(
      redactDatabaseSecrets("https://api.db.com/connect?token=jwt.token.here&api_key=secretKey"),
    ).toBe("https://api.db.com/connect?token=***&api_key=***");
  });

  it("redacts key-value connection string secrets", () => {
    expect(
      redactDatabaseSecrets("Server=localhost;Database=mydb;User Id=myuser;Password=supersecret;"),
    ).toBe("Server=localhost;Database=mydb;User Id=myuser;Password=***;");

    expect(redactDatabaseSecrets("host=localhost pwd=mysecret dbname=test")).toBe(
      "host=localhost pwd=*** dbname=test",
    );
  });

  it("redactDatabaseUrl handles undefined gracefully", () => {
    expect(redactDatabaseUrl(undefined)).toBeUndefined();
    expect(redactDatabaseUrl("sqlite::memory:")).toBe("sqlite::memory:");
  });

  it("redactDatabaseError extracts and redacts messages from Error instances", () => {
    const errorWithSecret = new Error(
      "Connection failed to postgres://user:topsecret123@db.internal:5432/app: timeout",
    );
    expect(redactDatabaseError(errorWithSecret)).toBe(
      "Connection failed to postgres://user:***@db.internal:5432/app: timeout",
    );

    expect(redactDatabaseError(null)).toBe("Unknown database error");
    expect(redactDatabaseError(undefined)).toBe("Unknown database error");
  });
});

describe("Phase 08.1 — Database Connection Lifecycle & Health", () => {
  it("creates active database connections with initial state connected", () => {
    const conn = createDatabaseConnection({
      client: { query: () => [] },
      close: () => {},
      kind: "sql",
      name: "test_db",
    });

    expect(conn.name).toBe("test_db");
    expect(conn.kind).toBe("sql");
    expect(conn.state).toBe("connected");
  });

  it("guarantees idempotent close operations", async () => {
    let closeCallCount = 0;
    const conn = createDatabaseConnection({
      client: {},
      close: () => {
        closeCallCount += 1;
      },
      kind: "sql",
      name: "idempotent_test",
    });

    expect(conn.state).toBe("connected");

    await conn.close();
    expect(closeCallCount).toBe(1);
    expect(conn.state).toBe("disconnected");

    // Repeated call must not invoke underlying close again
    await conn.close();
    expect(closeCallCount).toBe(1);
    expect(conn.state).toBe("disconnected");
  });

  it("wraps close failures in DatabaseDisposalError and sets failed state", async () => {
    const conn = createDatabaseConnection({
      client: {},
      close: () => {
        throw new Error("Pool drain failed with password=leak");
      },
      kind: "sql",
      name: "failing_close",
    });

    await expect(conn.close()).rejects.toThrow(DatabaseDisposalError);
    expect(conn.state).toBe("failed");
  });

  it("provides default healthy ping diagnostics", async () => {
    const conn = createDatabaseConnection({
      client: {},
      close: () => {},
      kind: "sql",
      name: "ping_default",
    });

    const status = await conn.ping();
    expect(status.status).toBe("healthy");
    expect(status.name).toBe("ping_default");
    expect(status.latencyMs).toBeGreaterThanOrEqual(0);
    expect(status.timestamp).toBeGreaterThan(0);
  });

  it("supports custom ping handler and captures latency", async () => {
    const conn = createDatabaseConnection({
      client: {},
      close: () => {},
      kind: "mongodb",
      name: "custom_ping",
      ping: () => ({
        details: { replicaSet: "rs0" },
        latencyMs: 15,
        name: "custom_ping",
        status: "healthy",
        timestamp: Date.now(),
      }),
    });

    const status = await conn.ping();
    expect(status.status).toBe("healthy");
    expect(status.latencyMs).toBe(15);
    expect(status.details).toEqual({ replicaSet: "rs0" });
  });

  it("reports unavailable status when pinging disconnected or failed connection", async () => {
    const conn = createDatabaseConnection({
      client: {},
      close: () => {},
      kind: "sql",
      name: "disconnected_ping",
    });

    await conn.close();
    const status = await conn.ping();
    expect(status.status).toBe("unavailable");
  });

  it("catches ping errors and redacts credentials in health status", async () => {
    const conn = createDatabaseConnection({
      client: {},
      close: () => {},
      kind: "sql",
      name: "error_ping",
      ping: () => {
        throw new Error("Query timeout on postgres://user:secretpw@host:5432/db");
      },
    });

    const status = await conn.ping();
    expect(status.status).toBe("unhealthy");
    expect(status.message).toContain("postgres://user:***@host:5432/db");
    expect(status.message).not.toContain("secretpw");
  });

  it("handles aborted signal during health check ping", async () => {
    const controller = new AbortController();
    controller.abort();

    const conn = createDatabaseConnection({
      client: {},
      close: () => {},
      kind: "sql",
      name: "aborted_ping",
    });

    const status = await conn.ping(controller.signal);
    expect(status.status).toBe("unhealthy");
    expect(status.error).toBe("AbortError");
  });

  it("createUnavailableConnection represents failed optional connections", async () => {
    const conn = createUnavailableConnection({
      cause: new Error("Host unreachable with auth=supersecret"),
      kind: "sql",
      name: "optional_failed",
    });

    expect(conn.state).toBe("failed");
    expect(conn.client).toBeUndefined();

    const ping = await conn.ping();
    expect(ping.status).toBe("unavailable");
    expect(ping.message).toContain("auth=***");
    expect(ping.message).not.toContain("supersecret");

    // Close on unavailable connection is safe no-op
    await expect(conn.close()).resolves.toBeUndefined();
  });
});

describe("Phase 08.1 — Health Check Infrastructure", () => {
  it("createDatabaseHealthCheck wraps connection ping", async () => {
    const conn = createDatabaseConnection({
      client: {},
      close: () => {},
      kind: "sql",
      name: "health_test",
    });

    const check = createDatabaseHealthCheck(conn);
    expect(check.name).toBe("health_test");

    const status = await check.check();
    expect(status.status).toBe("healthy");
  });

  it("createDatabaseHealthChecker evaluates single and aggregate health", async () => {
    const conn1 = createDatabaseConnection({
      client: {},
      close: () => {},
      kind: "sql",
      name: "primary",
    });

    const conn2 = createDatabaseConnection({
      client: {},
      close: () => {},
      kind: "mongodb",
      name: "analytics",
    });

    const checker = createDatabaseHealthChecker([conn1, conn2]);

    const primaryStatus = await checker.check("primary");
    expect(primaryStatus.status).toBe("healthy");

    const aggregate = await checker.checkAll();
    expect(aggregate.status).toBe("healthy");
    expect(aggregate.totalConnections).toBe(2);
    expect(aggregate.healthyConnections).toBe(2);
    expect(aggregate.connections).toHaveLength(2);
  });

  it("throws DatabaseNotFoundError when checking unknown connection name", async () => {
    const checker = createDatabaseHealthChecker([]);
    await expect(checker.check("nonexistent")).rejects.toThrow(DatabaseNotFoundError);
  });

  it("computes aggregate status as unhealthy when any connection is unhealthy", async () => {
    const healthyConn = createDatabaseConnection({
      client: {},
      close: () => {},
      kind: "sql",
      name: "healthy_one",
    });

    const unhealthyConn = createDatabaseConnection({
      client: {},
      close: () => {},
      kind: "sql",
      name: "unhealthy_one",
      ping: () => {
        throw new Error("Disk full");
      },
    });

    const checker = createDatabaseHealthChecker([healthyConn, unhealthyConn]);
    const aggregate = await checker.checkAll();

    expect(aggregate.status).toBe("unhealthy");
    expect(aggregate.totalConnections).toBe(2);
    expect(aggregate.healthyConnections).toBe(1);
  });

  it("computes aggregate status as degraded when a connection is unavailable but none are unhealthy", async () => {
    const healthyConn = createDatabaseConnection({
      client: {},
      close: () => {},
      kind: "sql",
      name: "primary",
    });

    const unavailableConn = createUnavailableConnection({
      cause: "Optional connection down",
      kind: "sql",
      name: "cache_db",
    });

    const checker = createDatabaseHealthChecker([healthyConn, unavailableConn]);
    const aggregate = await checker.checkAll();

    expect(aggregate.status).toBe("degraded");
    expect(aggregate.totalConnections).toBe(2);
    expect(aggregate.healthyConnections).toBe(1);
  });
});

describe("Phase 08.1 — Database Registry", () => {
  it("registers named database connections and prevents duplicates", () => {
    const registry = createDatabaseRegistry();
    const adapter = createMockDatabaseAdapter({ name: "mock_sql" });

    registry.register({
      adapter,
      name: "primary",
      options: { url: "postgres://localhost/primary" },
    });

    expect(registry.has("primary")).toBe(true);
    expect(registry.has("secondary")).toBe(false);
    expect(registry.getNames()).toEqual(["primary"]);

    expect(() =>
      registry.register({
        adapter,
        name: "primary",
        options: { url: "postgres://localhost/duplicate" },
      }),
    ).toThrow(DatabaseDuplicateConnectionError);
  });

  it("toFeature produces a single FeatureDefinition with exported tokens", () => {
    const registry = createDatabaseRegistry();
    const adapter1 = createMockDatabaseAdapter({ name: "mock_1" });
    const adapter2 = createMockDatabaseAdapter({ name: "mock_2" });

    registry.register({ adapter: adapter1, name: "db_one", options: {} });
    registry.register({ adapter: adapter2, name: "db_two", options: {} });

    const feature = registry.toFeature({ name: "app:databases" });
    expect(feature.name).toBe("app:databases");
    expect(feature.global).toBe(true);
    expect(feature.providers).toHaveLength(4); // 2 connection providers + 2 client providers
    expect(feature.exports).toHaveLength(4);
  });

  it("get returns registered connection and throws on unknown name", () => {
    const registry = createDatabaseRegistry();
    const adapter = createMockDatabaseAdapter();
    registry.register({ adapter, name: "analytics", options: {} });

    expect(registry.get("analytics").name).toBe("analytics");
    expect(() => registry.get("unknown_db")).toThrow(DatabaseNotFoundError);

    registry.clear();
    expect(registry.getNames()).toHaveLength(0);
    expect(registry.has("analytics")).toBe(false);
  });
});

describe("Phase 08.1 — Mock Database Adapter Capabilities", () => {
  it("supports configurable delays, queries, and error simulations", async () => {
    const adapter = createMockDatabaseAdapter({
      connectDelayMs: 5,
      name: "delayed_mock",
      pingDelayMs: 5,
      shouldFailClose: true,
      shouldFailPing: true,
    });

    const conn = await adapter.connect({});
    expect(conn.name).toBe("default");
    expect(adapter.connectCalls).toBe(1);

    const pingStatus = await conn.ping();
    expect(pingStatus.status).toBe("unhealthy");
    expect(pingStatus.message).toContain("Mock ping error");

    await expect(conn.close()).rejects.toThrow(DatabaseDisposalError);
    expect(adapter.closeCalls).toBe(1);
  });

  it("aborts connection when signal is already aborted", async () => {
    const adapter = createMockDatabaseAdapter();
    const controller = new AbortController();
    controller.abort();

    await expect(adapter.connect({}, controller.signal)).rejects.toThrow(DatabaseConnectionError);
  });
});
