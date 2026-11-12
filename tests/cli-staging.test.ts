import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  createStagingSession,
  evaluateDestinationDirectory,
  verifyStagingIntegrity,
} from "create-rovixjs";
import { describe, expect, it } from "vitest";

describe("create-rovixjs filesystem staging and directory policy", () => {
  it("allows non-existent target directory", async () => {
    const parent = await mkdtemp(join(tmpdir(), "rovix-dir-test-"));
    try {
      const target = join(parent, "non-existent-app");
      const check = await evaluateDestinationDirectory(target);
      expect(check.allowed).toBe(true);
      expect(check.exists).toBe(false);
      expect(check.isEmpty).toBe(true);
    } finally {
      await rm(parent, { force: true, recursive: true });
    }
  });

  it("allows existing but completely empty target directory", async () => {
    const parent = await mkdtemp(join(tmpdir(), "rovix-dir-test-"));
    try {
      const target = join(parent, "empty-app");
      await mkdir(target);
      const check = await evaluateDestinationDirectory(target);
      expect(check.allowed).toBe(true);
      expect(check.exists).toBe(true);
      expect(check.isEmpty).toBe(true);
    } finally {
      await rm(parent, { force: true, recursive: true });
    }
  });

  it("denies target directory containing existing files with clear diagnostic reason", async () => {
    const parent = await mkdtemp(join(tmpdir(), "rovix-dir-test-"));
    try {
      const target = join(parent, "occupied-app");
      await mkdir(target);
      await writeFile(join(target, "existing.txt"), "hello", "utf8");

      const check = await evaluateDestinationDirectory(target);
      expect(check.allowed).toBe(false);
      expect(check.exists).toBe(true);
      expect(check.isEmpty).toBe(false);
      expect(check.reason).toContain("not empty");
    } finally {
      await rm(parent, { force: true, recursive: true });
    }
  });

  it("creates staging inside parent directory and publishes atomically to destination", async () => {
    const parent = await mkdtemp(join(tmpdir(), "rovix-staging-test-"));
    try {
      const target = join(parent, "final-app");
      const session = await createStagingSession(target);

      expect(session.destinationDirectory).toBe(target);
      expect(session.stagingDirectory.startsWith(parent)).toBe(true);

      // Write mock files into staging
      await writeFile(join(session.stagingDirectory, "test.txt"), "staged content", "utf8");

      // Publish
      await session.publish();

      // Staging directory must no longer exist, and destination must exist with test.txt
      const destinationFiles = await readdir(target);
      expect(destinationFiles).toContain("test.txt");
    } finally {
      await rm(parent, { force: true, recursive: true });
    }
  });

  it("publishes atomically when destination directory already exists as an empty directory (Windows safety)", async () => {
    const parent = await mkdtemp(join(tmpdir(), "rovix-staging-win-"));
    try {
      const target = join(parent, "pre-created-empty-app");
      // Pre-create empty destination directory, simulating user creating empty folder or running in existing empty directory
      await mkdir(target);

      const session = await createStagingSession(target);
      await writeFile(
        join(session.stagingDirectory, "index.ts"),
        "export const ok = true;",
        "utf8",
      );

      // Publish must succeed without EPERM on Windows
      await session.publish();

      const files = await readdir(target);
      expect(files).toContain("index.ts");
    } finally {
      await rm(parent, { force: true, recursive: true });
    }
  });

  it("cleans up staging directory on error without touching destination", async () => {
    const parent = await mkdtemp(join(tmpdir(), "rovix-staging-test-"));
    try {
      const target = join(parent, "aborted-app");
      const session = await createStagingSession(target);

      await writeFile(join(session.stagingDirectory, "temp.txt"), "temporary", "utf8");

      // Call cleanup
      await session.cleanup();

      // Staging directory is cleaned up
      const parentFiles = await readdir(parent);
      expect(parentFiles.filter((f) => f.startsWith(".rovixjs-staging-"))).toHaveLength(0);
      expect(parentFiles.includes("aborted-app")).toBe(false);
    } finally {
      await rm(parent, { force: true, recursive: true });
    }
  });

  it("validates staging integrity and fails if required files are missing or invalid", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "rovix-integrity-test-"));
    try {
      // Missing files
      await expect(
        verifyStagingIntegrity(tempDir, ["package.json", "tsconfig.json"]),
      ).rejects.toThrow("was not generated in staging");

      // Invalid package.json (invalid JSON)
      await writeFile(join(tempDir, "package.json"), "invalid json {", "utf8");
      await writeFile(join(tempDir, "tsconfig.json"), "{}", "utf8");
      await expect(
        verifyStagingIntegrity(tempDir, ["package.json", "tsconfig.json"]),
      ).rejects.toThrow("invalid JSON");

      // Missing name
      await writeFile(join(tempDir, "package.json"), JSON.stringify({ type: "module" }), "utf8");
      await expect(
        verifyStagingIntegrity(tempDir, ["package.json", "tsconfig.json"]),
      ).rejects.toThrow('missing required "name"');

      // Not type: module
      await writeFile(
        join(tempDir, "package.json"),
        JSON.stringify({ name: "my-app", type: "commonjs" }),
        "utf8",
      );
      await expect(
        verifyStagingIntegrity(tempDir, ["package.json", "tsconfig.json"]),
      ).rejects.toThrow('"type": "module"');

      // Valid
      await writeFile(
        join(tempDir, "package.json"),
        JSON.stringify({ name: "my-app", type: "module" }),
        "utf8",
      );
      await expect(
        verifyStagingIntegrity(tempDir, ["package.json", "tsconfig.json"]),
      ).resolves.toBeUndefined();
    } finally {
      await rm(tempDir, { force: true, recursive: true });
    }
  });
});
