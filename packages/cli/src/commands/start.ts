import { spawn, type ChildProcess } from "node:child_process";
import { join, relative, resolve } from "node:path";

import { colors } from "../utils/formatting.js";
import { toPosixPath } from "../utils/path-safety.js";
import {
  createProjectWatcher,
  fileExists,
  formatNodeInspectArg,
  isLoopbackHost,
  isTypeScriptFile,
  parseInspectValue,
  readRovixProjectConfig,
  readTsconfigInfo,
  resolveDevelopmentEntry,
  resolveProductionEntry,
  resolveSafeProjectFile,
  resolveTsxEsmLoaderUrl,
  resolveTypeScriptCompilerBin,
  terminateChildProcess,
  waitForChildExit,
  type ProjectWatcherHandle,
} from "../utils/process-runner.js";
import { resolveProjectContext } from "../utils/project-context.js";

import { runBuild } from "./build.js";

import type { InspectFlagConfig, StartOptions } from "../types.js";

export function printStartHelp(): void {
  console.log(`
${colors.bold("Usage:")} rovix start [options]

${colors.bold("Description:")}
  Starts a RovixJS application in development or production mode with optional
  file watching, automatic restarts, and Node.js debugging.

${colors.bold("Options:")}
  --watch, -w                      Watch source files and restart automatically on changes
  --debug [port|host:port]         Enable Node.js inspector (default: 127.0.0.1:9229)
  --inspect [port|host:port]       Enable Node.js inspector (alias for --debug)
  --inspect-brk [port|host:port]   Enable Node.js inspector and break on first line
  --prod                           Run the compiled production build (sets NODE_ENV=production)
  --port, -p <number>              Override listening port (sets PORT environment variable)
  --host, -H <address>             Override listening host (sets HOST environment variable)
  --entry, -e <path>               Explicit application entry file path
  --tsconfig <path>                Explicit TypeScript configuration file path
  --cwd <path>                     Target project directory (default: current working directory)
  --help, -h                       Display this help message

${colors.bold("Examples:")}
  rovix start
  rovix start --watch
  rovix start --debug --watch
  rovix start --port 4000 --host 0.0.0.0
  rovix start --prod
`);
}

function isInspectTargetToken(token: string | undefined): token is string {
  if (token === undefined || token.startsWith("-")) return false;
  return /^\d+$/.test(token) || /^[^:\s]+:\d+$/.test(token);
}

