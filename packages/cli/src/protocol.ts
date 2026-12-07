import { getCliVersion } from "./commands/version.js";

import type {
  CliProtocolHandshake,
  DoctorReport,
  GenerateOptions,
  GenerateResult,
  GeneratorType,
  ProgrammingStyle,
} from "./types.js";

export const CLI_PROTOCOL_VERSION = "1.0.0" as const;

export const SUPPORTED_PROTOCOL_VERSIONS = ["1.0.0"] as const;

export const SUPPORTED_GENERATOR_TYPES: readonly GeneratorType[] = [
  "controller",
  "route",
  "service",
  "repository",
  "middleware",
  "guard",
  "validator",
  "feature",
  "job",
  "worker",
  "queue",
  "scheduler",
  "websocket",
];

export const SUPPORTED_PROGRAMMING_STYLES: readonly ProgrammingStyle[] = ["functional", "class"];

export async function createProtocolHandshake(): Promise<CliProtocolHandshake> {
  const cliVersion = await getCliVersion();
  return {
    capabilities: {
      doctorJson: true,
      generateDryRun: true,
      generateJson: true,
      staticInspect: true,
      workspaceTrustSafe: true,
    },
    cliVersion,
    command: "protocol",
    commands: ["start", "build", "generate", "doctor", "inspect", "protocol", "help", "version"],
    generators: SUPPORTED_GENERATOR_TYPES,
    protocolVersion: CLI_PROTOCOL_VERSION,
    styles: SUPPORTED_PROGRAMMING_STYLES,
    supportedProtocolVersions: SUPPORTED_PROTOCOL_VERSIONS,
  };
}

export async function formatDoctorJsonReport(report: DoctorReport): Promise<
  DoctorReport & {
    readonly cliVersion: string;
    readonly command: "doctor";
    readonly protocolVersion: string;
  }
> {
  const cliVersion = await getCliVersion();
  return {
    cliVersion,
    command: "doctor",
    protocolVersion: CLI_PROTOCOL_VERSION,
    ...report,
  };
}

export interface GenerateJsonResponse {
  readonly cliVersion: string;
  readonly command: "generate";
  readonly dryRun: boolean;
  readonly error?: string | undefined;
  readonly files: GenerateResult["files"];
  readonly name: string;
  readonly packageScope: "@rovixjs" | "@rovixjs-internal";
  readonly projectRoot: string;
  readonly protocolVersion: string;
  readonly skippedFiles: GenerateResult["skippedFiles"];
  readonly style?: ProgrammingStyle | undefined;
  readonly success: boolean;
  readonly type: GeneratorType;
  readonly writtenFiles: GenerateResult["writtenFiles"];
}

export async function formatGenerateJsonResult(
  options: GenerateOptions,
  result: GenerateResult,
): Promise<GenerateJsonResponse> {
  const cliVersion = await getCliVersion();
  return {
    cliVersion,
    command: "generate",
    dryRun: options.dryRun ?? false,
    error: result.error,
    files: result.files,
    name: options.name,
    packageScope: options.packageScope ?? "@rovixjs",
    projectRoot: options.projectRoot,
    protocolVersion: CLI_PROTOCOL_VERSION,
    skippedFiles: result.skippedFiles,
    style: options.style,
    success: result.success,
    type: options.type,
    writtenFiles: result.writtenFiles,
  };
}
