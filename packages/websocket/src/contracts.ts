import type {
  ApplicationContainer,
  ClassConstructor,
  CoreLogger,
  ProviderToken,
  RequestScopeContainer,
} from "@rovixjs/core";
import type { HttpRequestHeaderValue } from "@rovixjs/http";

export const WS_CLOSE_CODES = Object.freeze({
  GOING_AWAY: 1001,
  INTERNAL_ERROR: 1011,
  INVALID_PAYLOAD: 1007,
  MESSAGE_TOO_BIG: 1009,
  NORMAL: 1000,
  NO_STATUS_RECEIVED: 1005,
  POLICY_VIOLATION: 1008,
  PROTOCOL_ERROR: 1002,
  TRY_AGAIN_LATER: 1013,
  UNSUPPORTED_DATA: 1003,
});

export type WebSocketMessageKind = "text" | "binary";
export type WebSocketMessageData = string | Uint8Array;
export type WebSocketConnectionState = "connecting" | "open" | "closing" | "closed";
export type WebSocketBackpressurePolicy = "close-slow" | "drop" | "wait";

export interface WebSocketCloseInfo {
  readonly code: number;
  readonly reason: string;
  readonly wasClean: boolean;
}

export interface WebSocketStandardSchemaV1<TInput = unknown, TOutput = TInput> {
  readonly "~standard": {
    readonly validate: (value: unknown) =>
      | Promise<
          | { readonly value: TOutput }
          | {
              readonly issues: readonly {
                readonly message: string;
                readonly path?: readonly (string | number | symbol | { readonly key: unknown })[];
              }[];
            }
        >
      | { readonly value: TOutput }
      | {
          readonly issues: readonly {
            readonly message: string;
            readonly path?: readonly (string | number | symbol | { readonly key: unknown })[];
          }[];
        };
    readonly vendor: string;
    readonly version: 1;
  };
}

export type WebSocketMessageValidatorFn<TOutput = unknown, TPrincipal = unknown> = {
  bivarianceHack(
    raw: WebSocketMessageData,
    context: WebSocketContext<TPrincipal>,
  ): Promise<TOutput> | TOutput;
}["bivarianceHack"];

export type WebSocketMessageValidator<TOutput = unknown, TPrincipal = unknown> =
  WebSocketStandardSchemaV1<unknown, TOutput> | WebSocketMessageValidatorFn<TOutput, TPrincipal>;

export interface WebSocketUpgradeRequest {
  readonly headers: Readonly<Record<string, HttpRequestHeaderValue>>;
  readonly method: string;
  readonly origin: string | undefined;
  readonly path: string;
  readonly protocols: readonly string[];
  readonly query: Readonly<Record<string, string | readonly string[]>>;
  readonly queryString: string;
  readonly raw?: unknown;
  readonly remoteAddress: string | undefined;
  readonly signal: AbortSignal;
  readonly url: string;
}

export interface WebSocketAcceptOptions {
  readonly maxBufferedBytes?: number | undefined;
  readonly maxPayloadBytes?: number | undefined;
  readonly protocol?: string | undefined;
}

export interface WebSocketAdapterSocket {
  readonly bufferedBytes: number;
  readonly id: string;
  readonly protocol: string | undefined;
  readonly state: WebSocketConnectionState;
  close(code?: number, reason?: string): Promise<void>;
  onClose(listener: (code: number, reason: string, wasClean: boolean) => void): void;
  onError(listener: (error: unknown) => void): void;
  onMessage(listener: (data: WebSocketMessageData, kind: WebSocketMessageKind) => void): void;
  onPong(listener: (data: Uint8Array) => void): void;
  ping(data?: Uint8Array): Promise<boolean>;
  send(data: WebSocketMessageData): Promise<boolean>;
  terminate(): void;
}

export type WebSocketUpgradeHandler = (
  request: WebSocketUpgradeRequest,
  accept: (options?: WebSocketAcceptOptions) => Promise<WebSocketAdapterSocket>,
  reject: (
    statusCode: number,
    message: string,
    headers?: Readonly<Record<string, string>>,
  ) => Promise<void>,
) => Promise<void> | void;

export interface WebSocketAdapter {
  readonly name: string;
  attach(server: unknown, onUpgrade: WebSocketUpgradeHandler): () => void;
  close?(signal?: AbortSignal): Promise<void>;
}

export interface WebSocketConnection<
  TPrincipal = unknown,
  TParams extends Readonly<Record<string, string | undefined>> = Readonly<
    Record<string, string | undefined>
  >,
