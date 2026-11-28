// @ts-check
import {
  compileValidator,
  createValidationMiddleware,
} from "../../packages/validation/dist/index.js";
import { runMicroBenchmark } from "../infrastructure/micro-benchmarker.mjs";

/**
 * Runs the Validation Benchmark Suite.
 * @param {{ durationMs?: number, warmupIterations?: number }} [config]
 */
export async function runValidationSuite(config = {}) {
  const { durationMs = 1000, warmupIterations = 500 } = config;
  const results = [];

  // Mock Standard Schema v1 compliant object validator
  const standardSchema = {
    "~standard": {
      version: 1,
      vendor: "benchmark-mock",
      validate: (value) => {
        if (typeof value !== "object" || value === null) {
          return { issues: [{ message: "Expected object", path: [] }] };
        }
        // @ts-ignore
        if (typeof value.email !== "string" || !value.email.includes("@")) {
          return { issues: [{ message: "Invalid email", path: ["email"] }] };
        }
        // @ts-ignore
        if (typeof value.age !== "number" || value.age < 0) {
          return { issues: [{ message: "Invalid age", path: ["age"] }] };
        }
        return { value };
      },
    },
  };

  const compiled = compileValidator(standardSchema);

  // 1. Valid Payload Validation
  const validPayload = { email: "user@example.com", age: 30 };
  const validResult = await runMicroBenchmark({
    name: "Validation: Standard Schema v1 (Valid Payload)",
    fn: async () => {
      await compiled(validPayload);
    },
    durationMs,
    warmupIterations,
  });
  results.push(validResult);

  // 2. Invalid Payload Validation (Generating Issues)
  const invalidPayload = { email: "not-an-email", age: -5 };
  const invalidResult = await runMicroBenchmark({
    name: "Validation: Standard Schema v1 (Invalid Payload / Issues)",
    fn: async () => {
      await compiled(invalidPayload);
    },
    durationMs,
    warmupIterations,
  });
  results.push(invalidResult);

  // 3. Validation Middleware Execution
  const validationMiddleware = createValidationMiddleware({
    body: standardSchema,
    getBody: (ctx) => ctx.body,
  });

  const validContext = {
    body: validPayload,
    params: {},
    queryString: "",
  };
  const terminal = () => ({ statusCode: 200, body: "ok" });

  const middlewareResult = await runMicroBenchmark({
    name: "Validation: Middleware Dispatch (Body Validation)",
    fn: async () => {
      await validationMiddleware(validContext, terminal);
    },
    durationMs,
    warmupIterations,
  });
  results.push(middlewareResult);

  return results;
}
