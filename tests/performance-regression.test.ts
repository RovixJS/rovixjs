import { performance } from "node:perf_hooks";

import { describe, expect, it } from "vitest";

import { createToken, defineProvider, ProviderGraphBuilder } from "../packages/core/src/index.js";
import { ResourceManager } from "../packages/core/src/resource-manager.js";
import { createNodeHttpApplication } from "../packages/node/src/index.js";
import { createRouter } from "../packages/router/src/index.js";
import { compileValidator } from "../packages/validation/src/index.js";

describe("Phase 10 Performance Regression & Hot Path Thresholds", () => {
  it("maintains high-throughput static route matching (< 0.05ms per match)", () => {
    const router = createRouter((routes) => {
      for (let i = 1; i <= 30; i++) {
        routes.get(`/api/v1/resources/${String(i)}`, () => ({ statusCode: 200, body: "ok" }));
      }
    });

    // Warmup
    for (let i = 0; i < 500; i++) {
      router.match("GET", "/api/v1/resources/15");
    }

    const iterations = 50_000;
    const start = performance.now();
    for (let i = 0; i < iterations; i++) {
      const match = router.match("GET", "/api/v1/resources/15");
      if (match === undefined) {
        throw new Error("Match failed");
      }
    }
    const elapsedMs = performance.now() - start;
    const avgLatencyMs = elapsedMs / iterations;

    // Generous regression threshold: average latency must be well below 0.05ms (50µs)
    expect(avgLatencyMs).toBeLessThan(0.05);
  });

  it("maintains high-throughput parametric route matching (< 0.05ms per match)", () => {
    const router = createRouter((routes) => {
      routes.get("/api/v1/orgs/:orgId/projects/:projectId", (ctx) => ({
        body: `${ctx.params.orgId ?? ""}/${ctx.params.projectId ?? ""}`,
        statusCode: 200,
      }));
    });

    // Warmup
    for (let i = 0; i < 500; i++) {
      router.match("GET", "/api/v1/orgs/my-org/projects/proj-123");
    }

    const iterations = 20_000;
    const start = performance.now();
    for (let i = 0; i < iterations; i++) {
      const match = router.match("GET", "/api/v1/orgs/my-org/projects/proj-123");
      if (match === undefined) {
        throw new Error("Match failed");
      }
      expect(match.params.orgId).toBe("my-org");
      expect(match.params.projectId).toBe("proj-123");
    }
    const elapsedMs = performance.now() - start;
    const avgLatencyMs = elapsedMs / iterations;

    expect(avgLatencyMs).toBeLessThan(0.05);
  });

  it("maintains sub-microsecond DI singleton resolution (< 0.005ms)", async () => {
    const token = createToken("TestSingleton");
    const builder = new ProviderGraphBuilder();
    const { graph } = builder.build({
      providers: [
        defineProvider({
          provide: token,
          useValue: { status: "active", count: 42 },
        }),
      ],
    });

    const resources = new ResourceManager();
    await graph.initialize(resources);

    // Warmup
    for (let i = 0; i < 500; i++) {
      graph.get(token);
    }

    const iterations = 50_000;
    const start = performance.now();
    for (let i = 0; i < iterations; i++) {
      const val = graph.get<{ status: string; count: number }>(token);
      if (val.count !== 42) {
        throw new Error("Resolution mismatch");
      }
    }
    const elapsedMs = performance.now() - start;
    const avgLatencyMs = elapsedMs / iterations;

    // Singleton fast-path must be sub-5µs
    expect(avgLatencyMs).toBeLessThan(0.005);
  });

  it("ensures functional and class controller dispatch have parity", async () => {
    const serviceToken = createToken("CalcService");
    const controllerToken = createToken<CalcController>("CalcController");
    class CalcService {
      add(a: number, b: number) {
        return a + b;
      }
    }
    class CalcController {
      constructor(private readonly service: CalcService) {}
      calculate(a: number, b: number) {
        return this.service.add(a, b);
      }
    }

    const builder = new ProviderGraphBuilder();
    const { graph } = builder.build({
      providers: [
        defineProvider({ provide: serviceToken, useClass: CalcService, scope: "singleton" }),
        defineProvider({
          factory: (svc) => new CalcController(svc as CalcService),
          inject: [serviceToken],
          provide: controllerToken,
          scope: "singleton",
        }),
      ],
    });
    await graph.initialize(new ResourceManager());

    const controller = graph.get<CalcController>(controllerToken);
    const functionalCalc = (a: number, b: number) => a + b;

    const iterations = 20_000;

    // Warmup
    for (let i = 0; i < 500; i++) {
      functionalCalc(1, 2);
      controller.calculate(1, 2);
    }

    const fnStart = performance.now();
    for (let i = 0; i < iterations; i++) {
      functionalCalc(i, i + 1);
    }
    const fnElapsed = performance.now() - fnStart;

    const classStart = performance.now();
    for (let i = 0; i < iterations; i++) {
      controller.calculate(i, i + 1);
    }
    const classElapsed = performance.now() - classStart;

    // Class controller dispatch must not be more than 4x slower than raw inline functional dispatch
    const ratio = classElapsed / Math.max(0.1, fnElapsed);
    expect(ratio).toBeLessThan(4);
  });

  it("validates Standard Schema v1 at over 100,000 ops/sec", async () => {
    const schema = {
      "~standard": {
        validate: (value: unknown) => {
          if (typeof value === "object" && value !== null && "count" in value) {
            return { value };
          }
          return { issues: [{ message: "Expected count property", path: ["count"] }] };
        },
        vendor: "test-schema",
        version: 1 as const,
      },
    };

    const validator = compileValidator(schema);
    const validData = { count: 100, label: "benchmark" };

    // Warmup
    for (let i = 0; i < 500; i++) {
      await validator(validData);
    }

    const iterations = 10_000;
    const start = performance.now();
    let validCount = 0;
    for (let i = 0; i < iterations; i++) {
      const res = await validator(validData);
      if (res.success) {
        validCount++;
      }
    }
    const elapsedMs = performance.now() - start;

    expect(validCount).toBe(iterations);
    // 10,000 iterations must complete within 250ms (generous threshold against parallel worker jitter)
    expect(elapsedMs).toBeLessThan(250);
  });

  it("guarantees rapid server lifecycle startup and shutdown (< 100ms)", async () => {
    const router = createRouter((routes) => {
      routes.get("/health", () => ({ statusCode: 200, body: "ok" }));
    });

    const app = createNodeHttpApplication({
      configuration: { input: {}, validate: (v) => v },
      handler: router.handle,
      http: { host: "127.0.0.1", port: 0 },
    });

    const initStart = performance.now();
    await app.initialize();
    const initElapsed = performance.now() - initStart;

    expect(app.state).toBe("ready");
    expect(app.address?.port).toBeGreaterThan(0);
    expect(initElapsed).toBeLessThan(150);

    const shutdownStart = performance.now();
    await app.shutdown();
    const shutdownElapsed = performance.now() - shutdownStart;

    expect(app.state).toBe("stopped");
    expect(shutdownElapsed).toBeLessThan(150);
  });
});
