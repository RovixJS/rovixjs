import { createRequire } from "node:module";

import {
  type ChildLoggerOptions,
  type LogBindings,
  type LogFn,
  type LogLevel,
  type Logger,
  type LoggerOptions,
  type PrettyOptions,
} from "./contracts.js";
import {
  redactSecrets,
  resolveRedaction,
  sanitizeLogValue,
  type ResolvedRedaction,
} from "./redact.js";
import { frameworkErrorSerializer, requestSerializer, responseSerializer } from "./serializers.js";

import type { CoreLogger } from "@rovixjs/core";
import type { Logger as PinoLogger, LoggerOptions as PinoOptions } from "pino";

const validLevels = new Set<string>(["trace", "debug", "info", "warn", "error", "fatal", "silent"]);

function isValidLevel(level: unknown): level is LogLevel {
  return typeof level === "string" && validLevels.has(level);
}

function resolveLogLevel(level?: LogLevel): LogLevel {
  if (level !== undefined) {
    if (!isValidLevel(level)) {
      throw new RangeError(
        `Invalid log level: "${String(level)}". Expected one of: trace, debug, info, warn, error, fatal, silent.`,
      );
    }
    return level;
  }

  const envLevel = process.env["LOG_LEVEL"];
  if (isValidLevel(envLevel)) {
    return envLevel;
  }

  return process.env["NODE_ENV"] === "production" ? "info" : "debug";
}

let cachedPino: ((options?: PinoOptions, destination?: unknown) => PinoLogger) | undefined;

function loadPino(): (options?: PinoOptions, destination?: unknown) => PinoLogger {
  if (cachedPino !== undefined) {
    return cachedPino;
  }

  try {
    const req = createRequire(import.meta.url);
    const pinoPkg = req("pino") as {
      default?: (options?: PinoOptions, destination?: unknown) => PinoLogger;
      pino?: (options?: PinoOptions, destination?: unknown) => PinoLogger;
    };
    cachedPino =
      pinoPkg.default ??
      pinoPkg.pino ??
      (pinoPkg as unknown as (options?: PinoOptions, destination?: unknown) => PinoLogger);
    return cachedPino;
  } catch (cause) {
    throw new Error(
      "The 'pino' package is required by @rovixjs/logger-pino but was not found. Please install it using: npm install pino",
      { cause },
    );
  }
}

function isPinoPrettyAvailable(): boolean {
  try {
    const req = createRequire(import.meta.url);
    req.resolve("pino-pretty");
    return true;
  } catch {
    return false;
  }
}

function buildPrettyTransport(pretty: boolean | PrettyOptions): unknown {
  if (!isPinoPrettyAvailable()) {
    return undefined;
  }

  const options: Record<string, unknown> = {
    colorize: true,
    ...(typeof pretty === "object" ? pretty : {}),
  };

  return {
    options,
    target: "pino-pretty",
  };
}

class RovixLogger implements Logger, CoreLogger {
  readonly #raw: PinoLogger;
  readonly #redaction: ResolvedRedaction | undefined;

  constructor(rawLogger: PinoLogger, redaction?: ResolvedRedaction) {
    this.#raw = rawLogger;
    this.#redaction = redaction;
  }

  get level(): LogLevel {
    return this.#raw.level as LogLevel;
  }

  set level(newLevel: LogLevel) {
    if (!isValidLevel(newLevel)) {
      throw new RangeError(
        `Invalid log level: "${String(newLevel)}". Expected one of: trace, debug, info, warn, error, fatal, silent.`,
      );
    }
    this.#raw.level = newLevel;
  }

  get raw(): PinoLogger {
    return this.#raw;
  }

  trace: LogFn = (first: unknown, ...args: readonly unknown[]): void => {
    this.#log("trace", first, args);
  };

  debug: LogFn = (first: unknown, ...args: readonly unknown[]): void => {
    this.#log("debug", first, args);
  };

  info: LogFn = (first: unknown, ...args: readonly unknown[]): void => {
    this.#log("info", first, args);
  };

  warn: LogFn = (first: unknown, ...args: readonly unknown[]): void => {
    this.#log("warn", first, args);
  };

  error: LogFn = (first: unknown, ...args: readonly unknown[]): void => {
    this.#log("error", first, args);
  };

  fatal: LogFn = (first: unknown, ...args: readonly unknown[]): void => {
    this.#log("fatal", first, args);
  };

