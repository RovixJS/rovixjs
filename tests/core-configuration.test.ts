import { inspect } from "node:util";

import { describe, expect, it } from "vitest";

import {
  ConfigurationSnapshot,
  ConfigurationValidationError,
  ConfigurationValueError,
  createConfigurationSnapshot,
} from "../packages/core/src/index.js";

interface TestConfiguration {
  readonly database: {
    readonly host: string;
    readonly password: string;
    readonly ports: readonly number[];
  };
  readonly mode: string;
}

function validateTestConfiguration(value: unknown): TestConfiguration {
  if (typeof value !== "object" || value === null) {
    throw new TypeError("Expected a configuration object.");
  }

  return value as TestConfiguration;
}

describe("configuration foundation", () => {
  it("merges defaults before explicit input and validates once", async () => {
    let validationCalls = 0;
    const snapshot = await createConfigurationSnapshot({
      defaults: {
        database: { host: "localhost", password: "default", ports: [5432] },
        mode: "development",
      },
      input: {
        database: { password: "provided" },
        mode: "production",
      },
      validate: (value) => {
        validationCalls += 1;
        return validateTestConfiguration(value);
      },
    });

    expect(validationCalls).toBe(1);
    expect(snapshot.get()).toEqual({
      database: { host: "localhost", password: "provided", ports: [5432] },
      mode: "production",
    });
  });

  it("deeply clones and freezes validated configuration", async () => {
    const source = {
      database: { host: "localhost", password: "secret", ports: [5432] },
      mode: "development",
    };
    const snapshot = await createConfigurationSnapshot({
      input: source,
      validate: validateTestConfiguration,
    });
    source.database.host = "changed";
    source.database.ports.push(6432);

    expect(snapshot.get().database.host).toBe("localhost");
    expect(snapshot.get().database.ports).toEqual([5432]);
    expect(Object.isFrozen(snapshot.get())).toBe(true);
    expect(Object.isFrozen(snapshot.get().database)).toBe(true);
    expect(Object.isFrozen(snapshot.get().database.ports)).toBe(true);
    expect(() => {
      (snapshot.get() as { database: { host: string } }).database.host = "mutation";
    }).toThrow(TypeError);
  });

  it("redacts nested secrets in JSON and diagnostic snapshots", async () => {
    const secret = "do-not-print-this";
    const snapshot = await createConfigurationSnapshot({
      input: {
        database: { host: "localhost", password: secret, ports: [5432] },
        mode: "production",
      },
      secretPaths: [["database", "password"]],
      validate: validateTestConfiguration,
    });

    expect(snapshot.get().database.password).toBe(secret);
    expect(snapshot.redacted()).toEqual({
      database: { host: "localhost", password: "[REDACTED]", ports: [5432] },
      mode: "production",
    });
    expect(JSON.stringify(snapshot)).not.toContain(secret);
    expect(JSON.stringify(snapshot)).toContain("[REDACTED]");
  });

  it("wraps validation failures with a useful safe code while preserving the cause", async () => {
    const secret = "a-secret-input";
    const original = new Error(`Invalid password: ${secret}`);

    const failure = await createConfigurationSnapshot({
      input: { password: secret },
      validate: () => {
        throw original;
      },
    }).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(ConfigurationValidationError);
    expect((failure as ConfigurationValidationError).cause).toBe(original);
    expect((failure as ConfigurationValidationError).code).toBe("ROVIX_CORE_CONFIGURATION_INVALID");
    expect(JSON.stringify((failure as ConfigurationValidationError).toDiagnostic())).not.toContain(
      secret,
    );
    expect(JSON.stringify(failure)).not.toContain(secret);
    expect(inspect(failure)).not.toContain(secret);
  });

  it("rejects unsafe, cyclic, accessor, and non-data snapshots", async () => {
    const cyclic: Record<string, unknown> = {};
    cyclic["self"] = cyclic;
    const accessor = Object.defineProperty({}, "value", {
      enumerable: true,
      get: () => "unsafe",
    });

    await expect(
      createConfigurationSnapshot({ input: cyclic, validate: (value) => value }),
    ).rejects.toBeInstanceOf(ConfigurationValueError);
    await expect(
      createConfigurationSnapshot({ input: accessor, validate: (value) => value }),
    ).rejects.toBeInstanceOf(ConfigurationValueError);
    expect(() => new ConfigurationSnapshot({ value: new Date() })).toThrow(ConfigurationValueError);
  });

  it("ignores absent secret paths and rejects invalid secret metadata", () => {
    const snapshot = new ConfigurationSnapshot({ visible: true }, [["missing"]]);
    expect(snapshot.redacted()).toEqual({ visible: true });
    expect(() => new ConfigurationSnapshot({ visible: true }, [[]])).toThrow(
      ConfigurationValueError,
    );
  });
});
