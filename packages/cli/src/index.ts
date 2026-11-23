export { runCli } from "./cli.js";
export { handleDoctorCommand, printDoctorHelp } from "./commands/doctor.js";
export { handleGenerateCommand, printGenerateHelp } from "./commands/generate.js";
export { printMainHelp } from "./commands/help.js";
export { getCliVersion, printCliVersion } from "./commands/version.js";
export { runDoctor } from "./doctor/index.js";
export {
  generateController,
  generateFeature,
  generateGuard,
  generateMiddleware,
  generateRepository,
  generateRoute,
  generateService,
  generateValidator,
  generatorMap,
  runGenerator,
} from "./generators/index.js";
export type {
  CliCommand,
  DoctorCategory,
  DoctorDiagnostic,
  DoctorDiagnosticStatus,
  DoctorReport,
  GeneratedFile,
  GenerateOptions,
  GenerateResult,
  GeneratorType,
  ProgrammingStyle,
  ProjectContext,
} from "./types.js";
export { findProjectRoot, resolveProjectContext } from "./utils/project-context.js";
