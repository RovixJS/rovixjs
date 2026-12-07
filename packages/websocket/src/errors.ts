export class WebSocketError extends Error {
  readonly closeCode: number;
  readonly code: string;
  readonly statusCode: number;

  constructor(
    code: string,
    message: string,
    options?: {
      readonly cause?: unknown;
      readonly closeCode?: number | undefined;
      readonly statusCode?: number | undefined;
    },
  ) {
    super(message, options?.cause === undefined ? undefined : { cause: options.cause });
    this.name = new.target.name;
    this.code = code;
    this.statusCode = options?.statusCode ?? 400;
    this.closeCode = options?.closeCode ?? 1008;
  }
}

export class WebSocketConfigurationError extends WebSocketError {
  constructor(message: string, cause?: unknown) {
    super("ROVIX_WS_CONFIGURATION_INVALID", message, {
      cause,
      closeCode: 1011,
      statusCode: 500,
    });
  }
}

export class WebSocketUpgradeError extends WebSocketError {
  constructor(message: string, statusCode = 400, cause?: unknown) {
    super("ROVIX_WS_UPGRADE_FAILED", message, {
      cause,
      closeCode: 1008,
      statusCode,
    });
  }
}

export class WebSocketProtocolError extends WebSocketError {
  constructor(message: string, closeCode = 1002, cause?: unknown) {
    super("ROVIX_WS_PROTOCOL_ERROR", message, {
      cause,
      closeCode,
      statusCode: 400,
    });
  }
}

export class WebSocketConnectionLimitError extends WebSocketError {
  constructor(message: string, statusCode = 429) {
    super("ROVIX_WS_CONNECTION_LIMIT", message, {
      closeCode: 1013,
      statusCode,
    });
  }
}

export class WebSocketBackpressureError extends WebSocketError {
  constructor(message: string, closeCode = 1008) {
    super("ROVIX_WS_BACKPRESSURE", message, {
      closeCode,
      statusCode: 503,
    });
  }
}

export class WebSocketValidationError extends WebSocketError {
  readonly issues: readonly { readonly message: string; readonly path?: readonly string[] }[];

  constructor(
    message: string,
    issues: readonly { readonly message: string; readonly path?: readonly string[] }[] = [],
  ) {
    super("ROVIX_WS_VALIDATION_FAILED", message, {
      closeCode: 1007,
      statusCode: 400,
    });
    this.issues = Object.freeze(issues);
  }
}
