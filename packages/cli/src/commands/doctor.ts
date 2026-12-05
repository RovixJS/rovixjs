import { resolve } from "node:path";

import { runDoctor } from "../doctor/index.js";
import { formatDoctorJsonReport } from "../protocol.js";
import { colors } from "../utils/formatting.js";

import type { DoctorDiagnosticStatus } from "../types.js";

function formatStatus(status: DoctorDiagnosticStatus): string {
  switch (status) {
    case "pass":
      return colors.green("[PASS]");
    case "warn":
      return colors.yellow("[WARN]");
    case "error":
      return colors.red("[ERROR]");
    case "info":
      return colors.cyan("[INFO]");
  }
}

export function printDoctorHelp(): void {
  console.log(`
${colors.bold("Usage:")} rovix doctor [options]

${colors.bold("Description:")}
  Inspects the current RovixJS project, validating package dependencies,
  TypeScript configuration, directory structure, environment templates,
  and runtime compatibility. Never mutates files or executes network requests.

${colors.bold("Options:")}
  --cwd <path>     Inspect target directory instead of current working directory
  --json           Output report in JSON format
  --help, -h       Display this help message
`);
}

export async function handleDoctorCommand(argv: readonly string[]): Promise<number> {
  const args = [...argv];

  if (args.includes("--help") || args.includes("-h")) {
    printDoctorHelp();
    return 0;
  }

  let cwd = process.cwd();
  let jsonOutput = false;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === undefined) continue;
    if (arg === "--cwd") {
      const next = args[++i];
      if (next) cwd = resolve(next);
    } else if (arg.startsWith("--cwd=")) {
      cwd = resolve(arg.slice("--cwd=".length));
    } else if (arg === "--json") {
      jsonOutput = true;
    }
  }

  const report = await runDoctor(cwd);

  if (jsonOutput) {
    const payload = await formatDoctorJsonReport(report);
    console.log(JSON.stringify(payload, null, 2));
    return report.isHealthy ? 0 : 1;
  }

  console.log(
    `\n${colors.bold(colors.cyan("RovixJS Doctor"))} ${colors.dim("— Project Health & Configuration Audit")}\n`,
  );
  console.log(`  Project Root: ${colors.bold(report.projectRoot)}\n`);

  for (const diag of report.diagnostics) {
    const badge = formatStatus(diag.status);
    console.log(`  ${badge} ${colors.bold(diag.title)}`);
    console.log(`         ${diag.message}`);
    if (diag.file) {
      console.log(`         ${colors.dim("File:")} ${diag.file}`);
    }
    if (diag.remediation) {
      console.log(`         ${colors.magenta("Remediation:")} ${diag.remediation}`);
    }
    console.log("");
  }

  console.log(colors.bold("Summary:"));
  console.log(
    `  ${colors.green(`${String(report.passCount)} passed`)}, ` +
      `${colors.yellow(`${String(report.warnCount)} warnings`)}, ` +
      `${colors.red(`${String(report.errorCount)} errors`)}, ` +
      colors.cyan(`${String(report.infoCount)} informational`),
  );

  if (report.isHealthy) {
    console.log(colors.green("\n✔ Project configuration is healthy!\n"));
    return 0;
  }

  console.log(
    colors.red(
      `\n✖ Doctor found ${String(report.errorCount)} error(s). Please review the remediations above.\n`,
    ),
  );
  return 1;
}
