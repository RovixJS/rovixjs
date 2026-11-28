import {
  compileValidator,
  createValidationMiddleware,
  isStandardSchema,
  ValidationError,
  validateRequest,
  type StandardSchemaV1,
  type ValidationSchema,
} from "@rovixjs-internal/validation";
import { describe, expect, it } from "vitest";

describe("Validation contracts & Standard Schema v1", () => {
  it("detects Standard Schema v1 compliant objects", () => {
    const validStandardSchema: StandardSchemaV1<string, string> = {
      "~standard": {
        validate: (value) => ({ value: String(value) }),
        vendor: "test-vendor",
        version: 1,
      },
    };
    expect(isStandardSchema(validStandardSchema)).toBe(true);

    expect(isStandardSchema(null)).toBe(false);
    expect(isStandardSchema({})).toBe(false);
    expect(isStandardSchema({ "~standard": {} })).toBe(false);
  });

  it("compiles and runs Standard Schema v1 schema", async () => {
    const standardSchema: StandardSchemaV1<{ name: string }, { name: string }> = {
      "~standard": {
        validate: (input) => {
          if (typeof input === "object" && input !== null && "name" in input) {
            const name = input.name;
            if (typeof name === "string" && name.length >= 3) {
              return { value: { name } };
            }
          }
          return {
            issues: [{ message: "Name must be at least 3 characters", path: ["name"] }],
          };
        },
        vendor: "zod-simulation",
        version: 1,
      },
    };

    const validator = compileValidator(standardSchema);

    const validResult = await validator({ name: "Alice" });
    expect(validResult.success).toBe(true);
    if (validResult.success) {
      expect(validResult.data).toEqual({ name: "Alice" });
    }

    const invalidResult = await validator({ name: "Al" });
    expect(invalidResult.success).toBe(false);
    if (!invalidResult.success) {
      expect(invalidResult.issues).toEqual([
        { message: "Name must be at least 3 characters", path: ["name"] },
      ]);
    }
  });

  it("compiles and runs custom ValidationSchema interface", async () => {
    const schema: ValidationSchema<number, number> = {
      validate: (value) => {
        const num = Number(value);
        if (!Number.isFinite(num) || num <= 0) {
          return {
            issues: [{ message: "Must be a positive number", path: ["value"] }],
            success: false,
          };
        }
        return { data: num, success: true };
      },
    };

    const validator = compileValidator(schema);

    const valid = await validator(42);
    expect(valid.success).toBe(true);
    if (valid.success) {
      expect(valid.data).toBe(42);
    }

    const invalid = await validator(-5);
    expect(invalid.success).toBe(false);
    if (!invalid.success) {
      expect(invalid.issues[0]?.message).toBe("Must be a positive number");
    }
  });

  it("compiles and runs validator function", async () => {
    const fn = (value: unknown) => {
      if (typeof value !== "string" || !value.includes("@")) {
        throw new Error("Invalid email format");
      }
      return value.toLowerCase();
    };

    const validator = compileValidator(fn);

    const valid = await validator("User@Example.com");
    expect(valid).toEqual({ data: "user@example.com", success: true });

    const invalid = await validator("not-an-email");
    expect(invalid.success).toBe(false);
    if (!invalid.success) {
      expect(invalid.issues[0]?.message).toBe("Invalid email format");
    }
  });

  it("throws TypeError on unrecognized validator type", () => {
    expect(() => compileValidator(null as unknown as () => void)).toThrow(TypeError);
    expect(() => compileValidator("not-a-schema" as unknown as () => void)).toThrow(TypeError);
  });
});

describe("ValidationError", () => {
  it("formats default error message from issues list", () => {
    const error = new ValidationError([
      { message: "Field is required", path: ["body", "email"] },
      { message: "Must be integer", path: ["query", "page"] },
    ]);

    expect(error.statusCode).toBe(400);
    expect(error.code).toBe("ROVIX_VALIDATION_ERROR");
    expect(error.expose).toBe(true);
    expect(error.message).toBe("Validation failed at 'body.email': Field is required");
    expect(error.issues).toHaveLength(2);
  });
});

describe("createValidationMiddleware", () => {
  it("validates body, query, params, and headers successfully and attaches validated data", async () => {
    const middleware = createValidationMiddleware({
      body: (data) => {
        if (typeof data !== "object" || data === null || !("title" in data)) {
          throw new Error("Missing title");
        }
        return { title: String(data.title) };
      },
      params: (params) => {
        const id = Number((params as { id?: unknown }).id);
        if (!Number.isInteger(id)) {
          throw new Error("Invalid param id");
        }
        return { id };
      },
      query: (query) => {
        const limit = Number((query as { limit?: unknown }).limit ?? 10);
        return { limit };
      },
    });

    const context = {
      body: { title: "Test Article" },
      params: { id: "123" },
      queryString: "limit=25",
    };

    let calledNext = false;
    const next = () => {
      calledNext = true;
      return Promise.resolve({ statusCode: 200 });
    };

    await middleware(context, next);
    expect(calledNext).toBe(true);

    const validatedContext = context as typeof context & {
      validated: {
        body: { title: string };
        params: { id: number };
        query: { limit: number };
      };
    };

    expect(validatedContext.validated.body).toEqual({ title: "Test Article" });
    expect(validatedContext.validated.params).toEqual({ id: 123 });
    expect(validatedContext.validated.query).toEqual({ limit: 25 });
  });

  it("aggregates validation errors across multiple targets with prefixes", async () => {
    const middleware = createValidationMiddleware({
      body: () => {
        throw new Error("Invalid payload");
      },
      params: () => {
        throw new Error("ID not found");
      },
    });

    const context = {
      body: {},
      params: {},
    };

    await expect(middleware(context, () => Promise.resolve({ statusCode: 200 }))).rejects.toThrow(
      ValidationError,
    );

    try {
      await middleware(context, () => Promise.resolve({ statusCode: 200 }));
    } catch (error) {
      expect(error).toBeInstanceOf(ValidationError);
      const valError = error as ValidationError;
      expect(valError.issues).toHaveLength(2);
      expect(valError.issues[0]?.path).toEqual(["body"]);
      expect(valError.issues[0]?.message).toBe("Invalid payload");
      expect(valError.issues[1]?.path).toEqual(["params"]);
      expect(valError.issues[1]?.message).toBe("ID not found");
    }
  });
});

describe("validateRequest helper", () => {
  it("validates data and returns typed output", async () => {
    const schema = (val: unknown) => {
      if (typeof val !== "number") throw new Error("Expected number");
      return val * 2;
    };

    const result = await validateRequest(21, schema);
    expect(result).toBe(42);
  });

  it("throws ValidationError on invalid data", async () => {
    const schema = (val: unknown) => {
      if (typeof val !== "number") throw new Error("Expected number");
      return val;
    };

    await expect(validateRequest("text", schema)).rejects.toThrow(ValidationError);
  });
});
