// @ts-check
import {
  createToken,
  defineProvider,
  ProviderGraphBuilder,
} from "../../packages/core/dist/index.js";
import { ResourceManager } from "../../packages/core/dist/resource-manager.js";
import { runMicroBenchmark } from "../infrastructure/micro-benchmarker.mjs";

/**
 * Runs the Dependency Injection Benchmark Suite.
 * @param {{ durationMs?: number, warmupIterations?: number }} [config]
 */
export async function runDiSuite(config = {}) {
  const { durationMs = 1000, warmupIterations = 500 } = config;
  const results = [];

  const configToken = createToken("Config");
  const dbToken = createToken("Database");
  const repoToken = createToken("Repository");
  const serviceToken = createToken("Service");
  const requestScopedToken = createToken("RequestTracker");

  class DatabaseClient {
    constructor(cfg) {
      this.cfg = cfg;
    }
  }

  class UserRepository {
    constructor(db) {
      this.db = db;
    }
  }

  class UserService {
    constructor(repo) {
      this.repo = repo;
    }
  }

  class RequestTracker {
    constructor() {
      this.id = Math.random().toString(36);
    }
  }

  const builder = new ProviderGraphBuilder();
  const { graph } = builder.build({
    providers: [
      defineProvider({
        provide: configToken,
        useValue: { port: 3000, host: "localhost" },
      }),
      defineProvider({
        provide: dbToken,
        factory: (cfg) => new DatabaseClient(cfg),
        inject: [configToken],
        scope: "singleton",
      }),
      defineProvider({
        provide: repoToken,
        factory: (db) => new UserRepository(db),
        inject: [dbToken],
        scope: "singleton",
      }),
      defineProvider({
        provide: serviceToken,
        factory: (repo) => new UserService(repo),
        inject: [repoToken],
        scope: "singleton",
      }),
      defineProvider({
        provide: requestScopedToken,
        useClass: RequestTracker,
        scope: "request",
      }),
    ],
  });

  const resources = new ResourceManager();
  await graph.initialize(resources);

  // 1. Singleton Resolution
  const singletonResult = await runMicroBenchmark({
    name: "DI: Singleton Resolution (Service Token)",
    fn: () => {
      graph.get(serviceToken);
    },
    durationMs,
    warmupIterations,
  });
  results.push(singletonResult);

  // 2. Transient Resolution with Deep Dependencies
  const transientServiceToken = createToken("TransientService");
  const transientRepoToken = createToken("TransientRepo");

  const transientBuilder = new ProviderGraphBuilder();
  const { graph: transientGraph } = transientBuilder.build({
    providers: [
      defineProvider({
        provide: configToken,
        useValue: { port: 3000 },
      }),
      defineProvider({
        provide: dbToken,
        factory: (cfg) => new DatabaseClient(cfg),
        inject: [configToken],
        scope: "singleton",
      }),
      defineProvider({
        provide: transientRepoToken,
        factory: (db) => new UserRepository(db),
        inject: [dbToken],
        scope: "transient",
      }),
      defineProvider({
        provide: transientServiceToken,
        factory: (repo) => new UserService(repo),
        inject: [transientRepoToken],
        scope: "transient",
      }),
    ],
  });

  await transientGraph.initialize(resources);

  const transientResult = await runMicroBenchmark({
    name: "DI: Transient Deep Resolution (2-tier instantiation)",
    fn: () => {
      transientGraph.get(transientServiceToken);
    },
    durationMs,
    warmupIterations,
  });
  results.push(transientResult);

  // 3. Request-Scoped Container Creation & Resolution
  const requestScopeResult = await runMicroBenchmark({
    name: "DI: Request Scope (Create Container + Resolve + Dispose)",
    fn: async () => {
      const scope = graph.createRequestScope();
      scope.get(requestScopedToken);
      await scope.dispose();
    },
    durationMs,
    warmupIterations,
  });
  results.push(requestScopeResult);

  return results;
}
