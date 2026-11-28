import { spawnSync } from "node:child_process";
import { access, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const currentDir = dirname(fileURLToPath(import.meta.url));
const monorepoRoot = join(currentDir, "..");
const binPath = join(monorepoRoot, "packages", "cli", "bin", "rovix.js");

describe("@rovixjs/cli executable smoke test", () => {
  it("executes rovix binary and outputs help and version", () => {
    // 1. --help
    const helpResult = spawnSync(process.execPath, [binPath, "--help"], {
      encoding: "utf8",
    });
    expect(helpResult.status).toBe(0);
    expect(helpResult.stdout).toContain("RovixJS CLI");
    expect(helpResult.stdout).toContain("Available Commands");

    // 2. --version
    const versionResult = spawnSync(process.execPath, [binPath, "--version"], {
      encoding: "utf8",
    });
    expect(versionResult.status).toBe(0);
    expect(versionResult.stdout).toContain("rovix v0.0.0");

    // 3. generate --help
    const genHelpResult = spawnSync(process.execPath, [binPath, "generate", "--help"], {
      encoding: "utf8",
    });
    expect(genHelpResult.status).toBe(0);
    expect(genHelpResult.stdout).toContain("rovix generate <type> <name>");

    // 4. doctor --help
    const docHelpResult = spawnSync(process.execPath, [binPath, "doctor", "--help"], {
      encoding: "utf8",
    });
    expect(docHelpResult.status).toBe(0);
    expect(docHelpResult.stdout).toContain("rovix doctor [options]");
  });

  it("generates a service via child process invocation", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "rovix-smoke-gen-"));
    try {
      await writeFile(
        join(tempDir, "package.json"),
        JSON.stringify({
          name: "smoke-app",
          dependencies: {
            "@rovixjs-internal/core": "^0.0.0",
          },
        }),
        "utf8",
      );

      const genResult = spawnSync(
        process.execPath,
        [binPath, "generate", "service", "cart", "--style", "class"],
        {
          cwd: tempDir,
          encoding: "utf8",
        },
      );

      expect(genResult.status).toBe(0);
      expect(genResult.stdout).toContain("Successfully generated service");

      const generatedFile = join(tempDir, "src", "features", "cart", "cart.service.ts");
      await access(generatedFile);

      const content = await readFile(generatedFile, "utf8");
      expect(content).toContain("class CartService");
    } finally {
      await rm(tempDir, { force: true, recursive: true });
    }
  });
});
