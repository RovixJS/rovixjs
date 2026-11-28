import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { runCli } from "../packages/cli/src/cli.js";
import {
  assertSafePathWithinRoot,
  toPosixPath,
  validateIdentifierName,
} from "../packages/cli/src/utils/path-safety.js";
import {
  findProjectRoot,
  resolveProjectContext,
} from "../packages/cli/src/utils/project-context.js";

describe("@rovixjs/cli unit foundation", () => {
  describe("path-safety and identifier validation", () => {
    it("accepts valid identifier names", () => {
      expect(validateIdentifierName("users").valid).toBe(true);
      expect(validateIdentifierName("user-profile").valid).toBe(true);
      expect(validateIdentifierName("auth_token").valid).toBe(true);
      expect(validateIdentifierName("item123").valid).toBe(true);
    });

    it("rejects empty names", () => {
      const res = validateIdentifierName("");
      expect(res.valid).toBe(false);
      expect(res.error).toContain("must be a non-empty string");
    });

    it("rejects names with path traversal and separators", () => {
      expect(validateIdentifierName("../evil").valid).toBe(false);
      expect(validateIdentifierName("foo/bar").valid).toBe(false);
      expect(validateIdentifierName("foo\\bar").valid).toBe(false);
    });

    it("rejects names with null bytes", () => {
      expect(validateIdentifierName("safe\0evil").valid).toBe(false);
    });

    it("rejects Windows reserved device names", () => {
      const reserved = ["CON", "prn", "AUX", "NUL", "com1", "lpt9", "con.txt"];
      for (const name of reserved) {
        const res = validateIdentifierName(name);
        expect(res.valid).toBe(false);
        expect(res.error).toContain("Windows reserved device name");
      }
    });

    it("asserts paths within root boundary safely", () => {
      const root = join(tmpdir(), "my-root");
      const validTarget = join(root, "src", "users.service.ts");
      expect(assertSafePathWithinRoot(validTarget, root)).toBe(validTarget);

      const invalidTarget = join(root, "..", "outside.ts");
      expect(() => assertSafePathWithinRoot(invalidTarget, root)).toThrow("Access denied");
    });

    it("normalizes paths to POSIX slashes", () => {
      expect(toPosixPath("src\\features\\users.ts")).toBe("src/features/users.ts");
      expect(toPosixPath("src/features/users.ts")).toBe("src/features/users.ts");
    });
  });

  describe("project context resolution", () => {
    it("finds project root and resolves scope accurately", async () => {
      const tempDir = await mkdtemp(join(tmpdir(), "rovix-ctx-test-"));
      try {
        await writeFile(
          join(tempDir, "package.json"),
          JSON.stringify({
            name: "test-app",
            dependencies: {
              "@rovixjs-internal/core": "^0.0.0",
              "@rovixjs-internal/node": "^0.0.0",
            },
          }),
          "utf8",
        );

        const subDir = join(tempDir, "src", "features");
        const found = await findProjectRoot(subDir);
        expect(found).toBe(tempDir);

        const ctx = await resolveProjectContext(subDir);
        expect(ctx).toBeDefined();
        expect(ctx?.packageScope).toBe("@rovixjs-internal");
        expect(ctx?.projectRoot).toBe(tempDir);
      } finally {
        await rm(tempDir, { force: true, recursive: true });
      }
    });

    it("detects public package scope when @rovixjs/core is present", async () => {
      const tempDir = await mkdtemp(join(tmpdir(), "rovix-ctx-public-"));
      try {
        await writeFile(
          join(tempDir, "package.json"),
          JSON.stringify({
            name: "public-app",
            dependencies: {
              "@rovixjs/core": "^0.1.0",
            },
          }),
          "utf8",
        );

        const ctx = await resolveProjectContext(tempDir);
        expect(ctx?.packageScope).toBe("@rovixjs");
      } finally {
        await rm(tempDir, { force: true, recursive: true });
      }
    });
  });

  describe("CLI dispatcher commands", () => {
    it("returns exit code 0 for help and version flags", async () => {
      expect(await runCli(["--help"])).toBe(0);
      expect(await runCli(["-h"])).toBe(0);
      expect(await runCli(["help"])).toBe(0);
      expect(await runCli([])).toBe(0);

      expect(await runCli(["--version"])).toBe(0);
      expect(await runCli(["-v"])).toBe(0);
      expect(await runCli(["version"])).toBe(0);
    });

    it("returns exit code 1 for unknown commands", async () => {
      expect(await runCli(["unknown-command"])).toBe(1);
    });

    it("returns exit code 1 when generate is missing arguments", async () => {
      expect(await runCli(["generate"])).toBe(1);
      expect(await runCli(["generate", "controller"])).toBe(1);
    });

    it("handles generate route command via runCli", async () => {
      const tempDir = await mkdtemp(join(tmpdir(), "rovix-cli-route-"));
      try {
        await writeFile(
          join(tempDir, "package.json"),
          JSON.stringify({
            name: "route-test",
            dependencies: { "@rovixjs-internal/core": "^0.0.0" },
          }),
          "utf8",
        );
        expect(
          await runCli(["generate", "route", "billing", "--cwd", tempDir, "--style", "functional"]),
        ).toBe(0);
        expect(await runCli(["g", "rt", "invoices", "--cwd", tempDir, "--style", "class"])).toBe(0);
      } finally {
        await rm(tempDir, { force: true, recursive: true });
      }
    });
  });
});