> {
  readonly bufferedBytes: number;
  readonly connectedAtMs: number;
  readonly headers: Readonly<Record<string, HttpRequestHeaderValue>>;
  readonly id: string;
  readonly origin: string | undefined;
  readonly params: TParams;
  readonly path: string;
  readonly principal: TPrincipal | undefined;
  readonly protocol: string | undefined;
  readonly query: Readonly<Record<string, string | readonly string[]>>;
  readonly remoteAddress: string | undefined;
  readonly rooms: ReadonlySet<string>;
  readonly signal: AbortSignal;
  readonly state: WebSocketConnectionState;

  close(code?: number, reason?: string): Promise<void>;
  getState(key: string): unknown;
  join(room: string): void;
  leave(room: string): void;
  ping(data?: Uint8Array): Promise<boolean>;
  send(data: WebSocketMessageData): Promise<boolean>;
  sendJson(value: unknown): Promise<boolean>;
  setState(key: string, value: unknown): void;
  terminate(): void;
}

export interface WebSocketContext<
  TPrincipal = unknown,
  TParams extends Readonly<Record<string, string | undefined>> = Readonly<
    Record<string, string | undefined>
  >,
> {
  readonly connection: WebSocketConnection<TPrincipal, TParams>;
  readonly container: RequestScopeContainer | ApplicationContainer | undefined;
  readonly headers: Readonly<Record<string, HttpRequestHeaderValue>>;
  readonly id: string;
  readonly params: TParams;
  readonly path: string;
  readonly principal: TPrincipal | undefined;
  readonly query: Readonly<Record<string, string | readonly string[]>>;
  readonly signal: AbortSignal;

  broadcast(
    room: string,
    data: WebSocketMessageData,
    options?: { readonly excludeSelf?: boolean | undefined },
  ): Promise<number>;
  close(code?: number, reason?: string): Promise<void>;
  get<TValue>(token: ProviderToken<TValue>): TValue;
  join(room: string): void;
  leave(room: string): void;
  send(data: WebSocketMessageData): Promise<boolean>;
  sendJson(value: unknown): Promise<boolean>;
}

export interface WebSocketMessageContext<
  TMessage = WebSocketMessageData,
  TPrincipal = unknown,
  TParams extends Readonly<Record<string, string | undefined>> = Readonly<
    Record<string, string | undefined>
  >,
> extends WebSocketContext<TPrincipal, TParams> {
  readonly data: TMessage;
  readonly isBinary: boolean;
  readonly kind: WebSocketMessageKind;
  readonly raw: WebSocketMessageData;

  json(): unknown;
}

export interface WebSocketMessageRateLimit {
  readonly maxMessages: number;
  readonly windowMs: number;
}

export type WebSocketOriginMatcher =
  | readonly (string | RegExp)[]
  | ((origin: string | undefined, request: WebSocketUpgradeRequest) => Promise<boolean> | boolean);

export interface WebSocketSecurityOptions<TPrincipal = unknown> {
  readonly allowedOrigins?: WebSocketOriginMatcher | undefined;
  readonly allowMissingOrigin?: boolean | undefined;
  authenticate?(
    request: WebSocketUpgradeRequest,
    container?: ApplicationContainer,
  ): Promise<TPrincipal | undefined> | TPrincipal | undefined;
  authorize?(
    request: WebSocketUpgradeRequest,
    principal: TPrincipal | undefined,
    container?: ApplicationContainer,
  ): Promise<boolean> | boolean;
  readonly backpressurePolicy?: WebSocketBackpressurePolicy | undefined;
  connectionKey?(request: WebSocketUpgradeRequest, principal: TPrincipal | undefined): string;
  readonly heartbeatIntervalMs?: number | undefined;
  readonly heartbeatTimeoutMs?: number | undefined;
  readonly idleTimeoutMs?: number | undefined;
  readonly maxBufferedBytes?: number | undefined;
  readonly maxConnections?: number | undefined;
  readonly maxConnectionsPerKey?: number | undefined;
  readonly maxPayloadBytes?: number | undefined;
  readonly messageRateLimit?: WebSocketMessageRateLimit | undefined;
  readonly redactFields?: readonly string[] | undefined;
  readonly requireAuth?: boolean | undefined;
  readonly requireOrigin?: boolean | undefined;
  readonly upgradeTimeoutMs?: number | undefined;
}

export interface WebSocketHandlerOptions<
  TMessage = WebSocketMessageData,
  TPrincipal = unknown,
  TParams extends Readonly<Record<string, string | undefined>> = Readonly<
    Record<string, string | undefined>
  >,
> extends WebSocketSecurityOptions<TPrincipal> {
  readonly path?: string | undefined;
  readonly protocols?: readonly string[] | undefined;
  selectProtocol?(
    protocols: readonly string[],
    request: WebSocketUpgradeRequest,
  ): string | undefined;
  readonly validateMessage?: WebSocketMessageValidator<TMessage, TPrincipal> | undefined;

  onClose?(
    context: WebSocketContext<TPrincipal, TParams>,
    info: WebSocketCloseInfo,
  ): Promise<void> | void;
  onConnect?(context: WebSocketContext<TPrincipal, TParams>): Promise<void> | void;
  onError?(context: WebSocketContext<TPrincipal, TParams>, error: unknown): Promise<void> | void;
  onMessage?(context: WebSocketMessageContext<TMessage, TPrincipal, TParams>): Promise<void> | void;
}

