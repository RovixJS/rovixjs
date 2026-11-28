export type CliCommand = "generate" | "doctor" | "help" | "version";

export type GeneratorType =
  | "controller"
  | "route"
  | "service"
  | "repository"
  | "middleware"
  | "guard"
  | "validator"
  | "feature";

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
