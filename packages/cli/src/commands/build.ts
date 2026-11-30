import { spawn, type ChildProcess } from "node:child_process";
import { rm } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";

import { colors } from "../utils/formatting.js";
import { assertSafePathWithinRoot } from "../utils/path-safety.js";
import {
  detectProjectPackageManager,
  fileExists,
  readRovixProjectConfig,
  readTsconfigInfo,
  resolveSafeProjectFile,
  resolveTypeScriptCompilerBin,
  spawnPackageManagerScript,
  terminateChildProcess,
  waitForChildExit,
} from "../utils/process-runner.js";
import { resolveProjectContext } from "../utils/project-context.js";

import type { BuildOptions, BuildResult } from "../types.js";

const VALID_SCRIPT_NAME_REGEX = /^[A-Za-z0-9:_-]+$/;

export function printBuildHelp(): void {
  console.log(`
${colors.bold("Usage:")} rovix build [options]

${colors.bold("Description:")}
  Compiles the RovixJS TypeScript application for production using the
  project's TypeScript configuration (or configured buildScripts).

${colors.bold("Options:")}
  --cwd <path>             Target project directory (default: current working directory)
  --tsconfig, -p <path>    Path to tsconfig file relative to project root
  --clean                  Remove the configured output directory before building
  --verbose                Print build configuration and timing details
  --help, -h               Display this help message

${colors.bold("Examples:")}
  rovix build
  rovix build --clean
  rovix build --tsconfig tsconfig.build.json
  rovix build --cwd ./apps/api
`);
}

export function parseBuildArgs(
  argv: readonly string[],
):
  | { readonly help: true }
  | { readonly error: string }
  | { readonly help: false; readonly options: BuildOptions } {
  let cwd: string | undefined;
  let tsconfig: string | undefined;
  let clean = false;
  let verbose = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === undefined || arg === "--") continue;

    if (arg === "--help" || arg === "-h") {
      return { help: true };
    }

    if (arg === "--clean") {
      clean = true;
    } else if (arg === "--verbose") {
      verbose = true;
    } else if (arg === "--cwd") {
      const next = argv[++i];
      if (!next || next.startsWith("-")) {
        return { error: "Option --cwd requires a directory path." };
      }
      cwd = resolve(next);
    } else if (arg.startsWith("--cwd=")) {
      const val = arg.slice("--cwd=".length);
      if (val.length === 0) {
        return { error: "Option --cwd requires a non-empty directory path." };
      }
      cwd = resolve(val);
    } else if (arg === "--tsconfig" || arg === "-p") {
      const next = argv[++i];
      if (!next || next.startsWith("-")) {
        return { error: `Option ${arg} requires a file path.` };
      }
      tsconfig = next;
    } else if (arg.startsWith("--tsconfig=")) {
      const val = arg.slice("--tsconfig=".length);
      if (val.length === 0) {
        return { error: "Option --tsconfig requires a non-empty file path." };
      }
      tsconfig = val;
    } else {
      return { error: `Unknown option or argument "${arg}" for "rovix build".` };
    }
  }

  return {
    help: false,
    options: {
      clean,
      cwd,
      tsconfig,
      verbose,
    },
  };
}

export interface BuildRuntimeControl {
  readonly signal?: AbortSignal | undefined;
}

