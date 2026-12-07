import { resolve } from "node:path";

import { runGenerator } from "../generators/index.js";
import { CLI_PROTOCOL_VERSION, formatGenerateJsonResult } from "../protocol.js";
import { colors } from "../utils/formatting.js";
import { resolveProjectContext } from "../utils/project-context.js";

import { getCliVersion } from "./version.js";

import type { GenerateOptions, GeneratorType, ProgrammingStyle } from "../types.js";

const TYPE_ALIASES: Record<string, GeneratorType> = {
  c: "controller",
  controller: "controller",
  f: "feature",
  feature: "feature",
  guard: "guard",
  j: "job",
  job: "job",
  m: "middleware",
  middleware: "middleware",
  q: "queue",
  queue: "queue",
  r: "repository",
  repo: "repository",
  repository: "repository",
  route: "route",
  rt: "route",
  s: "service",
  sch: "scheduler",
  scheduler: "scheduler",
  service: "service",
  v: "validator",
  validator: "validator",
  w: "worker",
  websocket: "websocket",
  worker: "worker",
  ws: "websocket",
};

export function printGenerateHelp(): void {
  console.log(`
${colors.bold("Usage:")} rovix generate <type> <name> [options]
${colors.bold("Alias:")} rovix g <type> <name> [options]

${colors.bold("Supported Types:")}
  controller, c    Generate a route controller
  route, rt        Generate a route declaration
  service, s       Generate a domain service
  repository, r    Generate a data access repository
  middleware, m    Generate HTTP middleware
  guard            Generate an authorization guard
  validator, v     Generate a validation schema/function
  websocket, ws    Generate a WebSocket handler
  feature, f       Generate a domain feature definition
  job, j           Generate a background job definition
  worker, w        Generate a background worker module
  queue, q         Generate a queue manager module
  scheduler, sch   Generate a scheduled task/cron module

${colors.bold("Options:")}
  --style, -s <functional|class>   Programming style (default varies by type)
  --directory, -d <path>           Custom output directory
  --cwd <path>                     Target project directory (default: current working directory)
  --overwrite                      Overwrite destination files if they exist
  --dry-run                        Preview file generation without writing to disk
  --json                           Output generation result in JSON format
  --package-scope <scope>          Force @rovixjs or @rovixjs-internal scope
  --help, -h                       Display this help message

${colors.bold("Examples:")}
  rovix generate controller users
  rovix generate service users --style functional
  rovix generate repository users --style class
  rovix generate middleware request-logger
  rovix generate guard auth
  rovix generate validator create-user
  rovix generate feature orders
`);
}

