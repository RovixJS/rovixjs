import type { CoreLogger } from "@rovixjs-internal/core";
import type { HttpRequest } from "@rovixjs-internal/http";

export type LogLevel = "trace" | "debug" | "info" | "warn" | "error" | "fatal" | "silent";

export type LogBindings = Readonly<Record<string, unknown>>;

export type LogSerializer = (value: unknown) => unknown;

export interface LogFn {
  (message: string, ...args: readonly unknown[]): void;
  (object: Record<string, unknown> | object, message?: string, ...args: readonly unknown[]): void;
}

export interface RedactionOptions {
  readonly censor?: string | ((value: unknown, path: readonly string[]) => unknown) | undefined;
  readonly paths?: readonly string[] | undefined;
  readonly remove?: boolean | undefined;
}

export interface PrettyOptions {
  readonly colorize?: boolean | undefined;
  readonly errorLikeObjectKeys?: readonly string[] | undefined;
  readonly hideObject?: boolean | undefined;
  readonly ignore?: string | undefined;
  readonly minimumLevel?: LogLevel | undefined;
  readonly singleLine?: boolean | undefined;
  readonly sync?: boolean | undefined;
  readonly translateTime?: boolean | string | undefined;
}

export interface ChildLoggerOptions {
  readonly level?: LogLevel | undefined;
  readonly redact?: readonly string[] | RedactionOptions | undefined;
  readonly serializers?: Readonly<Record<string, LogSerializer>> | undefined;
}

export interface Logger {
  readonly level: LogLevel;
  readonly raw: unknown;
  trace: LogFn;
  debug: LogFn;
  info: LogFn;
  warn: LogFn;
  error: LogFn;
  fatal: LogFn;
  child(bindings: LogBindings, options?: ChildLoggerOptions): Logger;
  flush(): Promise<void>;
  asCoreLogger(): CoreLogger;
}

export interface LoggerOptions {
  readonly base?: LogBindings | null | undefined;
  readonly destination?: unknown;
  readonly enabled?: boolean | undefined;
  readonly formatters?: Readonly<Record<string, unknown>> | undefined;
  readonly level?: LogLevel | undefined;
  readonly messageKey?: string | undefined;
  readonly name?: string | undefined;
  readonly pinoInstance?: unknown;
  readonly pretty?: boolean | PrettyOptions | undefined;
  readonly redact?: readonly string[] | RedactionOptions | undefined;
  readonly serializers?: Readonly<Record<string, LogSerializer>> | undefined;
  readonly timestamp?: boolean | (() => string) | undefined;
}

export interface RequestLoggerOptions {
  readonly customErrorMessage?:
    ((context: unknown, error: unknown, durationMs: number) => string) | undefined;
  readonly customLogLevel?:
    ((context: unknown, durationMs: number, error?: unknown) => LogLevel) | undefined;
  readonly customProps?:
    ((context: unknown, error?: unknown) => Record<string, unknown>) | undefined;
  readonly customSuccessMessage?: ((context: unknown, durationMs: number) => string) | undefined;
  readonly generateRequestId?: ((request: HttpRequest) => string) | undefined;
  readonly headerName?: string | undefined;
  readonly includeResponseHeaders?: boolean | undefined;
  readonly logger?: Logger | undefined;
}

export interface LoggingFeatureOptions {
  readonly global?: boolean | undefined;
  readonly logger?: Logger | undefined;
  readonly name?: string | undefined;
  readonly options?: LoggerOptions | undefined;
}
