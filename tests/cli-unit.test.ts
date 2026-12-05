import { rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";

import {
  compileProjectPlan,
  consumeKeyTokens,
  detectPackageManager,
  parseCliArguments,
  printHelp,
  resolveProjectPath,
  selectOption,
  validateProjectName,
} from "rovixjs";
import { describe, expect, it, vi } from "vitest";

describe("rovixjs unit tests", () => {
  describe("validateProjectName", () => {
    it("accepts valid npm package and directory names", () => {
      expect(validateProjectName("my-app")).toEqual({ valid: true });
      expect(validateProjectName("my_service")).toEqual({ valid: true });
      expect(validateProjectName("api123")).toEqual({ valid: true });
      expect(validateProjectName("rovix-demo")).toEqual({ valid: true });
    });

    it("rejects empty, blank, or excessively long names", () => {
      expect(validateProjectName("")).toEqual({
        error: "Project name must be a non-empty string.",
        valid: false,
      });
      expect(validateProjectName("   ")).toEqual({
        error: "Project name must be a non-empty string.",
        valid: false,
      });

      const longName = "a".repeat(215);
      expect(validateProjectName(longName).valid).toBe(false);
      expect(validateProjectName(longName).error).toContain("214 characters");
    });

    it("rejects names starting with dot or underscore unless scoped", () => {
      expect(validateProjectName(".hidden").valid).toBe(false);
      expect(validateProjectName("_private").valid).toBe(false);
    });

    it("rejects uppercase characters according to npm naming rules", () => {
      expect(validateProjectName("MyApp").valid).toBe(false);
      expect(validateProjectName("MY-APP").valid).toBe(false);
    });

    it("rejects null bytes and path traversal patterns", () => {
      expect(validateProjectName("test\0bad").valid).toBe(false);
      expect(validateProjectName("../escaped").valid).toBe(false);
      expect(validateProjectName("foo/../bar").valid).toBe(false);
      expect(validateProjectName("foo\\bar").valid).toBe(false);
    });

    it("rejects Windows reserved device names", () => {
      const reserved = ["CON", "prn", "aux", "NUL", "com1", "COM9", "lpt1", "LPT9"];
      for (const name of reserved) {
        const result = validateProjectName(name);
        expect(result.valid).toBe(false);
        expect(result.error).toContain("reserved device name");
      }

      // Also with file extensions
      expect(validateProjectName("con.txt").valid).toBe(false);
      expect(validateProjectName("aux.json").valid).toBe(false);
    });
  });

  describe("resolveProjectPath", () => {
    it("resolves relative project name against process.cwd()", () => {
      const resolved = resolveProjectPath("test-proj");
      expect(resolved).toBe(join(process.cwd(), "test-proj"));
    });
  });

  describe("detectPackageManager", () => {
    it("detects package manager from npm_config_user_agent", () => {
      const originalEnv = process.env["npm_config_user_agent"];

      try {
        process.env["npm_config_user_agent"] = "pnpm/9.0.0 npm/? node/v22.0.0 win32 x64";
        expect(detectPackageManager()).toBe("pnpm");

        process.env["npm_config_user_agent"] = "yarn/1.22.19 npm/? node/v22.0.0 win32 x64";
        expect(detectPackageManager()).toBe("yarn");

        process.env["npm_config_user_agent"] = "npm/10.0.0 node/v22.0.0 win32 x64";
        expect(detectPackageManager()).toBe("npm");
      } finally {
        if (originalEnv !== undefined) {
          process.env["npm_config_user_agent"] = originalEnv;
        } else {
          delete process.env["npm_config_user_agent"];
        }
      }
    });
  });

  describe("parseCliArguments", () => {
    it("parses positional argument as projectName", async () => {
      const options = await parseCliArguments(["my-demo"]);
      expect(options.projectName).toBe("my-demo");
    });

    it("parses starter and database flags", async () => {
      const options = await parseCliArguments([
        "my-db-app",
        "--starter",
        "database",
        "--database",
        "drizzle",
        "--dialect",
        "postgresql",
      ]);
      expect(options.starter).toBe("database");
      expect(options.database).toBe("drizzle");
      expect(options.dialect).toBe("postgresql");
    });

    it("parses install and git toggles", async () => {
      const optionsNo = await parseCliArguments(["my-app", "--skip-install", "--skip-git"]);
      expect(optionsNo.install).toBe(false);
      expect(optionsNo.git).toBe(false);

      const optionsYes = await parseCliArguments(["my-app", "--install", "--git"]);
      expect(optionsYes.install).toBe(true);
      expect(optionsYes.git).toBe(true);
    });

    it("parses --plan JSON file option", async () => {
      const tempPlanPath = join(tmpdir(), `rovix-test-plan-${Date.now().toString()}.json`);
      const planData = {
        database: "prisma",
        dialect: "postgresql",
        initializeGit: false,
        installDependencies: false,
        packageManager: "pnpm",
        projectName: "plan-app",
        starter: "database",
        targetDirectory: join(tmpdir(), "plan-app"),
      };
      await writeFile(tempPlanPath, JSON.stringify(planData), "utf8");

      try {
        const options = await parseCliArguments(["--plan", tempPlanPath]);
        expect(options.projectName).toBe("plan-app");
        expect(options.starter).toBe("database");
        expect(options.database).toBe("prisma");
        expect(options.dialect).toBe("postgresql");
        expect(options.packageManager).toBe("pnpm");
        expect(options.install).toBe(false);
        expect(options.git).toBe(false);
        expect(options.yes).toBe(true);

        await writeFile(
          tempPlanPath,
          JSON.stringify({
            database: "none",
            initGit: false,
            installDependencies: false,
            packageManager: "pnpm",
            projectName: "legacy-plan-app",
            starter: "minimal",
            targetDirectory: join(tmpdir(), "legacy-plan-app"),
          }),
          "utf8",
        );
        const legacyOptions = await parseCliArguments(["--plan", tempPlanPath]);
        expect(legacyOptions.git).toBe(false);
      } finally {
        await rm(tempPlanPath, { force: true });
      }
    });

    it("documents --package-scope in --help output", () => {
      const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
      try {
        printHelp();
        const helpText = logSpy.mock.calls.map((c) => String(c[0])).join("\n");
        expect(helpText).toContain("--package-scope");
      } finally {
        logSpy.mockRestore();
      }
    });

    it("parses --help and --version", async () => {
      expect((await parseCliArguments(["--help"])).help).toBe(true);
      expect((await parseCliArguments(["-h"])).help).toBe(true);
      expect((await parseCliArguments(["--version"])).version).toBe(true);
      expect((await parseCliArguments(["-v"])).version).toBe(true);
    });
  });

  describe("compileProjectPlan", () => {
    it("compiles minimal starter defaults", () => {
      const plan = compileProjectPlan({
        projectName: "quick-start",
      });

      expect(plan.projectName).toBe("quick-start");
      expect(plan.starter).toBe("minimal");
      expect(plan.database).toBe("none");
      expect(plan.dialect).toBeUndefined();
      expect(plan.installDependencies).toBe(true);
      expect(plan.initializeGit).toBe(true);
    });

    it("compiles database starter with defaults", () => {
      const plan = compileProjectPlan({
        database: "drizzle",
        projectName: "data-service",
        starter: "database",
      });

      expect(plan.starter).toBe("database");
      expect(plan.database).toBe("drizzle");
      expect(plan.dialect).toBe("postgresql");
    });

    it("throws on invalid project name", () => {
      expect(() =>
        compileProjectPlan({
          projectName: "CON",
        }),
      ).toThrow("Invalid project name");
    });
  });

  describe("selectOption", () => {
    function createMockTtyStreams(): {
      input: PassThrough & { isTTY: boolean; setRawMode: (mode: boolean) => void };
      output: PassThrough;
      rawModes: boolean[];
    } {
      const rawModes: boolean[] = [];
      const input = Object.assign(new PassThrough(), {
        isTTY: true,
        setRawMode: (mode: boolean) => {
          rawModes.push(mode);
        },
      });
      const output = new PassThrough();
      return { input, output, rawModes };
    }

    it("selects option using Arrow Down and Enter in TTY mode", async () => {
      const { input, output, rawModes } = createMockTtyStreams();

      const promise = selectOption({
        title: "Select starter:",
        choices: [
          { value: "minimal", label: "Minimal" },
          { value: "database", label: "Database" },
        ],
        input: input as unknown as NodeJS.ReadStream,
        output: output as unknown as NodeJS.WriteStream,
      });

      input.write("\x1b[B");
      input.write("\r");

      await expect(promise).resolves.toBe("database");
      expect(rawModes).toEqual([true, false]);
    });

    it("wraps around on Arrow Up from the first option", async () => {
      const { input, output } = createMockTtyStreams();

      const promise = selectOption({
        title: "Select dialect:",
        choices: [
          { value: "postgresql", label: "PostgreSQL" },
          { value: "mysql", label: "MySQL" },
          { value: "sqlite", label: "SQLite" },
        ],
        input: input as unknown as NodeJS.ReadStream,
        output: output as unknown as NodeJS.WriteStream,
      });

      input.write("\x1b[A");
      input.write("\r");

      await expect(promise).resolves.toBe("sqlite");
    });

    it("supports number key jump and Enter in TTY mode", async () => {
      const { input, output } = createMockTtyStreams();

      const promise = selectOption({
        title: "Select database:",
        choices: [
          { value: "prisma", label: "Prisma" },
          { value: "drizzle", label: "Drizzle" },
          { value: "mongoose", label: "Mongoose" },
        ],
        input: input as unknown as NodeJS.ReadStream,
        output: output as unknown as NodeJS.WriteStream,
      });

      input.write("2");
      input.write("\r");

      await expect(promise).resolves.toBe("drizzle");
    });

    it("falls back to numbered input in non-TTY mode", async () => {
      const input = new PassThrough();
      const output = new PassThrough();

      const promise = selectOption({
        title: "Select package manager:",
        choices: [
          { value: "pnpm", label: "pnpm" },
          { value: "npm", label: "npm" },
          { value: "yarn", label: "yarn" },
        ],
        input: input as unknown as NodeJS.ReadStream,
        output: output as unknown as NodeJS.WriteStream,
      });

      input.write("3\n");

      await expect(promise).resolves.toBe("yarn");
    });

    it("selects default option on immediate Enter in TTY mode", async () => {
      const { input, output, rawModes } = createMockTtyStreams();

      const promise = selectOption({
        title: "Select starter:",
        defaultIndex: 1,
        choices: [
          { value: "minimal", label: "Minimal Starter" },
          { value: "database", label: "Database Starter" },
        ],
        input: input as unknown as NodeJS.ReadStream,
        output: output as unknown as NodeJS.WriteStream,
      });

      input.write("\r");

      await expect(promise).resolves.toBe("database");
      expect(rawModes).toEqual([true, false]);
    });

    it("wraps around on Arrow Down from the last option and supports Home/End", async () => {
      const { input, output } = createMockTtyStreams();

      const promise = selectOption({
        title: "Select dialect:",
        choices: [
          { value: "postgresql", label: "PostgreSQL" },
          { value: "mysql", label: "MySQL" },
          { value: "sqlite", label: "SQLite" },
        ],
        input: input as unknown as NodeJS.ReadStream,
        output: output as unknown as NodeJS.WriteStream,
      });

      input.write("\x1b[F"); // End -> sqlite
      input.write("\x1b[B"); // Down -> wraps to postgresql
      input.write("\x1b[B"); // Down -> mysql
      input.write("\x1b[H"); // Home -> postgresql
      input.write("\r");

      await expect(promise).resolves.toBe("postgresql");
    });

    it("handles Ctrl+C cancellation and restores raw mode and cursor", async () => {
      const { input, output, rawModes } = createMockTtyStreams();
      const chunks: string[] = [];
      output.on("data", (chunk: Buffer) => {
        chunks.push(chunk.toString("utf8"));
      });

      const promise = selectOption({
        title: "Select starter:",
        choices: [
          { value: "minimal", label: "Minimal" },
          { value: "database", label: "Database" },
        ],
        input: input as unknown as NodeJS.ReadStream,
        output: output as unknown as NodeJS.WriteStream,
      });

      input.write("\x03");

      await expect(promise).rejects.toThrow("Prompt cancelled by user.");
      expect(rawModes).toEqual([true, false]);
      expect(chunks.join("")).toContain("\x1b[?25h");
    });

    it("handles terminal resize events cleanly in TTY mode", async () => {
      const { input, output } = createMockTtyStreams();

      const promise = selectOption({
        title: "Select starter:",
        choices: [
          { value: "minimal", label: "Minimal" },
          { value: "database", label: "Database" },
        ],
        input: input as unknown as NodeJS.ReadStream,
        output: output as unknown as NodeJS.WriteStream,
      });

      output.emit("resize");
      input.write("\x1b[B");
      input.write("\r");

      await expect(promise).resolves.toBe("database");
    });

    it("selects default option on empty Enter in non-TTY mode", async () => {
      const input = new PassThrough();
      const output = new PassThrough();

      const promise = selectOption({
        title: "Select package manager:",
        defaultIndex: 1,
        choices: [
          { value: "pnpm", label: "pnpm" },
          { value: "npm", label: "npm" },
          { value: "yarn", label: "yarn" },
        ],
        input: input as unknown as NodeJS.ReadStream,
        output: output as unknown as NodeJS.WriteStream,
      });

      input.write("\n");

      await expect(promise).resolves.toBe("npm");
    });

    it("handles split escape sequence chunks and ignores invalid keys without crashing", async () => {
      const { input, output, rawModes } = createMockTtyStreams();
      const rendered: string[] = [];
      output.on("data", (chunk: Buffer) => {
        rendered.push(chunk.toString("utf8"));
      });

      const promise = selectOption({
        title: "Select your ORM/ODM",
        choices: [
          { value: "prisma", label: "Prisma", description: "Type-safe ORM" },
          { value: "drizzle", label: "Drizzle ORM", description: "Lightweight SQL ORM" },
          { value: "mongoose", label: "Mongoose", description: "MongoDB ODM" },
        ],
        input: input as unknown as NodeJS.ReadStream,
        output: output as unknown as NodeJS.WriteStream,
      });

      // Unknown keys and escape sequences should be safely ignored
      input.write("xyz\x1b[C\x1b[D\x1b[5~");
      // Split Arrow Down across two chunks
      input.write("\x1b");
      input.write("[B");
      input.write("\r");

      await expect(promise).resolves.toBe("drizzle");
      expect(rawModes).toEqual([true, false]);
      const fullOutput = rendered.join("");
      expect(fullOutput).toContain("Select your ORM/ODM");
      expect(fullOutput).toContain("↑/↓ Navigate");
      expect(fullOutput).toContain("Enter Select");
      expect(fullOutput).toContain("Ctrl+C Cancel");
      expect(fullOutput).toContain("✔");
    });

    it("supports multiple sequential menus independently with clean state restoration", async () => {
      const { input, output, rawModes } = createMockTtyStreams();

      const first = selectOption({
        title: "Select a starter template",
        choices: [
          { value: "minimal", label: "Minimal Starter" },
          { value: "database", label: "Database Starter" },
        ],
        input: input as unknown as NodeJS.ReadStream,
        output: output as unknown as NodeJS.WriteStream,
      });
      input.write("\x1b[B\r");
      await expect(first).resolves.toBe("database");

      const second = selectOption({
        title: "Select your database",
        choices: [
          { value: "postgresql", label: "PostgreSQL" },
          { value: "mysql", label: "MySQL" },
          { value: "sqlite", label: "SQLite" },
        ],
        input: input as unknown as NodeJS.ReadStream,
        output: output as unknown as NodeJS.WriteStream,
      });
      input.write("\x1b[F\r"); // End -> sqlite
      await expect(second).resolves.toBe("sqlite");

      expect(rawModes).toEqual([true, false, true, false]);
    });

    it("retries on invalid choice in non-TTY mode", async () => {
      const input = new PassThrough();
      const output = new PassThrough();
      const chunks: string[] = [];
      output.on("data", (chunk: Buffer) => {
        chunks.push(chunk.toString("utf8"));
      });

      const promise = selectOption({
        title: "Select package manager:",
        choices: [
          { value: "pnpm", label: "pnpm" },
          { value: "npm", label: "npm" },
        ],
        input: input as unknown as NodeJS.ReadStream,
        output: output as unknown as NodeJS.WriteStream,
      });

      input.write("9\n");
      input.write("2\n");

      await expect(promise).resolves.toBe("npm");
      expect(chunks.join("")).toContain("Invalid choice");
    });

    it("parses batched, SS3, and rxvt Home/End key sequences via consumeKeyTokens", () => {
      const parsed = consumeKeyTokens("\x1bOA\x1b[B\x1b[1~\x1b[4~\x1b[7~\x1b[8~\x1b[<0;1;1M\r\n");
      expect(parsed.pending).toBe("");
      expect(parsed.tokens.map((t) => t.type)).toEqual([
        "up",
        "down",
        "home",
        "end",
        "home",
        "end",
        "unknown",
        "enter",
      ]);

      const partial = consumeKeyTokens("\x1b[");
      expect(partial.pending).toBe("\x1b[");
      expect(partial.tokens).toEqual([]);
    });
  });
});