export function parseStartArgs(
  argv: readonly string[],
):
  | { readonly help: true }
  | { readonly error: string }
  | { readonly help: false; readonly options: StartOptions } {
  let watch = false;
  let prod = false;
  let port: number | undefined;
  let host: string | undefined;
  let entry: string | undefined;
  let tsconfig: string | undefined;
  let cwd: string | undefined;
  let inspect: InspectFlagConfig | undefined;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === undefined || arg === "--") continue;

    if (arg === "--help" || arg === "-h") {
      return { help: true };
    }

    if (arg === "--watch" || arg === "-w") {
      watch = true;
    } else if (arg === "--prod") {
      prod = true;
    } else if (arg === "--debug" || arg === "--inspect") {
      const next = argv[i + 1];
      const rawVal = isInspectTargetToken(next) ? argv[++i] : undefined;
      try {
        inspect = parseInspectValue(arg, rawVal, "inspect");
      } catch (err: unknown) {
        return { error: err instanceof Error ? err.message : String(err) };
      }
    } else if (arg.startsWith("--debug=")) {
      try {
        inspect = parseInspectValue("--debug", arg.slice("--debug=".length), "inspect");
      } catch (err: unknown) {
        return { error: err instanceof Error ? err.message : String(err) };
      }
    } else if (arg.startsWith("--inspect=")) {
      try {
        inspect = parseInspectValue("--inspect", arg.slice("--inspect=".length), "inspect");
      } catch (err: unknown) {
        return { error: err instanceof Error ? err.message : String(err) };
      }
    } else if (arg === "--inspect-brk") {
      const next = argv[i + 1];
      const rawVal = isInspectTargetToken(next) ? argv[++i] : undefined;
      try {
        inspect = parseInspectValue("--inspect-brk", rawVal, "inspect-brk");
      } catch (err: unknown) {
        return { error: err instanceof Error ? err.message : String(err) };
      }
    } else if (arg.startsWith("--inspect-brk=")) {
      try {
        inspect = parseInspectValue(
          "--inspect-brk",
          arg.slice("--inspect-brk=".length),
          "inspect-brk",
        );
      } catch (err: unknown) {
        return { error: err instanceof Error ? err.message : String(err) };
      }
    } else if (arg === "--port" || arg === "-p") {
      const next = argv[++i];
      if (!next || !/^\d+$/.test(next)) {
        return { error: `Invalid port "${next ?? ""}". Expected an integer between 0 and 65535.` };
      }
      const parsedPort = Number(next);
      if (!Number.isInteger(parsedPort) || parsedPort < 0 || parsedPort > 65535) {
        return { error: `Invalid port "${next}". Expected an integer between 0 and 65535.` };
      }
      port = parsedPort;
    } else if (arg.startsWith("--port=")) {
      const raw = arg.slice("--port=".length);
      if (!/^\d+$/.test(raw)) {
        return { error: `Invalid port "${raw}". Expected an integer between 0 and 65535.` };
      }
      const parsedPort = Number(raw);
      if (!Number.isInteger(parsedPort) || parsedPort < 0 || parsedPort > 65535) {
        return { error: `Invalid port "${raw}". Expected an integer between 0 and 65535.` };
      }
      port = parsedPort;
    } else if (arg === "--host" || arg === "-H") {
      const next = argv[++i];
      if (!next || next.startsWith("-") || /[\s\0]/.test(next)) {
        return { error: `Invalid host "${next ?? ""}". Expected a valid hostname or IP address.` };
      }
      host = next;
    } else if (arg.startsWith("--host=")) {
      const raw = arg.slice("--host=".length);
      if (raw.length === 0 || /[\s\0]/.test(raw)) {
        return { error: `Invalid host "${raw}". Expected a valid hostname or IP address.` };
      }
      host = raw;
    } else if (arg === "--entry" || arg === "-e") {
      const next = argv[++i];
      if (!next || next.startsWith("-")) {
        return { error: `Option ${arg} requires an entry file path.` };
      }
      entry = next;
    } else if (arg.startsWith("--entry=")) {
      const raw = arg.slice("--entry=".length);
      if (raw.length === 0) {
        return { error: "Option --entry requires a non-empty file path." };
      }
      entry = raw;
    } else if (arg === "--tsconfig") {
      const next = argv[++i];
      if (!next || next.startsWith("-")) {
        return { error: "Option --tsconfig requires a file path." };
      }
      tsconfig = next;
    } else if (arg.startsWith("--tsconfig=")) {
      const raw = arg.slice("--tsconfig=".length);
      if (raw.length === 0) {
        return { error: "Option --tsconfig requires a non-empty file path." };
      }
      tsconfig = raw;
    } else if (arg === "--cwd") {
      const next = argv[++i];
      if (!next || next.startsWith("-")) {
        return { error: "Option --cwd requires a directory path." };
      }
      cwd = resolve(next);
    } else if (arg.startsWith("--cwd=")) {
      const raw = arg.slice("--cwd=".length);
      if (raw.length === 0) {
        return { error: "Option --cwd requires a non-empty directory path." };
      }
      cwd = resolve(raw);
    } else {
      return { error: `Unknown option or argument "${arg}" for "rovix start".` };
    }
  }

  if (prod && watch) {
    return {
      error: 'Cannot combine "--prod" with "--watch". Use development mode for file watching.',
    };
  }

  return {
    help: false,
    options: {
      cwd,
      entry,
      host,
      inspect,
      port,
      prod,
      tsconfig,
      watch,
    },
  };
}

interface LaunchPlan {
  readonly mode: "prod" | "dev-tsx" | "dev-node" | "dev-build";
  readonly entryPath: string;
  readonly nodeArgs: readonly string[];
  readonly requiresBuildBeforeRun: boolean;
}

