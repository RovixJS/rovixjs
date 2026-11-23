import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { handleDoctorCommand } from "../packages/cli/src/commands/doctor.js";
import { runDoctor } from "../packages/cli/src/doctor/index.js";

describe("@rovixjs/cli doctor diagnostic tool", () => {
  it("diagnoses a fully compliant, healthy RovixJS project", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "rovix-doc-healthy-"));
    try {
      // 1. package.json
      await writeFile(
        join(tempDir, "package.json"),
        JSON.stringify({
          name: "healthy-app",
          type: "module",
          dependencies: {
            "@rovixjs-internal/core": "^0.0.0",
            "@rovixjs-internal/node": "^0.0.0",
            "@rovixjs-internal/router": "^0.0.0",
            "@rovixjs-internal/database": "^0.0.0",
            "@rovixjs-internal/db-prisma": "^0.0.0",
            "@prisma/client": "^5.22.0",
          },
          devDependencies: {
            typescript: "^5.6.0",
            "@types/node": "^24.0.0",
          },
        }),
        "utf8",
      );

      // 2. tsconfig.json
      await writeFile(
        join(tempDir, "tsconfig.json"),
        JSON.stringify({
          compilerOptions: {
            module: "NodeNext",
            moduleResolution: "NodeNext",
            strict: true,
          },
        }),
        "utf8",
      );

      // 3. .env.example
      await writeFile(
        join(tempDir, ".env.example"),
        "PORT=3000\nHOST=127.0.0.1\nDATABASE_URL=postgresql://user:pass@localhost:5432/app\n",
        "utf8",
      );

      // 4. Source layout
      await mkdir(join(tempDir, "src", "features"), { recursive: true });
      await writeFile(join(tempDir, "src", "server.ts"), "export const ok = true;\n", "utf8");

      const report = await runDoctor(tempDir);

      expect(report.isHealthy).toBe(true);
      expect(report.errorCount).toBe(0);
      expect(report.passCount).toBeGreaterThanOrEqual(8);
      expect(report.projectRoot).toBe(tempDir);
    } finally {
      await rm(tempDir, { force: true, recursive: true });
    }
  });

  it("identifies missing required dependencies and reports error status", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "rovix-doc-missing-"));
    try {
      await writeFile(
        join(tempDir, "package.json"),
        JSON.stringify({
          name: "broken-app",
          type: "module",
          dependencies: {
            "@rovixjs-internal/core": "^0.0.0",
            // Missing @rovixjs-internal/node and router
          },
        }),
        "utf8",
      );

      const report = await runDoctor(tempDir);

      expect(report.isHealthy).toBe(false);
      expect(report.errorCount).toBeGreaterThan(0);

      const missingNode = report.diagnostics.find(
        (d) => d.title === "Dependency: @rovixjs-internal/node",
      );
      expect(missingNode?.status).toBe("error");
      expect(missingNode?.remediation).toBeDefined();
    } finally {
      await rm(tempDir, { force: true, recursive: true });
    }
  });

  it("diagnoses observability and pino logger integration status", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "rovix-doc-obs-"));
    try {
      await writeFile(
        join(tempDir, "package.json"),
        JSON.stringify({
          name: "obs-app",
          type: "module",
          dependencies: {
            "@rovixjs-internal/core": "^0.0.0",
            "@rovixjs-internal/node": "^0.0.0",
            "@rovixjs-internal/router": "^0.0.0",
            "@rovixjs-internal/observability": "^0.0.0",
            "@rovixjs-internal/logger-pino": "^0.0.0",
            "@rovixjs-internal/security": "^0.0.0",
            "@rovixjs-internal/validation": "^0.0.0",
            pino: "^9.6.0",
          },
        }),
        "utf8",
      );

      const report = await runDoctor(tempDir);
      const obsDiag = report.diagnostics.find((d) => d.title === "Observability Foundation");
      expect(obsDiag).toBeDefined();
      expect(obsDiag?.status).toBe("pass");

      const pinoDiag = report.diagnostics.find((d) => d.title === "Pino Logger Integration");
      expect(pinoDiag).toBeDefined();
      expect(pinoDiag?.status).toBe("pass");

      const secValDiag = report.diagnostics.find((d) => d.title === "Security and Validation");
      expect(secValDiag).toBeDefined();
      expect(secValDiag?.status).toBe("pass");
    } finally {
      await rm(tempDir, { force: true, recursive: true });
    }
  });

  it("detects mixed package scopes as an error", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "rovix-doc-scopes-"));
    try {
      await writeFile(
        join(tempDir, "package.json"),
        JSON.stringify({
          name: "mixed-scope-app",
          type: "module",
          dependencies: {
            "@rovixjs/core": "^0.1.0",
            "@rovixjs-internal/node": "^0.0.0",
            "@rovixjs-internal/router": "^0.0.0",
          },
        }),
        "utf8",
      );

      const report = await runDoctor(tempDir);

      expect(report.isHealthy).toBe(false);
      const scopeDiag = report.diagnostics.find((d) => d.title === "Package Scope Consistency");
      expect(scopeDiag?.status).toBe("error");
      expect(scopeDiag?.message).toContain("Mixed package scopes detected");
    } finally {
      await rm(tempDir, { force: true, recursive: true });
    }
  });

  it("never exposes credentials or secret values in diagnostic messages", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "rovix-doc-redact-"));
    try {
      const secret = "SUPER_SECRET_PASSWORD_12345";
      await writeFile(
        join(tempDir, "package.json"),
        JSON.stringify({
          name: "secret-app",
          dependencies: {
            "@rovixjs-internal/core": "^0.0.0",
            "@rovixjs-internal/node": "^0.0.0",
            "@rovixjs-internal/router": "^0.0.0",
          },
        }),
        "utf8",
      );

      await writeFile(
        join(tempDir, ".env"),
        `DATABASE_URL="postgresql://admin:${secret}@remote.cluster.internal:5432/production"\n`,
        "utf8",
      );

      const report = await runDoctor(tempDir);
      const reportJson = JSON.stringify(report);

      expect(reportJson).not.toContain(secret);
      expect(reportJson).not.toContain("remote.cluster.internal");
    } finally {
      await rm(tempDir, { force: true, recursive: true });
    }
  });

  it("handles CLI doctor execution with --json and returns correct exit codes", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "rovix-doc-cmd-"));
    try {
      await writeFile(
        join(tempDir, "package.json"),
        JSON.stringify({
          name: "json-test-app",
          dependencies: {
            "@rovixjs-internal/core": "^0.0.0",
            "@rovixjs-internal/node": "^0.0.0",
            "@rovixjs-internal/router": "^0.0.0",
          },
        }),
        "utf8",
      );

      const exitCode = await handleDoctorCommand(["--cwd", tempDir, "--json"]);
      expect(exitCode).toBe(0);
    } finally {
      await rm(tempDir, { force: true, recursive: true });
    }
  });
});
