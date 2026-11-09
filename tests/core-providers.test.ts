import { describe, expect, it } from "vitest";

import { createApplicationWithProviders } from "../packages/core/src/application.js";
import {
  InternalProviderError,
  InternalProviderRegistry,
  type InternalProviderDefinition,
} from "../packages/core/src/internal/providers.js";
import { ResourceManager } from "../packages/core/src/resource-manager.js";

function factory<T>(
  token: string | symbol,
  dependencies: readonly (string | symbol)[],
  create: (dependencies: readonly unknown[]) => T,
): InternalProviderDefinition<T> {
  return {
    dependencies,
    factory: (...resolved: never[]) => create(resolved),
    kind: "factory",
    token,
  };
}

describe("internal provider foundation", () => {
  it("registers and initializes dependencies in stable topological order", async () => {
    const registry = new InternalProviderRegistry();
    const initialized: string[] = [];
    registry.register({ kind: "value", token: "config", value: { port: 3000 } });
    registry.register({
      ...factory("database", ["config"], ([config]) => ({
        port: (config as { port: number }).port,
      })),
      initialize: () => initialized.push("database"),
    });
    registry.register({
      ...factory("service", ["database"], ([database]) => ({ database })),
      initialize: () => initialized.push("service"),
    });
    registry.register({ kind: "alias", target: "service", token: "serviceAlias" });

    const graph = registry.compile();
    const resources = new ResourceManager();
    await graph.initialize(resources);

    expect(graph.initializationOrder).toEqual(["config", "database", "service", "serviceAlias"]);
    expect(initialized).toEqual(["database", "service"]);
    expect(graph.get<{ database: { port: number } }>("service").database.port).toBe(3000);
    expect(graph.get("serviceAlias")).toBe(graph.get("service"));
    await graph.initialize(resources);
    expect(initialized).toEqual(["database", "service"]);
  });

  it("constructs classes from explicit dependency metadata", async () => {
    class Repository {
      readonly config: unknown;

      constructor(config: unknown) {
        this.config = config;
      }
    }

    const registry = new InternalProviderRegistry();
    const config = { name: "primary" };
    registry.register({ kind: "value", token: "config", value: config });
    registry.register({
      dependencies: ["config"],
      kind: "class",
      token: Repository,
      useClass: Repository,
    });
    const graph = registry.compile();
    await graph.initialize(new ResourceManager());

    expect(graph.get(Repository)).toBeInstanceOf(Repository);
    expect(graph.get(Repository).config).toBe(config);
  });

  it("reports missing dependencies with the complete safe path", () => {
    const registry = new InternalProviderRegistry();
    registry.register(factory("service", ["repository"], () => ({})));

    expect(() => registry.compile()).toThrow(
      expect.objectContaining({
        code: "ROVIX_CORE_PROVIDER_MISSING",
        context: { path: "service -> repository", token: "repository" },
      }),
    );
  });

  it("reports circular dependencies with their path", () => {
    const registry = new InternalProviderRegistry();
    registry.register(factory("first", ["second"], () => ({})));
    registry.register(factory("second", ["third"], () => ({})));
    registry.register(factory("third", ["first"], () => ({})));

    expect(() => registry.compile()).toThrow(
      expect.objectContaining({
        code: "ROVIX_CORE_PROVIDER_CYCLE",
        context: { path: "first -> second -> third -> first", token: "first" },
      }),
    );
  });

  it("rejects duplicate and late registration", () => {
    const registry = new InternalProviderRegistry();
    registry.register({ kind: "value", token: "config", value: {} });
    expect(() => {
      registry.register({ kind: "value", token: "config", value: {} });
    }).toThrow(expect.objectContaining({ code: "ROVIX_CORE_PROVIDER_DUPLICATE" }));
    registry.compile();
    expect(() => {
      registry.register({ kind: "value", token: "late", value: {} });
    }).toThrow(expect.objectContaining({ code: "ROVIX_CORE_PROVIDER_REGISTRATION_CLOSED" }));
  });

  it("disposes container-owned providers in reverse dependency order", async () => {
    const registry = new InternalProviderRegistry();
    const disposed: string[] = [];
    registry.register({
      ...factory("database", [], () => ({})),
      dispose: () => disposed.push("database"),
    });
    registry.register({
      ...factory("service", ["database"], () => ({})),
      dispose: () => disposed.push("service"),
    });
    registry.register({
      dispose: () => disposed.push("external"),
      kind: "value",
      token: "external",
      value: {},
    });
    const resources = new ResourceManager();
    await registry.compile().initialize(resources);

    await resources.disposeAll(1_000);

    expect(disposed).toEqual(["service", "database"]);
  });

  it("integrates provider failure with application rollback", async () => {
    const original = new Error("provider initialization failed");
    const disposed: string[] = [];
    let laterProviderInitialized = false;
    const app = createApplicationWithProviders({
      configuration: { input: {}, validate: () => ({}) },
      providers: [
        {
          dispose: () => disposed.push("first"),
          factory: () => ({}),
          kind: "factory",
          token: "first",
        },
        {
          dependencies: ["first"],
          dispose: () => disposed.push("second"),
          factory: () => ({}),
          initialize: () => {
            throw original;
          },
          kind: "factory",
          token: "second",
        },
        {
          dependencies: ["second"],
          factory: () => ({}),
          initialize: () => {
            laterProviderInitialized = true;
          },
          kind: "factory",
          token: "later",
        },
      ],
    });

    const failure = await app.initialize().catch((error: unknown) => error);

    expect((failure as Error).cause).toBe(original);
    expect(disposed).toEqual(["second", "first"]);
    expect(laterProviderInitialized).toBe(false);
    expect(app.state).toBe("failed");
  });

  it("supports owned symbol-token resources without exposing the token value", async () => {
    const token = Symbol("database client");
    const registry = new InternalProviderRegistry();
    let disposed = false;
    registry.register({
      dispose: () => {
        disposed = true;
      },
      factory: () => ({}),
      kind: "factory",
      token,
    });
    const resources = new ResourceManager();
    await registry.compile().initialize(resources);
    await resources.disposeAll(1_000);

    expect(disposed).toBe(true);
  });

  it("rejects resolution before initialization", () => {
    const registry = new InternalProviderRegistry();
    registry.register({ kind: "value", token: "config", value: {} });
    const graph = registry.compile();

    expect(() => graph.get("config")).toThrow(InternalProviderError);
  });
});
