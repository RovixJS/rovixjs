import { execFile } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { promisify } from "node:util";

import { describe, expect, it } from "vitest";

const execFileAsync = promisify(execFile);
const workspaceRoot = resolve(import.meta.dirname, "..");

interface VerificationSummary {
  readonly cliChecksPassed: number;
  readonly cliChecksTotal: number;
  readonly compilationsPassed: number;
  readonly compilationsTotal: number;
  readonly docFilesCount: number;
  readonly executionsPassed: number;
  readonly executionsTotal: number;
  readonly failedCli: readonly unknown[];
  readonly failedCompilations: readonly unknown[];
  readonly failedExecutions: readonly unknown[];
  readonly failedJson: readonly unknown[];
  readonly failedSyntax: readonly unknown[];
  readonly jsonTotal: number;
  readonly linkErrors: readonly unknown[];
  readonly linksChecked: number;
  readonly passed: boolean;
  readonly syntaxTotal: number;
  readonly totalBlocks: number;
  readonly unclassified: readonly unknown[];
  readonly unclassifiedCount: number;
}

describe("Phase 11 Documentation Reliability & Executable Examples", () => {
  it(
    "discovers, strictly compiles, and executes all published framework documentation examples",
    { timeout: 180_000 },
    async () => {
      const scriptPath = join(workspaceRoot, "scripts", "verify-docs-examples.mjs");
      const { stdout } = await execFileAsync(process.execPath, [scriptPath, "--json"], {
        cwd: workspaceRoot,
        maxBuffer: 10 * 1024 * 1024,
      });

      const summary = JSON.parse(stdout) as VerificationSummary;
      expect(summary.unclassifiedCount).toBe(0);
      expect(summary.linkErrors).toEqual([]);
      expect(summary.failedCompilations).toEqual([]);
      expect(summary.failedExecutions).toEqual([]);
      expect(summary.failedJson).toEqual([]);
      expect(summary.failedSyntax).toEqual([]);
      expect(summary.failedCli).toEqual([]);
      expect(summary.passed).toBe(true);
      expect(summary.docFilesCount).toBeGreaterThanOrEqual(30);
      expect(summary.compilationsTotal).toBeGreaterThanOrEqual(100);
      expect(summary.executionsTotal).toBeGreaterThanOrEqual(90);
      expect(summary.cliChecksTotal).toBeGreaterThanOrEqual(20);
    },
  );

  it("keeps docs/versions.json and package READMEs synchronized with all 15 workspace packages", () => {
    const versionsRaw = readFileSync(join(workspaceRoot, "docs", "versions.json"), "utf8");
    const versions = JSON.parse(versionsRaw) as {
      readonly currentVersion: string;
      readonly packages: readonly string[];
    };

    expect(versions.currentVersion).toBe("0.0.0-dev");

    const pkgDirs = readdirSync(join(workspaceRoot, "packages")).sort();
    expect(pkgDirs.length).toBe(15);

    for (const pkgDir of pkgDirs) {
      const pkgJsonPath = join(workspaceRoot, "packages", pkgDir, "package.json");
      const pkgJson = JSON.parse(readFileSync(pkgJsonPath, "utf8")) as {
        readonly name: string;
      };
      expect(versions.packages).toContain(pkgJson.name);

      const readmePath = join(workspaceRoot, "packages", pkgDir, "README.md");
      expect(existsSync(readmePath)).toBe(true);

      const readme = readFileSync(readmePath, "utf8");
      expect(readme.trim().length).toBeGreaterThan(100);
    }
  });
});