export async function handleGenerateCommand(argv: readonly string[]): Promise<number> {
  const args = [...argv];

  if (args.includes("--help") || args.includes("-h")) {
    printGenerateHelp();
    return 0;
  }

  if (args.length === 0) {
    console.error(colors.red("Error: Missing required arguments: <type> and <name> are required."));
    printGenerateHelp();
    return 1;
  }

  let rawType: string | undefined;
  let rawName: string | undefined;
  let style: ProgrammingStyle | undefined;
  let directory: string | undefined;
  let cwd: string | undefined;
  let overwrite = false;
  let dryRun = false;
  let jsonOutput = args.includes("--json");
  let packageScope: "@rovixjs" | "@rovixjs-internal" | undefined;

  const emitJsonError = async (message: string): Promise<number> => {
    const cliVersion = await getCliVersion();
    console.log(
      JSON.stringify(
        {
          cliVersion,
          command: "generate",
          dryRun,
          error: message,
          files: [],
          protocolVersion: CLI_PROTOCOL_VERSION,
          skippedFiles: [],
          success: false,
          writtenFiles: [],
        },
        null,
        2,
      ),
    );
    return 1;
  };

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === undefined) continue;

    if (arg === "--style" || arg === "-s") {
      const next = args[++i];
      if (next === "functional" || next === "class") {
        style = next;
      } else {
        const message = `Invalid style "${next ?? ""}". Must be "functional" or "class".`;
        if (jsonOutput) return emitJsonError(message);
        console.error(colors.red(`Error: ${message}`));
        return 1;
      }
    } else if (arg.startsWith("--style=")) {
      const val = arg.slice("--style=".length);
      if (val === "functional" || val === "class") {
        style = val;
      } else {
        const message = `Invalid style "${val}". Must be "functional" or "class".`;
        if (jsonOutput) return emitJsonError(message);
        console.error(colors.red(`Error: ${message}`));
        return 1;
      }
    } else if (arg === "--directory" || arg === "-d") {
      directory = args[++i];
    } else if (arg.startsWith("--directory=")) {
      directory = arg.slice("--directory=".length);
    } else if (arg === "--cwd") {
      cwd = args[++i];
    } else if (arg.startsWith("--cwd=")) {
      cwd = arg.slice("--cwd=".length);
    } else if (arg === "--overwrite") {
      overwrite = true;
    } else if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg === "--json") {
      jsonOutput = true;
    } else if (arg === "--package-scope") {
      const val = args[++i];
      if (val === "@rovixjs" || val === "@rovixjs-internal") {
        packageScope = val;
      } else {
        const message = `Invalid package scope "${val ?? ""}". Must be @rovixjs or @rovixjs-internal.`;
        if (jsonOutput) return emitJsonError(message);
        console.error(colors.red(`Error: ${message}`));
        return 1;
      }
    } else if (arg.startsWith("--package-scope=")) {
      const val = arg.slice("--package-scope=".length);
      if (val === "@rovixjs" || val === "@rovixjs-internal") {
        packageScope = val;
      } else {
        const message = `Invalid package scope "${val}". Must be @rovixjs or @rovixjs-internal.`;
        if (jsonOutput) return emitJsonError(message);
        console.error(colors.red(`Error: ${message}`));
        return 1;
      }
    } else if (!arg.startsWith("-")) {
      if (rawType === undefined) {
        rawType = arg;
      } else if (rawName === undefined) {
        rawName = arg;
      }
    }
  }

  if (!rawType || !rawName) {
    const message = "Missing required arguments: <type> and <name> are required.";
    if (jsonOutput) return emitJsonError(message);
    console.error(colors.red(`Error: ${message}`));
    printGenerateHelp();
    return 1;
  }

  const generatorType = TYPE_ALIASES[rawType.toLowerCase()];
  if (!generatorType) {
    const message = `Unknown generator type "${rawType}". Supported: ${Object.keys(TYPE_ALIASES).join(", ")}.`;
    if (jsonOutput) return emitJsonError(message);
    console.error(colors.red(`Error: ${message}`));
    return 1;
  }

  const targetCwd = cwd ? resolve(cwd) : process.cwd();
  const projectContext = await resolveProjectContext(targetCwd);
  const projectRoot = projectContext ? projectContext.projectRoot : resolve(targetCwd);
  const detectedScope = packageScope ?? projectContext?.packageScope ?? "@rovixjs";

  const options: GenerateOptions = {
    directory,
    dryRun,
    name: rawName,
    overwrite,
    packageScope: detectedScope,
    projectRoot,
    style,
    type: generatorType,
  };

  try {
    const result = await runGenerator(options);

    if (jsonOutput) {
      const payload = await formatGenerateJsonResult(options, result);
      console.log(JSON.stringify(payload, null, 2));
      return result.success ? 0 : 1;
    }

    if (!result.success) {
      console.error(colors.red(`\nGeneration failed: ${result.error ?? "Unknown error"}\n`));
      return 1;
    }

    if (dryRun) {
      console.log(colors.cyan(`\n[DRY RUN] Would generate the following files:`));
      for (const file of result.files) {
        console.log(`  ${colors.green("+")} ${file.path}`);
      }
      console.log("");
      return 0;
    }

    console.log(colors.green(`\n✔ Successfully generated ${generatorType}:`));
    for (const written of result.writtenFiles) {
      console.log(`  ${colors.green("+")} ${written}`);
    }
    for (const skipped of result.skippedFiles) {
      console.log(`  ${colors.yellow("~ [skipped existing]")} ${skipped}`);
    }
    console.log("");
    return 0;
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    if (jsonOutput) {
      return emitJsonError(message);
    }
    console.error(colors.red(`\nError: ${message}\n`));
    return 1;
  }
}
