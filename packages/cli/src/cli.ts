import { handleDoctorCommand } from "./commands/doctor.js";
import { handleGenerateCommand } from "./commands/generate.js";
import { printMainHelp } from "./commands/help.js";
import { printCliVersion } from "./commands/version.js";
import { colors } from "./utils/formatting.js";

export async function runCli(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  const [command, ...rest] = argv;

  if (!command || command === "--help" || command === "-h" || command === "help") {
    printMainHelp();
    return 0;
  }

  if (command === "--version" || command === "-v" || command === "version") {
    await printCliVersion();
    return 0;
  }

  if (command === "generate" || command === "g") {
    return handleGenerateCommand(rest);
  }

  if (command === "doctor") {
    return handleDoctorCommand(rest);
  }

  console.error(colors.red(`Error: Unknown command "${command}".\n`));
  printMainHelp();
  return 1;
}
