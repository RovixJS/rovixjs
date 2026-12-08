export { runCli } from "./cli.js";
export {
  handleBuildCommand,
  parseBuildArgs,
  printBuildHelp,
  runBuild,
  type BuildRuntimeControl,
} from "./commands/build.js";
export { handleDoctorCommand, printDoctorHelp } from "./commands/doctor.js";
export { handleGenerateCommand, printGenerateHelp } from "./commands/generate.js";
export { printMainHelp } from "./commands/help.js";
export { handleInspectCommand, printInspectHelp } from "./commands/inspect.js";
export { handleProtocolCommand, printProtocolHelp } from "./commands/protocol.js";
export {
  handleStartCommand,
  parseStartArgs,
  printStartHelp,
  runStart,
  type StartRuntimeControl,
} from "./commands/start.js";
export { getCliVersion, printCliVersion } from "./commands/version.js";
export { runDoctor } from "./doctor/index.js";
export {
  generateController,
  generateFeature,
  generateGuard,
  generateJob,
  generateMiddleware,
  generateQueue,
  generateRepository,
  generateRoute,
  generateScheduler,
  generateService,
  generateValidator,
  generateWebSocket,
  generateWorker,
  generatorMap,
  runGenerator,
} from "./generators/index.js";
export { inspectSourceContent, redactInspectSecrets, runInspect } from "./inspect/index.js";
export {
  CLI_PROTOCOL_VERSION,
  createProtocolHandshake,
  formatDoctorJsonReport,
  formatGenerateJsonResult,
  SUPPORTED_GENERATOR_TYPES,
  SUPPORTED_PROGRAMMING_STYLES,
  SUPPORTED_PROTOCOL_VERSIONS,
  type GenerateJsonResponse,
} from "./protocol.js";
export type {
  BuildOptions,
  BuildResult,
  CliCommand,
  CliProtocolCapabilities,
  CliProtocolHandshake,
  DoctorCategory,
  DoctorDiagnostic,
  DoctorDiagnosticStatus,
  DoctorReport,
  GeneratedFile,
  GenerateOptions,
  GenerateResult,
  GeneratorType,
  InspectDiagnostic,
  InspectDiagnosticSeverity,
  InspectedComponent,
  InspectedComponentKind,
  InspectedFeature,
  InspectedRoute,
  InspectedRouteSourceKind,
  InspectedToken,
  InspectFlagConfig,
  InspectOptions,
  InspectReport,
  ProgrammingStyle,
  ProjectContext,
  RovixProjectConfig,
  StartOptions,
} from "./types.js";
export { findProjectRoot, resolveProjectContext } from "./utils/project-context.js";