  #log(level: Exclude<LogLevel, "silent">, first: unknown, args: readonly unknown[]): void {
    const sanitizedArgs = args.map((arg) =>
      typeof arg === "string"
        ? redactSecrets(arg)
        : arg instanceof Error || (typeof arg === "object" && arg !== null)
          ? sanitizeLogValue(arg, this.#redaction)
          : arg,
    );

    if (first instanceof Error) {
      const msg =
        typeof args[0] === "string" ? redactSecrets(args[0]) : redactSecrets(first.message);
      const remainingArgs = typeof args[0] === "string" ? sanitizedArgs.slice(1) : sanitizedArgs;
      this.#raw[level]({ err: first }, msg, ...remainingArgs);
      return;
    }

    if (typeof first === "string") {
      this.#raw[level](redactSecrets(first), ...sanitizedArgs);
      return;
    }

    if (typeof first === "object" && first !== null) {
      const safeFirst = sanitizeLogValue(first, this.#redaction);
      if (typeof args[0] === "string") {
        this.#raw[level](safeFirst, redactSecrets(args[0]), ...sanitizedArgs.slice(1));
      } else if (args.length === 0) {
        this.#raw[level](safeFirst);
      } else {
        this.#raw[level](safeFirst, redactSecrets(String(args[0])), ...sanitizedArgs.slice(1));
      }
      return;
    }

    this.#raw[level](redactSecrets(String(first)), ...sanitizedArgs);
  }

  child(bindings: LogBindings, options?: ChildLoggerOptions): Logger {
    const childOpts: Record<string, unknown> = {};
    let childRedaction = this.#redaction;

    if (options?.level !== undefined) {
      if (!isValidLevel(options.level)) {
        throw new RangeError(`Invalid child log level: "${String(options.level)}".`);
      }
      childOpts["level"] = options.level;
    }

    if (options?.serializers !== undefined) {
      childOpts["serializers"] = options.serializers;
    }

    if (options?.redact !== undefined) {
      childRedaction = resolveRedaction(options.redact);
      childOpts["redact"] = {
        censor: childRedaction.censor,
        paths: [...childRedaction.paths],
        remove: childRedaction.remove,
      };
    }

    const sanitizedBindings = sanitizeLogValue(bindings, childRedaction) as LogBindings;
    const childRaw = this.#raw.child(sanitizedBindings, childOpts);
    return new RovixLogger(childRaw, childRedaction);
  }

  flush(): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      try {
        if (typeof this.#raw.flush === "function") {
          this.#raw.flush((err?: Error) => {
            if (err instanceof Error) {
              reject(err);
            } else {
              resolve();
            }
          });
        } else {
          resolve();
        }
      } catch (cause) {
        reject(cause instanceof Error ? cause : new Error(String(cause)));
      }
    });
  }

  asCoreLogger(): CoreLogger {
    return this;
  }
}

export function createLogger(options: LoggerOptions = {}): Logger {
  if (options.pinoInstance !== undefined && options.pinoInstance !== null) {
    return new RovixLogger(options.pinoInstance as PinoLogger);
  }

  const pinoFactory = loadPino();
  const level = resolveLogLevel(options.level);
  const redaction = resolveRedaction(options.redact);

  const serializers: Record<string, (val: unknown) => unknown> = {
    err: frameworkErrorSerializer,
    req: requestSerializer,
    res: responseSerializer,
    ...(options.serializers ?? {}),
  };

  const pinoOptions: PinoOptions = {
    level,
    redact: {
      censor: redaction.censor as unknown as string,
      paths: [...redaction.paths],
      remove: redaction.remove,
    },
    serializers,
  };

  if (options.base !== undefined) {
    pinoOptions.base = options.base;
  }
  if (options.name !== undefined) {
    pinoOptions.name = options.name;
  }
  if (options.messageKey !== undefined) {
    pinoOptions.messageKey = options.messageKey;
  }
  if (options.enabled !== undefined) {
    pinoOptions.enabled = options.enabled;
  }
  if (options.formatters !== undefined) {
    pinoOptions.formatters = options.formatters;
  }
  if (options.timestamp !== undefined) {
    pinoOptions.timestamp = options.timestamp;
  }

  let rawLogger: PinoLogger;

  if (options.pretty) {
    const transport = buildPrettyTransport(options.pretty);
    if (transport !== undefined) {
      (pinoOptions as Record<string, unknown>)["transport"] = transport;
    }
  }

  if (options.destination !== undefined) {
    rawLogger = pinoFactory(pinoOptions, options.destination);
  } else {
    rawLogger = pinoFactory(pinoOptions);
  }

  return new RovixLogger(rawLogger, redaction);
}
