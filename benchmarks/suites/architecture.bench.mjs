// @ts-check
import {
  createToken,
  defineProvider,
  ProviderGraphBuilder,
} from "../../packages/core/dist/index.js";
import { ResourceManager } from "../../packages/core/dist/resource-manager.js";
import { runMicroBenchmark } from "../infrastructure/micro-benchmarker.mjs";

/**
 * Runs the Architecture Benchmark Suite:
 * Comparing Functional Controller style vs Class-based Controller with DI resolution.
 * @param {{ durationMs?: number, warmupIterations?: number }} [config]
 */
export async function runArchitectureSuite(config = {}) {
  const { durationMs = 1000, warmupIterations = 500 } = config;
  const results = [];

  // --- 1. FUNCTIONAL CONTROLLER ---
  const functionalService = {
    getUser(id) {
      return { id, name: "User " + id, role: "member" };
    },
  };

  const functionalHandler = (ctx) => {
    const user = functionalService.getUser(ctx.params.id);
    return {
      statusCode: 200,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(user),
    };
  };

  const sampleContext = {
    params: { id: "user_42" },
    pathname: "/api/users/user_42",
    queryString: "",
  };

  const functionalResult = await runMicroBenchmark({
    name: "Architecture: Functional Controller Dispatch",
    fn: () => {
      functionalHandler(sampleContext);
    },
    durationMs,
    warmupIterations,
  });
  results.push(functionalResult);

  // --- 2. CLASS-BASED CONTROLLER WITH DI CONTAINER RESOLUTION ---
  const serviceToken = createToken("UsersService");
  const controllerToken = createToken("UsersController");

  class UsersService {
    getUser(id) {
      return { id, name: "User " + id, role: "member" };
    }
  }

  class UsersController {
    /**
     * @param {UsersService} service
     */
    constructor(service) {
      this.service = service;
    }

    handle(ctx) {
      const user = this.service.getUser(ctx.params.id);
      return {
        statusCode: 200,
        headers: { "content-type": "application/json" },
        body: JSON.stringify(user),
      };
    }
  }

  const builder = new ProviderGraphBuilder();
  const { graph } = builder.build({
    providers: [
      defineProvider({
        provide: serviceToken,
        useClass: UsersService,
        scope: "singleton",
      }),
      defineProvider({
        provide: controllerToken,
        factory: (service) => new UsersController(/** @type {UsersService} */ (service)),
        inject: [serviceToken],
        scope: "singleton",
      }),
    ],
  });

  const resources = new ResourceManager();
  await graph.initialize(resources);

  const classResult = await runMicroBenchmark({
    name: "Architecture: Class Controller (DI Resolved)",
    fn: () => {
      /** @type {UsersController} */
      const controller = graph.get(controllerToken);
      controller.handle(sampleContext);
    },
    durationMs,
    warmupIterations,
  });
  results.push(classResult);

  // --- 3. CLASS CONTROLLER (PER-REQUEST TRANSIENT RESOLUTION) ---
  const transientControllerToken = createToken("TransientUsersController");
  const transientBuilder = new ProviderGraphBuilder();
  const { graph: transientGraph } = transientBuilder.build({
    providers: [
      defineProvider({
        provide: serviceToken,
        useClass: UsersService,
        scope: "singleton",
      }),
      defineProvider({
        provide: transientControllerToken,
        factory: (service) => new UsersController(/** @type {UsersService} */ (service)),
        inject: [serviceToken],
        scope: "transient",
      }),
    ],
  });

  await transientGraph.initialize(resources);

  const transientResult = await runMicroBenchmark({
    name: "Architecture: Class Controller (Transient DI Resolved)",
    fn: () => {
      /** @type {UsersController} */
      const controller = transientGraph.get(transientControllerToken);
      controller.handle(sampleContext);
    },
    durationMs,
    warmupIterations,
  });
  results.push(transientResult);

  return results;
}
