import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { compileProjectPlan, parseCliArguments, printHelp } from "./args.js";
import { printPlanSummary, printSuccessSummary, printWelcomeBanner } from "./diagnostics.js";
import { generateProject } from "./generator.js";
import { runInteractiveWizard } from "./wizard.js";

import type { ProjectPlan } from "./types.js";

async function getInitializerVersion(): Promise<string> {
  try {
    const currentDir = dirname(fileURLToPath(import.meta.url));
    const pkgPath = join(currentDir, "..", "package.json");
    const content = await readFile(pkgPath, "utf8");
    const parsed = JSON.parse(content) as { version?: string };
    return parsed.version ?? "0.1.0";
  } catch {
    return "0.1.0";
  }
}

export type * from "./types.js";
export * from "./validator.js";
export * from "./directory-policy.js";
export * from "./staging.js";
export * from "./package-manager.js";
export * from "./git.js";
export * from "./diagnostics.js";
export * from "./args.js";
export * from "./wizard.js";
export * from "./generator.js";
export type * from "./templates/types.js";
export * from "./templates/renderer.js";

export async function runCli(argv: readonly string[] = process.argv.slice(2)): Promise<void> {
  const options = await parseCliArguments(argv);

  if (options.help) {
    printWelcomeBanner();
    printHelp();
    return;
  }

  if (options.version) {
    console.log(`create-rovixjs v${await getInitializerVersion()}`);
    return;
  }

  printWelcomeBanner();

  const isInteractive =
    options.yes !== true && options.planPath === undefined && process.stdin.isTTY;

  let plan: ProjectPlan;
  if (isInteractive) {
    plan = await runInteractiveWizard(options);
  } else {
    plan = compileProjectPlan(options);
  }

  printPlanSummary(plan);

  const result = await generateProject(plan);
  printSuccessSummary(result);
}