function buildChildEnv(options: StartOptions): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  if (options.prod) {
    env["NODE_ENV"] = "production";
  } else if (env["NODE_ENV"] === undefined) {
    env["NODE_ENV"] = "development";
  }

  if (options.port !== undefined) {
    env["PORT"] = String(options.port);
  }
  if (options.host !== undefined) {
    env["HOST"] = options.host;
  }
  return env;
}

export interface StartRuntimeControl {
  readonly onProcessSpawn?: ((child: ChildProcess) => void) | undefined;
  readonly signal?: AbortSignal | undefined;
}

export async function runStart(
  options: StartOptions = {},
  control?: StartRuntimeControl,
): Promise<number> {
  const targetCwd = options.cwd ? resolve(options.cwd) : process.cwd();

  if (!(await fileExists(targetCwd))) {
    console.error(colors.red(`Error: Project directory does not exist: "${targetCwd}".`));
    return 1;
  }

  const context = await resolveProjectContext(targetCwd);
  const projectRoot = context ? context.projectRoot : targetCwd;
  const rovixConfig = await readRovixProjectConfig(projectRoot, context);

  if (options.inspect !== undefined && !isLoopbackHost(options.inspect.host)) {
    console.error(
      colors.yellow(
        `Warning: Node.js inspector bound to non-loopback address "${options.inspect.host}:${String(options.inspect.port)}". ` +
          "Never expose debugging ports to untrusted or public networks.",
      ),
    );
  }

  let tsconfigInfo;
  try {
    tsconfigInfo = await readTsconfigInfo(projectRoot, options.tsconfig ?? rovixConfig.tsconfig);
  } catch (err: unknown) {
    console.error(colors.red(`Error: ${err instanceof Error ? err.message : String(err)}`));
    return 1;
  }

  const inspectArgs = options.inspect !== undefined ? [formatNodeInspectArg(options.inspect)] : [];

  let launchPlan: LaunchPlan;

  try {
    if (options.prod) {
      const prodEntry = await resolveProductionEntry(
        projectRoot,
        rovixConfig,
        tsconfigInfo,
        context?.packageJson,
        options.entry,
      );

      if (prodEntry === undefined) {
        console.error(
          colors.red(
            'Error: Compiled production entry point was not found. Run "rovix build" before "rovix start --prod".',
          ),
        );
        return 1;
      }

      launchPlan = {
        entryPath: prodEntry,
        mode: "prod",
        nodeArgs: ["--enable-source-maps", ...inspectArgs, prodEntry],
        requiresBuildBeforeRun: false,
      };
    } else {
      const devEntry = await resolveDevelopmentEntry(projectRoot, rovixConfig, options.entry);
      if (devEntry === undefined) {
        const hint = options.entry
          ? `Specified entry "${options.entry}" was not found.`
          : "No application entry point found (checked src/server.ts, src/main.ts, src/index.ts, src/server/main.ts, and JS equivalents).";
        console.error(colors.red(`Error: ${hint}`));
        return 1;
      }

      const hasBuildScripts =
        rovixConfig.buildScripts !== undefined && rovixConfig.buildScripts.length > 0;

      if (!isTypeScriptFile(devEntry) && !hasBuildScripts) {
        launchPlan = {
          entryPath: devEntry,
          mode: "dev-node",
          nodeArgs: [...inspectArgs, devEntry],
          requiresBuildBeforeRun: false,
        };
      } else if (!hasBuildScripts) {
        const tsxLoaderUrl = resolveTsxEsmLoaderUrl(projectRoot);
        if (tsxLoaderUrl !== undefined) {
          launchPlan = {
            entryPath: devEntry,
            mode: "dev-tsx",
            nodeArgs: ["--import", tsxLoaderUrl, ...inspectArgs, devEntry],
            requiresBuildBeforeRun: false,
          };
        } else {
          const tscBin = resolveTypeScriptCompilerBin(projectRoot);
          if (tscBin === undefined || !tsconfigInfo.exists) {
            console.error(
              colors.red(
                `Error: Cannot execute TypeScript entry "${toPosixPath(relative(projectRoot, devEntry))}" without "tsx" or "typescript". ` +
                  "Install development runtime dependencies (e.g. npm install -D tsx typescript).",
              ),
            );
            return 1;
          }

          launchPlan = {
            entryPath: devEntry,
            mode: "dev-build",
            nodeArgs: [...inspectArgs],
            requiresBuildBeforeRun: true,
          };
        }
      } else {
        launchPlan = {
          entryPath: devEntry,
          mode: "dev-build",
          nodeArgs: [...inspectArgs],
          requiresBuildBeforeRun: true,
        };
      }
    }
  } catch (err: unknown) {
    console.error(colors.red(`Error: ${err instanceof Error ? err.message : String(err)}`));
    return 1;
  }

  const childEnv = buildChildEnv(options);
  const state = {
    activeChild: undefined as ChildProcess | undefined,
    buildAbortController: undefined as AbortController | undefined,
    pendingRestart: false,
    restartInFlight: false,
    shutdownLoopResolve: undefined as (() => void) | undefined,
    shuttingDown: false,
    watcher: undefined as ProjectWatcherHandle | undefined,
  };

  const maybeResolveWatchLoop = (): void => {
    if (state.shuttingDown && !state.restartInFlight && state.shutdownLoopResolve !== undefined) {
      state.shutdownLoopResolve();
    }
  };

  const stopActiveProcesses = async (): Promise<void> => {
    state.shuttingDown = true;
    state.watcher?.close();
    state.watcher = undefined;
    state.buildAbortController?.abort();
    if (state.activeChild !== undefined) {
      await terminateChildProcess(state.activeChild);
      state.activeChild = undefined;
    }
    maybeResolveWatchLoop();
  };

  const onSignal = (): void => {
    if (state.shuttingDown) return;
    console.log(colors.dim("\n[rovix start] Shutting down application..."));
    void stopActiveProcesses();
  };

  const onAbortSignal = (): void => {
    void stopActiveProcesses();
  };

  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);
  control?.signal?.addEventListener("abort", onAbortSignal, { once: true });

  const resolveBuildAndNodeArgs = async (): Promise<readonly string[] | undefined> => {
    if (!launchPlan.requiresBuildBeforeRun) {
      return launchPlan.nodeArgs;
    }

    state.buildAbortController = new AbortController();
    const buildResult = await runBuild(
      {
        cwd: projectRoot,
        tsconfig: options.tsconfig ?? rovixConfig.tsconfig,
      },
      { signal: state.buildAbortController.signal },
    );
    state.buildAbortController = undefined;

    if (!buildResult.success) {
      console.error(colors.red(`✖ ${buildResult.error ?? "Build failed."}`));
      return undefined;
    }

    const compiledEntry = await resolveProductionEntry(
      projectRoot,
      rovixConfig,
      tsconfigInfo,
      context?.packageJson,
      options.entry,
    );
    if (compiledEntry === undefined) {
      console.error(
        colors.red(
          "Error: Build succeeded, but compiled entry point could not be located in output directory.",
        ),
      );
      return undefined;
    }

    return ["--enable-source-maps", ...inspectArgs, compiledEntry];
  };

  try {
    const relativeEntry = toPosixPath(relative(projectRoot, launchPlan.entryPath));
    const modeLabel = options.prod
      ? "production"
      : options.watch
        ? "development (watch)"
        : "development";
    console.log(
      colors.cyan("RovixJS") +
        colors.dim(` — Starting ${relativeEntry} [${modeLabel}]`) +
        (options.inspect
          ? colors.magenta(` [debugger: ${options.inspect.host}:${String(options.inspect.port)}]`)
          : ""),
    );

    const isShuttingDown = (): boolean => state.shuttingDown;
    const isPendingRestart = (): boolean => state.pendingRestart;

    if (!options.watch) {
      const nodeArgs = await resolveBuildAndNodeArgs();
      if (nodeArgs === undefined) {
        return 1;
      }
      if (isShuttingDown()) {
        return 0;
      }

      const child = spawn(process.execPath, nodeArgs, {
        cwd: projectRoot,
        env: childEnv,
        shell: false,
        stdio: "inherit",
        windowsHide: true,
      });
      state.activeChild = child;
      control?.onProcessSpawn?.(child);

      const exitResult = await waitForChildExit(child);
      state.activeChild = undefined;

      if (isShuttingDown()) {
        return 0;
      }
      return exitResult.exitCode;
    }

    // Watch mode orchestration
    const watchRoots =
      rovixConfig.watchPaths !== undefined && rovixConfig.watchPaths.length > 0
        ? rovixConfig.watchPaths.map((p) => resolveSafeProjectFile(projectRoot, p))
        : [join(projectRoot, "src")];
    if (watchRoots.length === 0 || !(await fileExists(watchRoots[0] ?? ""))) {
      watchRoots.push(projectRoot);
    }

    const spawnWatchedChild = async (): Promise<void> => {
      if (isShuttingDown()) return;

      const nodeArgs = await resolveBuildAndNodeArgs();
      if (isShuttingDown() || nodeArgs === undefined) {
        if (!isShuttingDown() && nodeArgs === undefined) {
          console.log(colors.yellow("[rovix watch] Waiting for file changes before retrying..."));
        }
        return;
      }

      const child = spawn(process.execPath, nodeArgs, {
        cwd: projectRoot,
        env: childEnv,
        shell: false,
        stdio: "inherit",
        windowsHide: true,
      });
      state.activeChild = child;
      control?.onProcessSpawn?.(child);

      child.once("exit", (code, signal) => {
        if (state.activeChild === child) {
          state.activeChild = undefined;
        }
        if (!state.shuttingDown && !state.restartInFlight) {
          const reason = signal ? `signal ${signal}` : `code ${String(code ?? 0)}`;
          console.log(
            colors.yellow(
              `[rovix watch] Process exited (${reason}). Waiting for file changes to restart...`,
            ),
          );
        }
      });
    };

    const performRestart = async (changedPath: string): Promise<void> => {
      if (isShuttingDown()) return;
      if (state.restartInFlight) {
        state.pendingRestart = true;
        return;
      }

      state.restartInFlight = true;
      try {
        do {
          state.pendingRestart = false;
          if (isShuttingDown()) break;
          console.log(colors.cyan(`\n[rovix watch] File changed (${changedPath}). Restarting...`));
          if (state.activeChild !== undefined) {
            await terminateChildProcess(state.activeChild);
            state.activeChild = undefined;
          }
          await spawnWatchedChild();
        } while (isPendingRestart() && !isShuttingDown());
      } finally {
        state.restartInFlight = false;
        maybeResolveWatchLoop();
      }
    };

    state.watcher = await createProjectWatcher(projectRoot, watchRoots, (changedPath) => {
      void performRestart(changedPath);
    });

    await spawnWatchedChild();

    if (!isShuttingDown()) {
      await new Promise<void>((resolveLoop) => {
        state.shutdownLoopResolve = resolveLoop;
        const checkInterval = setInterval(() => {
          if (state.shuttingDown && !state.restartInFlight) {
            clearInterval(checkInterval);
            resolveLoop();
          }
        }, 50);
        checkInterval.unref();
        maybeResolveWatchLoop();
      });
    }

    return 0;
  } finally {
    state.watcher?.close();
    state.buildAbortController?.abort();
    if (state.activeChild !== undefined) {
      await terminateChildProcess(state.activeChild);
      state.activeChild = undefined;
    }
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
    control?.signal?.removeEventListener("abort", onAbortSignal);
  }
}

export async function handleStartCommand(argv: readonly string[]): Promise<number> {
  const parsed = parseStartArgs(argv);
  if ("help" in parsed && parsed.help) {
    printStartHelp();
    return 0;
  }
  if ("error" in parsed) {
    console.error(colors.red(`Error: ${parsed.error}\n`));
    printStartHelp();
    return 1;
  }

  return runStart(parsed.options);
}
