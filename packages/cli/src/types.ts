export type CliCommand =
  "start" | "build" | "generate" | "doctor" | "inspect" | "protocol" | "help" | "version";

export interface RovixProjectConfig {
  readonly buildScripts?: readonly string[] | undefined;
  readonly entry?: string | undefined;
  readonly prodEntry?: string | undefined;
  readonly tsconfig?: string | undefined;
  readonly watchPaths?: readonly string[] | undefined;
}

export interface BuildOptions {
  readonly clean?: boolean | undefined;
  readonly cwd?: string | undefined;
  readonly tsconfig?: string | undefined;
  readonly verbose?: boolean | undefined;
}

export interface BuildResult {
  readonly durationMs: number;
  readonly error?: string | undefined;
  readonly exitCode: number;
  readonly outDir?: string | undefined;
  readonly projectRoot: string;
  readonly success: boolean;
}

export interface InspectFlagConfig {
  readonly host: string;
  readonly mode: "inspect" | "inspect-brk";
  readonly port: number;
}

export interface StartOptions {
  readonly cwd?: string | undefined;
  readonly entry?: string | undefined;
  readonly host?: string | undefined;
  readonly inspect?: InspectFlagConfig | undefined;
  readonly port?: number | undefined;
  readonly prod?: boolean | undefined;
  readonly tsconfig?: string | undefined;
  readonly watch?: boolean | undefined;
}

export type GeneratorType =
  | "controller"
  | "route"
  | "service"
  | "repository"
  | "middleware"
  | "guard"
  | "validator"
  | "feature"
  | "job"
  | "worker"
  | "queue"
  | "scheduler"
  | "websocket";

export type ProgrammingStyle = "functional" | "class";

export interface GenerateOptions {
  readonly directory?: string | undefined;
  readonly dryRun?: boolean | undefined;
  readonly name: string;
  readonly overwrite?: boolean | undefined;
  readonly packageScope?: "@rovixjs" | "@rovixjs-internal" | undefined;
  readonly projectRoot: string;
  readonly style?: ProgrammingStyle | undefined;
  readonly type: GeneratorType;
}

export interface GeneratedFile {
  readonly content: string;
  readonly path: string;
}

export interface GenerateResult {
  readonly error?: string | undefined;
  readonly files: readonly GeneratedFile[];
  readonly skippedFiles: readonly string[];
  readonly success: boolean;
  readonly writtenFiles: readonly string[];
}

export type DoctorDiagnosticStatus = "pass" | "warn" | "error" | "info";

export type DoctorCategory = "project" | "dependencies" | "configuration" | "structure" | "runtime";

export interface DoctorDiagnostic {
  readonly category: DoctorCategory;
  readonly file?: string | undefined;
  readonly message: string;
  readonly remediation?: string | undefined;
  readonly status: DoctorDiagnosticStatus;
  readonly title: string;
}

export interface DoctorReport {
  readonly diagnostics: readonly DoctorDiagnostic[];
  readonly errorCount: number;
  readonly infoCount: number;
  readonly isHealthy: boolean;
  readonly passCount: number;
  readonly projectRoot: string;
  readonly warnCount: number;
}

export interface ProjectContext {
  readonly hasTypeScript: boolean;
  readonly packageJson: Record<string, unknown>;
  readonly packageJsonPath: string;
  readonly packageScope: "@rovixjs" | "@rovixjs-internal";
  readonly projectRoot: string;
}

export interface CliProtocolCapabilities {
  readonly doctorJson: boolean;
  readonly generateDryRun: boolean;
  readonly generateJson: boolean;
  readonly staticInspect: boolean;
  readonly workspaceTrustSafe: boolean;
}

export interface CliProtocolHandshake {
  readonly capabilities: CliProtocolCapabilities;
  readonly cliVersion: string;
  readonly command: "protocol";
  readonly commands: readonly CliCommand[];
  readonly generators: readonly GeneratorType[];
  readonly protocolVersion: string;
  readonly styles: readonly ProgrammingStyle[];
  readonly supportedProtocolVersions: readonly string[];
}

export type InspectedRouteSourceKind = "router" | "app" | "feature" | "route-class" | "controller";

export interface InspectedRoute {
  readonly column: number;
  readonly controller?: string | undefined;
  readonly feature?: string | undefined;
  readonly file: string;
  readonly fullPath: string;
  readonly handlerName?: string | undefined;
  readonly isDynamic?: boolean | undefined;
  readonly line: number;
  readonly method: string;
  readonly middleware?: readonly string[] | undefined;
  readonly params?: readonly string[] | undefined;
  readonly path: string;
  readonly sourceKind: InspectedRouteSourceKind;
}

export interface InspectedFeature {
  readonly dependencies: readonly string[];
  readonly exports: readonly string[];
  readonly file: string;
  readonly global: boolean;
  readonly line: number;
  readonly name: string;
  readonly variableName: string;
}

export interface InspectedToken {
  readonly file: string;
  readonly line: number;
  readonly tokenName: string;
  readonly variableName: string;
}

export type InspectedComponentKind = GeneratorType;

export interface InspectedComponent {
  readonly file: string;
  readonly injectTokens: readonly string[];
  readonly kind: InspectedComponentKind;
  readonly line: number;
  readonly name: string;
  readonly style: ProgrammingStyle;
}

export type InspectDiagnosticSeverity = "error" | "warn" | "info";

export interface InspectDiagnostic {
  readonly code: string;
  readonly column: number;
  readonly file: string;
  readonly line: number;
  readonly message: string;
  readonly remediation?: string | undefined;
  readonly severity: InspectDiagnosticSeverity;
}

export interface InspectOptions {
  readonly cwd?: string | undefined;
  readonly includeTests?: boolean | undefined;
  readonly maxFiles?: number | undefined;
}

export interface InspectReport {
  readonly cliVersion: string;
  readonly command: "inspect";
  readonly components: readonly InspectedComponent[];
  readonly diagnostics: readonly InspectDiagnostic[];
  readonly elapsedMs: number;
  readonly features: readonly InspectedFeature[];
  readonly hasTypeScript: boolean;
  readonly packageScope: "@rovixjs" | "@rovixjs-internal";
  readonly projectRoot: string;
  readonly protocolVersion: string;
  readonly routes: readonly InspectedRoute[];
  readonly rovixPackages: readonly string[];
  readonly scannedFiles: number;
  readonly skippedFiles: number;
  readonly tokens: readonly InspectedToken[];
  readonly truncated: boolean;
}
