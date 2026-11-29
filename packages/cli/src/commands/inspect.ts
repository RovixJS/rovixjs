import { resolve } from "node:path";

import { runInspect } from "../inspect/index.js";
import { colors } from "../utils/formatting.js";

export function printInspectHelp(): void {
  console.log(`
${colors.bold("Usage:")} rovix inspect [options]

${colors.bold("Description:")}
  Statically inspects a RovixJS workspace to discover routes, features,
  DI tokens, components, and static diagnostics without executing project code.

${colors.bold("Options:")}
  --cwd <path>          Inspect target directory instead of current working directory
  --max-files <count>   Maximum source files to scan (default: 500, max: 5000)
  --include-tests       Include *.test.ts and *.spec.ts files in inspection
  --json                Output inspection report in JSON format
  --help, -h            Display this help message
`);
}

export async function handleInspectCommand(argv: readonly string[]): Promise<number> {
  const args = [...argv];

  if (args.includes("--help") || args.includes("-h")) {
    printInspectHelp();
    return 0;
  }

  let cwd = process.cwd();
  let jsonOutput = args.includes("--json");
  let includeTests = false;
  let maxFiles: number | undefined;

  const emitJsonError = (message: string): number => {
    console.log(
      JSON.stringify(
        {
          command: "inspect",
          error: message,
          success: false,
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

    if (arg === "--cwd") {
      const next = args[++i];
      if (next) cwd = resolve(next);
    } else if (arg.startsWith("--cwd=")) {
      cwd = resolve(arg.slice("--cwd=".length));
    } else if (arg === "--max-files") {
      const next = args[++i];
      const parsed = Number.parseInt(next ?? "", 10);
      if (Number.isFinite(parsed) && parsed > 0) {
        maxFiles = parsed;
      } else {
        const message = `Invalid --max-files value "${next ?? ""}".`;
        if (jsonOutput) return emitJsonError(message);
        console.error(colors.red(`Error: ${message}`));
        return 1;
      }
    } else if (arg.startsWith("--max-files=")) {
      const raw = arg.slice("--max-files=".length);
      const parsed = Number.parseInt(raw, 10);
      if (Number.isFinite(parsed) && parsed > 0) {
        maxFiles = parsed;
      } else {
        const message = `Invalid --max-files value "${raw}".`;
        if (jsonOutput) return emitJsonError(message);
        console.error(colors.red(`Error: ${message}`));
        return 1;
      }
    } else if (arg === "--include-tests") {
      includeTests = true;
    } else if (arg === "--json") {
      jsonOutput = true;
    }
  }

  const report = await runInspect({
    cwd,
    includeTests,
    maxFiles,
  });

  if (jsonOutput) {
    console.log(JSON.stringify(report, null, 2));
    return 0;
  }

  console.log(
    `\n${colors.bold(colors.cyan("RovixJS Workspace Inspect"))} ${colors.dim(`(static scan, ${String(report.elapsedMs)}ms)`)}\n`,
  );
  console.log(`  Project Root:  ${colors.bold(report.projectRoot)}`);
  console.log(`  Package Scope: ${report.packageScope}`);
  console.log(
    `  Scanned Files: ${String(report.scannedFiles)} (skipped: ${String(report.skippedFiles)})`,
  );
  console.log(`  Routes:        ${String(report.routes.length)}`);
  console.log(`  Features:      ${String(report.features.length)}`);
  console.log(`  DI Tokens:     ${String(report.tokens.length)}`);
  console.log(`  Components:    ${String(report.components.length)}`);
  console.log(`  Diagnostics:   ${String(report.diagnostics.length)}\n`);

  if (report.routes.length > 0) {
    console.log(colors.bold("Discovered Routes:"));
    for (const route of report.routes) {
      console.log(
        `  ${colors.green(route.method.padEnd(7))} ${route.fullPath} ${colors.dim(`(${route.file}:${String(route.line)})`)}`,
      );
    }
    console.log("");
  }

  return 0;
}
