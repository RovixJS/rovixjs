import { access, readFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const workspaceRoot = process.cwd();
const packageDirectories = [
  "core",
  "http",
  "node",
  "router",
  "security",
  "validation",
  "database",
  "db-prisma",
  "db-drizzle",
  "db-mongoose",
  "auth",
  "auth-jwt",
  "auth-session",
  "auth-testing",
  "cache",
  "storage-redis",
  "storage-postgres",
  "telemetry-opentelemetry",
  "jobs",
  "stream",
  "websocket",
  "testing",
  "rovixjs",
  "cli",
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function readJsonRecord(path: string): Promise<Record<string, unknown>> {
  const text = await readFile(path, "utf8");
  const parsed: unknown = JSON.parse(text);

  if (!isRecord(parsed)) {
    throw new TypeError(`${path} must contain a JSON object.`);
  }

  return parsed;
}

describe("Phase 02 workspace metadata", () => {
  it("keeps the root workspace private and non-releasable", async () => {
    const manifest = await readJsonRecord(join(workspaceRoot, "package.json"));

    expect(manifest["name"]).toBe("rovixjs-workspace");
    expect(manifest["version"]).toBe("0.0.0");
    expect(manifest["private"]).toBe(true);
    expect(manifest["type"]).toBe("module");
    expect(manifest["license"]).toBeUndefined();
    expect(manifest["repository"]).toBeUndefined();
  });

  it.each(packageDirectories)("defines an explicit public ESM boundary for %s", async (name) => {
    const packageRoot = join(workspaceRoot, "packages", name);
    const manifest = await readJsonRecord(join(packageRoot, "package.json"));

    expect(manifest).toMatchObject({
      engines: {
        node: ">=20.18.0",
      },
      exports: {
        ".": {
          default: "./dist/index.js",
          import: "./dist/index.js",
          types: "./dist/index.d.ts",
        },
      },
      license: "MIT",
      name: name === "rovixjs" ? "rovixjs" : `@rovixjs/${name}`,
      publishConfig: {
        access: "public",
      },
      sideEffects: false,
      type: "module",
      version: name === "rovixjs" ? "0.1.4" : "0.1.2",
    });
    expect(manifest["private"]).toBeUndefined();
    expect(manifest["repository"]).toBeDefined();

    await Promise.all([
      access(join(packageRoot, "LICENSE")),
      access(join(packageRoot, "README.md")),
      access(join(packageRoot, "src", "index.ts")),
      access(join(packageRoot, "tsconfig.json")),
    ]);
  });
});