export async function runBuild(
  options: BuildOptions = {},
  control?: BuildRuntimeControl,
): Promise<BuildResult> {
  const startTime = performance.now();
  const targetCwd = options.cwd ? resolve(options.cwd) : process.cwd();

  if (!(await fileExists(targetCwd))) {
    return {
      durationMs: Math.round(performance.now() - startTime),
      error: `Project directory does not exist: "${targetCwd}".`,
      exitCode: 1,
      projectRoot: targetCwd,
      success: false,
    };
  }

  const context = await resolveProjectContext(targetCwd);
  const projectRoot = context ? context.projectRoot : targetCwd;
  const rovixConfig = await readRovixProjectConfig(projectRoot, context);
  const tsconfigPathInput = options.tsconfig ?? rovixConfig.tsconfig;

  let tsconfigInfo;
  try {
    tsconfigInfo = await readTsconfigInfo(projectRoot, tsconfigPathInput);
  } catch (err: unknown) {
    return {
      durationMs: Math.round(performance.now() - startTime),
      error: err instanceof Error ? err.message : String(err),
      exitCode: 1,
      projectRoot,
      success: false,
    };
  }

  let activeChild: ChildProcess | undefined;
  const state = { aborted: false };

  const onAbort = (): void => {
    state.aborted = true;
    if (activeChild !== undefined) {
      void terminateChildProcess(activeChild);
    }
  };

  if (control?.signal) {
    if (control.signal.aborted) {
      return {
        durationMs: Math.round(performance.now() - startTime),
        error: "Build cancelled.",
        exitCode: 1,
        projectRoot,
        success: false,
      };
    }
    control.signal.addEventListener("abort", onAbort, { once: true });
  }

  try {
    if (options.clean && tsconfigInfo.outDir !== undefined) {
      const outDirAbs = assertSafePathWithinRoot(
        isAbsolute(tsconfigInfo.outDir)
          ? tsconfigInfo.outDir
          : join(projectRoot, tsconfigInfo.outDir),
        projectRoot,
      );
      if (
        outDirAbs === projectRoot ||
        outDirAbs === join(projectRoot, "src") ||
        outDirAbs === join(projectRoot, "node_modules")
      ) {
        return {
          durationMs: Math.round(performance.now() - startTime),
          error: `Refusing to clean protected directory "${outDirAbs}".`,
          exitCode: 1,
          projectRoot,
          success: false,
        };
      }
      if (options.verbose) {
        console.log(colors.dim(`[rovix build] Cleaning output directory: ${outDirAbs}`));
      }
      await rm(outDirAbs, { force: true, recursive: true });
    }

    if (rovixConfig.buildScripts !== undefined && rovixConfig.buildScripts.length > 0) {
      const scriptsRecord = (context?.packageJson["scripts"] ?? {}) as Record<string, unknown>;
      const pm = await detectProjectPackageManager(projectRoot, context?.packageJson);

      for (const scriptName of rovixConfig.buildScripts) {
        if (!VALID_SCRIPT_NAME_REGEX.test(scriptName)) {
          return {
            durationMs: Math.round(performance.now() - startTime),
            error: `Invalid build script name "${scriptName}" in rovix configuration.`,
            exitCode: 1,
            projectRoot,
            success: false,
          };
        }

        const scriptCmd = scriptsRecord[scriptName];
        if (typeof scriptCmd !== "string") {
          return {
            durationMs: Math.round(performance.now() - startTime),
            error: `Configured build script "${scriptName}" does not exist in package.json.`,
            exitCode: 1,
            projectRoot,
            success: false,
          };
        }

        if (/\brovix\s+build\b/.test(scriptCmd)) {
          return {
            durationMs: Math.round(performance.now() - startTime),
            error: `Configured build script "${scriptName}" invokes "rovix build", which would recurse infinitely.`,
            exitCode: 1,
            projectRoot,
            success: false,
          };
        }

        if (options.verbose) {
          console.log(colors.dim(`[rovix build] Running ${pm} run ${scriptName}...`));
        }

        activeChild = spawnPackageManagerScript(pm, scriptName, projectRoot, process.env);
        const result = await waitForChildExit(activeChild);
        activeChild = undefined;

        if (state.aborted || result.exitCode !== 0) {
          return {
            durationMs: Math.round(performance.now() - startTime),
            error: state.aborted
              ? "Build interrupted."
              : `Build script "${scriptName}" exited with code ${String(result.exitCode)}.`,
            exitCode: result.exitCode || 1,
            projectRoot,
            success: false,
          };
        }
      }

      return {
        durationMs: Math.round(performance.now() - startTime),
        exitCode: 0,
        outDir: tsconfigInfo.outDir,
        projectRoot,
        success: true,
      };
    }

    if (!tsconfigInfo.exists) {
      return {
        durationMs: Math.round(performance.now() - startTime),
        error: `No TypeScript configuration found at "${tsconfigInfo.path}".`,
        exitCode: 1,
        projectRoot,
        success: false,
      };
    }

    const tscBin = resolveTypeScriptCompilerBin(projectRoot);
    if (tscBin === undefined) {
      return {
        durationMs: Math.round(performance.now() - startTime),
        error:
          'TypeScript compiler ("typescript") was not found in project dependencies. Install it with: npm install -D typescript',
        exitCode: 1,
        projectRoot,
        success: false,
      };
    }

    const safeTsconfigPath = resolveSafeProjectFile(projectRoot, tsconfigInfo.path);
    assertSafePathWithinRoot(safeTsconfigPath, projectRoot);

    const tscArgs = tsconfigInfo.hasReferences
      ? [tscBin, "-b", safeTsconfigPath]
      : [tscBin, "-p", safeTsconfigPath];

    if (options.verbose) {
      console.log(colors.dim(`[rovix build] Executing: node ${tscArgs.join(" ")}`));
    }

    activeChild = spawn(process.execPath, tscArgs, {
      cwd: projectRoot,
      env: process.env,
      shell: false,
      stdio: "inherit",
      windowsHide: true,
    });

    const result = await waitForChildExit(activeChild);
    activeChild = undefined;

    if (state.aborted || result.exitCode !== 0) {
      return {
        durationMs: Math.round(performance.now() - startTime),
        error: state.aborted
          ? "Build interrupted."
          : `TypeScript build failed with exit code ${String(result.exitCode)}.`,
        exitCode: result.exitCode || 1,
        outDir: tsconfigInfo.outDir,
        projectRoot,
        success: false,
      };
    }

    return {
      durationMs: Math.round(performance.now() - startTime),
      exitCode: 0,
      outDir: tsconfigInfo.outDir,
      projectRoot,
      success: true,
    };
  } finally {
    if (control?.signal) {
      control.signal.removeEventListener("abort", onAbort);
    }
    if (activeChild !== undefined) {
      await terminateChildProcess(activeChild);
    }
  }
}

export async function handleBuildCommand(argv: readonly string[]): Promise<number> {
  const parsed = parseBuildArgs(argv);
  if ("help" in parsed && parsed.help) {
    printBuildHelp();
    return 0;
  }
  if ("error" in parsed) {
    console.error(colors.red(`Error: ${parsed.error}\n`));
    printBuildHelp();
    return 1;
  }

  const abortController = new AbortController();
  const onSignal = (): void => {
    abortController.abort();
  };
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);

  try {
    console.log(colors.cyan("RovixJS Build") + colors.dim(" — Compiling application..."));
    const result = await runBuild(parsed.options, { signal: abortController.signal });

    if (!result.success) {
      console.error(colors.red(`✖ ${result.error ?? "Build failed."}`));
      return result.exitCode;
    }

    console.log(
      colors.green(`✔ Build completed in ${String(result.durationMs)}ms`) +
        (result.outDir ? colors.dim(` (${result.outDir})`) : ""),
    );
    return 0;
  } finally {
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
  }
}