export interface WebSocketHandlerDefinition<
  TMessage = WebSocketMessageData,
  TPrincipal = unknown,
  TParams extends Readonly<Record<string, string | undefined>> = Readonly<
    Record<string, string | undefined>
  >,
> extends WebSocketHandlerOptions<TMessage, TPrincipal, TParams> {
  readonly kind: "functional";
}

export interface WebSocketHandlerInstance<
  TMessage = WebSocketMessageData,
  TPrincipal = unknown,
  TParams extends Readonly<Record<string, string | undefined>> = Readonly<
    Record<string, string | undefined>
  >,
> {
  onClose?(
    context: WebSocketContext<TPrincipal, TParams>,
    info: WebSocketCloseInfo,
  ): Promise<void> | void;
  onConnect?(context: WebSocketContext<TPrincipal, TParams>): Promise<void> | void;
  onError?(context: WebSocketContext<TPrincipal, TParams>, error: unknown): Promise<void> | void;
  onMessage?(context: WebSocketMessageContext<TMessage, TPrincipal, TParams>): Promise<void> | void;
}

export interface WebSocketHandlerClass<
  TMessage = WebSocketMessageData,
  TPrincipal = unknown,
  TParams extends Readonly<Record<string, string | undefined>> = Readonly<
    Record<string, string | undefined>
  >,
> extends ClassConstructor<WebSocketHandlerInstance<TMessage, TPrincipal, TParams>> {
  readonly inject?: readonly ProviderToken[] | undefined;
  readonly options?:
    | Omit<
        WebSocketHandlerOptions<TMessage, TPrincipal, TParams>,
        "onClose" | "onConnect" | "onError" | "onMessage"
      >
    | undefined;
  readonly path?: string | undefined;
}

export interface WebSocketClassDefinition<
  TMessage = WebSocketMessageData,
  TPrincipal = unknown,
  TParams extends Readonly<Record<string, string | undefined>> = Readonly<
    Record<string, string | undefined>
  >,
> {
  readonly handlerClass: WebSocketHandlerClass<TMessage, TPrincipal, TParams>;
  readonly kind: "class";
  readonly options: Omit<
    WebSocketHandlerOptions<TMessage, TPrincipal, TParams>,
    "onClose" | "onConnect" | "onError" | "onMessage"
  >;
  readonly path?: string | undefined;
  readonly scope: "singleton" | "request";
}

export type AnyWebSocketHandler =
  | WebSocketHandlerDefinition<unknown>
  | WebSocketClassDefinition<unknown>
  | WebSocketHandlerClass<unknown>;

export interface WebSocketRouteEntry {
  readonly handler: AnyWebSocketHandler;
  readonly path: string;
}

export interface WebSocketTelemetryHooks {
  onBackpressure?(route: string, policy: WebSocketBackpressurePolicy): void;
  onConnectionAccepted?(route: string): void;
  onConnectionClosed?(route: string, durationMs: number, code: number, abnormal: boolean): void;
  onConnectionRejected?(route: string, reason: string): void;
  onMessageFailed?(route: string, reason: string): void;
  onMessageReceived?(route: string, kind: WebSocketMessageKind, bytes: number): void;
  onMessageSent?(route: string, kind: WebSocketMessageKind, bytes: number): void;
}

export interface WebSocketBrokerMessage {
  readonly channel: string;
  readonly data: unknown;
  readonly event: string;
  readonly originInstanceId?: string | undefined;
  readonly timestampMs: number;
}

export interface WebSocketBroker {
  readonly isDistributed: boolean;
  readonly name: string;
  close?(): Promise<void>;
  publish(channel: string, event: string, data: unknown): Promise<void>;
  subscribe(
    channel: string,
    listener: (message: WebSocketBrokerMessage) => void,
  ): Promise<() => Promise<void> | void>;
}

export interface WebSocketGatewayStats {
  readonly activeConnections: number;
  readonly closed: boolean;
  readonly routesCount: number;
  readonly totalAccepted: number;
  readonly totalBackpressureEvents: number;
  readonly totalMessageFailures: number;
  readonly totalMessagesReceived: number;
  readonly totalMessagesSent: number;
  readonly totalRejected: number;
}

export interface WebSocketGatewayOptions extends WebSocketSecurityOptions {
  readonly adapter?: WebSocketAdapter | undefined;
  readonly broker?: WebSocketBroker | undefined;
  readonly clock?: (() => number) | undefined;
  readonly container?: ApplicationContainer | undefined;
  readonly logger?: CoreLogger | undefined;
  readonly name?: string | undefined;
  readonly routes?: readonly WebSocketRouteEntry[] | undefined;
  readonly shutdownTimeoutMs?: number | undefined;
  readonly telemetry?: WebSocketTelemetryHooks | undefined;
}
