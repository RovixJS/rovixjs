import {
  WebSocketConfigurationError,
  WebSocketError,
  WebSocketProtocolError,
  WebSocketValidationError,
} from "./errors.js";
import { createNodeWebSocketAdapter } from "./node-adapter.js";
import { redactWebSocketError, safeWebSocketJsonParse } from "./redact.js";

import type {
  AnyWebSocketHandler,
  WebSocketAdapter,
  WebSocketAdapterSocket,
  WebSocketBroker,
  WebSocketClassDefinition,
  WebSocketCloseInfo,
  WebSocketConnection,
  WebSocketContext,
  WebSocketGatewayOptions,
  WebSocketGatewayStats,
  WebSocketHandlerClass,
  WebSocketHandlerDefinition,
  WebSocketHandlerInstance,
  WebSocketHandlerOptions,
  WebSocketMessageContext,
  WebSocketMessageData,
  WebSocketMessageKind,
  WebSocketMessageValidator,
  WebSocketOriginMatcher,
  WebSocketSecurityOptions,
  WebSocketStandardSchemaV1,
  WebSocketTelemetryHooks,
  WebSocketUpgradeRequest,
} from "./contracts.js";
import type {
  ApplicationContainer,
  CoreLogger,
  ProviderToken,
  RequestScopeContainer,
} from "@rovixjs/core";

function isStandardSchema<T = unknown>(
  value: unknown,
): value is WebSocketStandardSchemaV1<unknown, T> {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const std = (value as { readonly "~standard"?: unknown })["~standard"];
  return (
    typeof std === "object" &&
    std !== null &&
    (std as { readonly version?: unknown }).version === 1 &&
    typeof (std as { readonly validate?: unknown }).validate === "function"
  );
}

function isWebSocketHandlerClass(value: unknown): value is WebSocketHandlerClass {
  if (typeof value !== "function") {
    return false;
  }
  const proto = value.prototype as Record<string, unknown> | undefined;
  if (proto === undefined) {
    return false;
  }
  return (
    typeof proto["onConnect"] === "function" ||
    typeof proto["onMessage"] === "function" ||
    typeof proto["onClose"] === "function" ||
    typeof proto["onError"] === "function"
  );
}

function normalizePath(path: string): string {
  if (typeof path !== "string" || path.trim().length === 0) {
    throw new WebSocketConfigurationError("WebSocket route path must be a non-empty string.");
  }
  const trimmed = path.trim();
  if (!trimmed.startsWith("/")) {
    throw new WebSocketConfigurationError(`WebSocket route path "${trimmed}" must start with "/".`);
  }
  if (trimmed.length > 1 && trimmed.endsWith("/")) {
    return trimmed.slice(0, -1);
  }
  return trimmed;
}

interface CompiledRoutePattern {
  readonly handler: AnyWebSocketHandler;
  readonly isWildcard: boolean;
  readonly path: string;
  readonly segments: readonly string[];
  readonly staticCount: number;
}

function compileRoutePattern(path: string, handler: AnyWebSocketHandler): CompiledRoutePattern {
  const normalized = normalizePath(path);
  const segments = normalized === "/" ? [] : normalized.slice(1).split("/");
  let staticCount = 0;
  let isWildcard = false;
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i];
    if (seg === undefined || seg.length === 0) {
      throw new WebSocketConfigurationError(
        `WebSocket route path "${normalized}" contains an empty segment.`,
      );
    }
    if (seg.startsWith("*")) {
      if (i !== segments.length - 1) {
        throw new WebSocketConfigurationError(
          `Wildcard segment "${seg}" must be the final segment in "${normalized}".`,
        );
      }
      isWildcard = true;
    } else if (!seg.startsWith(":")) {
      staticCount += 1;
    }
  }
  return { handler, isWildcard, path: normalized, segments, staticCount };
}

function matchRoutePattern(
  routes: readonly CompiledRoutePattern[],
  requestPath: string,
):
  | {
      readonly params: Readonly<Record<string, string | undefined>>;
      readonly route: CompiledRoutePattern;
    }
  | undefined {
  const normalized =
    requestPath.length > 1 && requestPath.endsWith("/") ? requestPath.slice(0, -1) : requestPath;
  const reqSegments = normalized === "/" ? [] : normalized.slice(1).split("/");

  for (const route of routes) {
    const patternSegs = route.segments;
    if (!route.isWildcard && reqSegments.length !== patternSegs.length) {
      continue;
    }
    if (route.isWildcard && reqSegments.length < patternSegs.length - 1) {
      continue;
    }

    const params = Object.create(null) as Record<string, string | undefined>;
    let matched = true;

    for (let i = 0; i < patternSegs.length; i += 1) {
      const pSeg = patternSegs[i];
      if (pSeg === undefined) {
        matched = false;
        break;
      }
      if (pSeg.startsWith("*")) {
        const key = pSeg.length > 1 ? pSeg.slice(1) : "wildcard";
        params[key] = reqSegments.slice(i).join("/");
        break;
      }
      const rSeg = reqSegments[i];
      if (rSeg === undefined) {
        matched = false;
        break;
      }
      if (pSeg.startsWith(":")) {
        const key = pSeg.slice(1);
        if (key === "__proto__" || key === "constructor" || key === "prototype") {
          matched = false;
          break;
        }
        params[key] = rSeg;
      } else if (pSeg !== rSeg) {
        matched = false;
        break;
      }
    }

    if (matched) {
      return { params: Object.freeze(params), route };
    }
  }

  return undefined;
}

/**
 * Defines a functional WebSocket route handler with typed messages, principals,
 * route parameters, lifecycle callbacks, and security/validation options.
 */
export function defineWebSocketHandler<
  TMessage = WebSocketMessageData,
  TPrincipal = unknown,
  TParams extends Readonly<Record<string, string | undefined>> = Readonly<
    Record<string, string | undefined>
  >,
>(
  options: WebSocketHandlerOptions<TMessage, TPrincipal, TParams> & { readonly path: string },
): WebSocketHandlerDefinition<TMessage, TPrincipal, TParams> & { readonly path: string };
export function defineWebSocketHandler<
  TMessage = WebSocketMessageData,
  TPrincipal = unknown,
  TParams extends Readonly<Record<string, string | undefined>> = Readonly<
    Record<string, string | undefined>
  >,
>(
  options: WebSocketHandlerOptions<TMessage, TPrincipal, TParams>,
): WebSocketHandlerDefinition<TMessage, TPrincipal, TParams>;
export function defineWebSocketHandler<
  TMessage = WebSocketMessageData,
  TPrincipal = unknown,
  TParams extends Readonly<Record<string, string | undefined>> = Readonly<
    Record<string, string | undefined>
  >,
>(
  options: WebSocketHandlerOptions<TMessage, TPrincipal, TParams>,
): WebSocketHandlerDefinition<TMessage, TPrincipal, TParams> {
  return Object.freeze({
    ...options,
    ...(options.path !== undefined ? { path: normalizePath(options.path) } : {}),
    kind: "functional" as const,
  });
}

export interface DefineWebSocketClassOptions<
  TMessage = WebSocketMessageData,
  TPrincipal = unknown,
  TParams extends Readonly<Record<string, string | undefined>> = Readonly<
    Record<string, string | undefined>
  >,
> extends Omit<
  WebSocketHandlerOptions<TMessage, TPrincipal, TParams>,
  "onClose" | "onConnect" | "onError" | "onMessage"
> {
  readonly scope?: "singleton" | "request" | undefined;
}

/**
 * Defines a class-based WebSocket handler supporting RovixJS constructor DI
 * via `static readonly inject = [...]` without decorators or `reflect-metadata`.
 */
export function defineWebSocketClass<
  TMessage = WebSocketMessageData,
  TPrincipal = unknown,
  TParams extends Readonly<Record<string, string | undefined>> = Readonly<
    Record<string, string | undefined>
  >,
>(
  handlerClass: WebSocketHandlerClass<TMessage, TPrincipal, TParams> & { readonly path: string },
  options?: DefineWebSocketClassOptions<TMessage, TPrincipal, TParams>,
): WebSocketClassDefinition<TMessage, TPrincipal, TParams> & { readonly path: string };
export function defineWebSocketClass<
  TMessage = WebSocketMessageData,
  TPrincipal = unknown,
  TParams extends Readonly<Record<string, string | undefined>> = Readonly<
    Record<string, string | undefined>
  >,
>(
  handlerClass: WebSocketHandlerClass<TMessage, TPrincipal, TParams>,
  options: DefineWebSocketClassOptions<TMessage, TPrincipal, TParams> & { readonly path: string },
): WebSocketClassDefinition<TMessage, TPrincipal, TParams> & { readonly path: string };
export function defineWebSocketClass<
  TMessage = WebSocketMessageData,
  TPrincipal = unknown,
  TParams extends Readonly<Record<string, string | undefined>> = Readonly<
    Record<string, string | undefined>
  >,
>(
  handlerClass: WebSocketHandlerClass<TMessage, TPrincipal, TParams>,
  options?: DefineWebSocketClassOptions<TMessage, TPrincipal, TParams>,
): WebSocketClassDefinition<TMessage, TPrincipal, TParams>;
export function defineWebSocketClass<
  TMessage = WebSocketMessageData,
  TPrincipal = unknown,
  TParams extends Readonly<Record<string, string | undefined>> = Readonly<
    Record<string, string | undefined>
  >,
>(
  handlerClass: WebSocketHandlerClass<TMessage, TPrincipal, TParams>,
  options?: DefineWebSocketClassOptions<TMessage, TPrincipal, TParams>,
): WebSocketClassDefinition<TMessage, TPrincipal, TParams> {
  if (!isWebSocketHandlerClass(handlerClass)) {
    throw new WebSocketConfigurationError(
      "WebSocket handler class must implement at least one of onConnect, onMessage, onClose, or onError.",
    );
  }

  const rawPath = options?.path ?? handlerClass.path;
  const mergedOptions = Object.freeze({
    ...handlerClass.options,
    ...options,
  });

  return Object.freeze({
    handlerClass,
    kind: "class" as const,
    options: mergedOptions,
    ...(rawPath !== undefined ? { path: normalizePath(rawPath) } : {}),
    scope: options?.scope ?? "request",
  });
}

function normalizeHandlerEntry(handler: AnyWebSocketHandler): {
  readonly classDef?: WebSocketClassDefinition<unknown>;
  readonly funcDef?: WebSocketHandlerDefinition<unknown>;
  readonly options: WebSocketHandlerOptions<unknown>;
} {
  if (typeof handler === "function") {
    const classDef = defineWebSocketClass(handler);
    return { classDef, options: classDef.options };
  }
  if (handler.kind === "class") {
    return { classDef: handler, options: handler.options };
  }
  return { funcDef: handler, options: handler };
}

async function checkOrigin(
  matcher: WebSocketOriginMatcher | undefined,
  allowMissingOrigin: boolean,
  requireOrigin: boolean,
  request: WebSocketUpgradeRequest,
): Promise<boolean> {
  const origin = request.origin;
  if (origin === undefined || origin.trim().length === 0) {
    if (requireOrigin) {
      return false;
    }
    if (matcher !== undefined && !allowMissingOrigin) {
      return false;
    }
    return true;
  }

  if (matcher === undefined) {
    return true;
  }

  if (typeof matcher === "function") {
    return await matcher(origin, request);
  }

  for (const rule of matcher) {
    if (typeof rule === "string") {
      if (rule === origin) {
        return true;
      }
    } else if (rule.test(origin)) {
      return true;
    }
  }
  return false;
}

async function runWithTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  signal: AbortSignal,
  label: string,
): Promise<T> {
  if (signal.aborted) {
    throw new WebSocketError("ROVIX_WS_ABORTED", `${label} aborted during upgrade.`, {
      statusCode: 499,
    });
  }
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const cleanup = (): void => {
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
    };
    const onAbort = (): void => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(
        new WebSocketError("ROVIX_WS_ABORTED", `${label} aborted during upgrade.`, {
          statusCode: 499,
        }),
      );
    };
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(
        new WebSocketError("ROVIX_WS_UPGRADE_TIMEOUT", `${label} timed out.`, {
          statusCode: 408,
        }),
      );
    }, timeoutMs);
    if (typeof timer.unref === "function") {
      timer.unref();
    }
    signal.addEventListener("abort", onAbort, { once: true });

    promise.then(
      (val) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(val);
      },
      (err: unknown) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err instanceof Error ? err : new Error(String(err)));
      },
    );
  });
}

async function validateMessagePayload<TMessage>(
  validator: WebSocketMessageValidator<TMessage> | undefined,
  raw: WebSocketMessageData,
  context: WebSocketContext,
): Promise<TMessage> {
  if (validator === undefined) {
    return raw as TMessage;
  }

  if (typeof validator === "function") {
    return await validator(raw, context);
  }

  if (isStandardSchema<TMessage>(validator)) {
    let candidate: unknown = raw;
    if (typeof raw === "string") {
      try {
        candidate = safeWebSocketJsonParse(raw);
      } catch (cause) {
        throw new WebSocketValidationError("Message payload is not valid JSON.", [
          {
            message: cause instanceof Error ? cause.message : "Invalid JSON",
          },
        ]);
      }
    }
    const result = await validator["~standard"].validate(candidate);
    if ("issues" in result) {
      const issues = result.issues.map(
        (issue: {
          readonly message: string;
          readonly path?: readonly (string | number | symbol | { readonly key: unknown })[];
        }) => ({
          message: issue.message,
          ...(issue.path !== undefined
            ? {
                path: issue.path.map((seg) =>
                  typeof seg === "object" && "key" in seg ? String(seg.key) : String(seg),
                ),
              }
            : {}),
        }),
      );
      throw new WebSocketValidationError("WebSocket message failed schema validation.", issues);
    }
    return result.value;
  }

  return raw as TMessage;
}

function resolveHandlerInstance(
  classDef: WebSocketClassDefinition<unknown>,
  scopeContainer: RequestScopeContainer | ApplicationContainer | undefined,
): WebSocketHandlerInstance<unknown> {
  const cls = classDef.handlerClass;
  const injectTokens = cls.inject ?? [];
  if (scopeContainer === undefined) {
    if (injectTokens.length > 0) {
      throw new WebSocketConfigurationError(
        `WebSocket class "${cls.name}" declares static inject dependencies but no DI container is attached.`,
      );
    }
    return new cls();
  }
  if (classDef.scope === "singleton" && scopeContainer.has(cls)) {
    return scopeContainer.get(cls);
  }
  const deps = injectTokens.map((token) => scopeContainer.get(token));
  return new cls(...deps);
}

/**
 * Central RovixJS WebSocket Gateway managing route matching, origin & auth security,
 * connection/size limits, payload validation, DI scoping, rooms, heartbeats,
 * backpressure telemetry, and graceful shutdown.
 */
export class WebSocketGateway {
  readonly adapter: WebSocketAdapter;
  readonly broker: WebSocketBroker | undefined;
  readonly name: string;

  readonly #brokerSubscriptions = new Map<string, () => Promise<void> | void>();
  readonly #clock: () => number;
  readonly #connections = new Map<string, WebSocketConnection>();
  readonly #connectionsByKey = new Map<string, number>();
  readonly #container: ApplicationContainer | undefined;
  readonly #defaults: WebSocketSecurityOptions;
  readonly #detachCallbacks: (() => void)[] = [];
  readonly #logger: CoreLogger | undefined;
  readonly #rooms = new Map<string, Set<WebSocketConnection>>();
  readonly #routes: CompiledRoutePattern[] = [];
  readonly #shutdownTimeoutMs: number;
  readonly #telemetry: WebSocketTelemetryHooks | undefined;

  #closed = false;
  #closePromise: Promise<void> | undefined;
  #totalAccepted = 0;
  #totalBackpressureEvents = 0;
  #totalMessageFailures = 0;
  #totalMessagesReceived = 0;
  #totalMessagesSent = 0;
  #totalRejected = 0;

  constructor(options: WebSocketGatewayOptions = {}) {
    this.name = options.name ?? "websocket-gateway";
    this.adapter =
      options.adapter ??
      createNodeWebSocketAdapter({
        backpressurePolicy: options.backpressurePolicy,
        maxBufferedBytes: options.maxBufferedBytes,
        maxPayloadBytes: options.maxPayloadBytes,
      });
    this.broker = options.broker;
    this.#clock = options.clock ?? Date.now;
    this.#container = options.container;
    this.#logger = options.logger;
    this.#shutdownTimeoutMs = Math.max(100, Math.trunc(options.shutdownTimeoutMs ?? 5_000));
    this.#telemetry = options.telemetry;
    this.#defaults = {
      allowedOrigins: options.allowedOrigins,
      allowMissingOrigin: options.allowMissingOrigin,
      ...(options.authenticate !== undefined
        ? { authenticate: options.authenticate.bind(options) }
        : {}),
      ...(options.authorize !== undefined ? { authorize: options.authorize.bind(options) } : {}),
      backpressurePolicy: options.backpressurePolicy,
      ...(options.connectionKey !== undefined
        ? { connectionKey: options.connectionKey.bind(options) }
        : {}),
      heartbeatIntervalMs: options.heartbeatIntervalMs,
      heartbeatTimeoutMs: options.heartbeatTimeoutMs,
      idleTimeoutMs: options.idleTimeoutMs,
      maxBufferedBytes: options.maxBufferedBytes,
      maxConnections: options.maxConnections,
      maxConnectionsPerKey: options.maxConnectionsPerKey,
      maxPayloadBytes: options.maxPayloadBytes,
      messageRateLimit: options.messageRateLimit,
      redactFields: options.redactFields,
      requireAuth: options.requireAuth,
      requireOrigin: options.requireOrigin,
      upgradeTimeoutMs: options.upgradeTimeoutMs,
    };

    if (options.routes !== undefined) {
      for (const entry of options.routes) {
        this.register(entry.path, entry.handler);
      }
    }
  }

  get activeConnections(): number {
    return this.#connections.size;
  }

  get closed(): boolean {
    return this.#closed;
  }

  getConnections(): readonly WebSocketConnection[] {
    return Object.freeze([...this.#connections.values()]);
  }

  getRoomConnections(room: string): readonly WebSocketConnection[] {
    const members = this.#rooms.get(room);
    return members === undefined ? Object.freeze([]) : Object.freeze([...members]);
  }

  getStats(): WebSocketGatewayStats {
    return Object.freeze({
      activeConnections: this.#connections.size,
      closed: this.#closed,
      routesCount: this.#routes.length,
      totalAccepted: this.#totalAccepted,
      totalBackpressureEvents: this.#totalBackpressureEvents,
      totalMessageFailures: this.#totalMessageFailures,
      totalMessagesReceived: this.#totalMessagesReceived,
      totalMessagesSent: this.#totalMessagesSent,
      totalRejected: this.#totalRejected,
    });
  }

  register(path: string, handler: AnyWebSocketHandler): this;
  register(handler: AnyWebSocketHandler & { readonly path: string }): this;
  register(
    pathOrHandler: string | (AnyWebSocketHandler & { readonly path?: string | undefined }),
    maybeHandler?: AnyWebSocketHandler,
  ): this {
    let path: string;
    let handler: AnyWebSocketHandler;

    if (typeof pathOrHandler === "string") {
      if (maybeHandler === undefined) {
        throw new WebSocketConfigurationError(
          `WebSocket route "${pathOrHandler}" requires a handler.`,
        );
      }
      path = pathOrHandler;
      handler = maybeHandler;
    } else {
      const normalized = normalizeHandlerEntry(pathOrHandler);
      const extractedPath = normalized.classDef?.path ?? normalized.funcDef?.path;
      if (extractedPath === undefined) {
        throw new WebSocketConfigurationError(
          "WebSocket handler registered without a path must specify `path` or use register(path, handler).",
        );
      }
      path = extractedPath;
      handler = pathOrHandler;
    }

    const compiled = compileRoutePattern(path, handler);
    if (this.#routes.some((existing) => existing.path === compiled.path)) {
      throw new WebSocketConfigurationError(
        `Duplicate WebSocket route registered for path "${compiled.path}".`,
      );
    }

    this.#routes.push(compiled);
    this.#routes.sort((a, b) => {
      if (a.isWildcard !== b.isWildcard) {
        return a.isWildcard ? 1 : -1;
      }
      if (a.staticCount !== b.staticCount) {
        return b.staticCount - a.staticCount;
      }
      return b.segments.length - a.segments.length;
    });
    return this;
  }

  attach(server: unknown): () => void {
    if (this.#closed) {
      throw new WebSocketConfigurationError(`WebSocketGateway "${this.name}" is closed.`);
    }

    const detachUpgrade = this.adapter.attach(server, (req, accept, reject) =>
      this.#handleUpgrade(req, accept, reject),
    );

    let detachBeforeClose: (() => void) | undefined;
    if (server !== null && typeof server === "object") {
      const candidate = server as {
        readonly onBeforeClose?:
          ((hook: (signal?: AbortSignal) => Promise<void> | void) => () => void) | undefined;
        readonly server?: {
          readonly onBeforeClose?:
            ((hook: (signal?: AbortSignal) => Promise<void> | void) => () => void) | undefined;
        };
      };
      if (typeof candidate.onBeforeClose === "function") {
        detachBeforeClose = candidate.onBeforeClose((signal) =>
          this.close(1001, "Server shutting down", signal),
        );
      } else if (
        candidate.server !== undefined &&
        typeof candidate.server.onBeforeClose === "function"
      ) {
        detachBeforeClose = candidate.server.onBeforeClose((signal) =>
          this.close(1001, "Server shutting down", signal),
        );
      }
    }

    const detachAll = (): void => {
      detachUpgrade();
      detachBeforeClose?.();
    };
    this.#detachCallbacks.push(detachAll);
    return detachAll;
  }

  async broadcast(
    room: string,
    data: WebSocketMessageData,
    options?: {
      readonly excludeConnectionId?: string | undefined;
      readonly publishToBroker?: boolean | undefined;
    },
  ): Promise<number> {
    const delivered = await this.#deliverLocalRoom(room, data, options?.excludeConnectionId);

    if (options?.publishToBroker === true && this.broker !== undefined) {
      await this.broker.publish(room, "ws.broadcast", { data });
    }
    return delivered;
  }

  async #deliverLocalRoom(
    room: string,
    data: WebSocketMessageData,
    excludeConnectionId?: string,
  ): Promise<number> {
    const members = this.#rooms.get(room);
    if (members === undefined || members.size === 0) {
      return 0;
    }
    let delivered = 0;
    const writes: Promise<void>[] = [];
    for (const conn of [...members]) {
      if (excludeConnectionId !== undefined && conn.id === excludeConnectionId) {
        continue;
      }
      if (conn.state !== "open") {
        continue;
      }
      writes.push(
        conn.send(data).then((ok) => {
          if (ok) {
            delivered += 1;
          }
        }),
      );
    }
    await Promise.allSettled(writes);
    return delivered;
  }

  async broadcastAll(
    data: WebSocketMessageData,
    options?: { readonly excludeConnectionId?: string | undefined },
  ): Promise<number> {
    let delivered = 0;
    const writes: Promise<void>[] = [];
    for (const conn of [...this.#connections.values()]) {
      if (options?.excludeConnectionId !== undefined && conn.id === options.excludeConnectionId) {
        continue;
      }
      if (conn.state !== "open") {
        continue;
      }
      writes.push(
        conn.send(data).then((ok) => {
          if (ok) {
            delivered += 1;
          }
        }),
      );
    }
    await Promise.allSettled(writes);
    return delivered;
  }

  close(code = 1001, reason = "Server shutting down", signal?: AbortSignal): Promise<void> {
    if (this.#closePromise !== undefined) {
      return this.#closePromise;
    }
    if (this.#closed) {
      return Promise.resolve();
    }
    this.#closed = true;
    this.#closePromise = this.#runClose(code, reason, signal);
    return this.#closePromise;
  }

  async #runClose(code: number, reason: string, signal?: AbortSignal): Promise<void> {
    while (this.#detachCallbacks.length > 0) {
      const detach = this.#detachCallbacks.pop();
      try {
        detach?.();
      } catch {
        // Ignore detach errors
      }
    }

    const closing = [...this.#connections.values()].map((conn) => conn.close(code, reason));
    const drainPromise = Promise.allSettled(closing);

    await Promise.race([
      drainPromise,
      new Promise<void>((resolve) => {
        if (signal?.aborted) {
          resolve();
          return;
        }
        const onAbort = (): void => {
          clearTimeout(timer);
          resolve();
        };
        const timer = setTimeout(() => {
          signal?.removeEventListener("abort", onAbort);
          resolve();
        }, this.#shutdownTimeoutMs);
        if (typeof timer.unref === "function") {
          timer.unref();
        }
        signal?.addEventListener("abort", onAbort, { once: true });
      }),
    ]);

    for (const conn of [...this.#connections.values()]) {
      conn.terminate();
    }
    this.#connections.clear();
    this.#connectionsByKey.clear();
    this.#rooms.clear();

    for (const unsubscribe of this.#brokerSubscriptions.values()) {
      try {
        await unsubscribe();
      } catch {
        // Ignore broker unsubscribe errors during close
      }
    }
    this.#brokerSubscriptions.clear();

    await this.adapter.close?.(signal);
    await this.broker?.close?.();
  }

  async #handleUpgrade(
    request: WebSocketUpgradeRequest,
    accept: Parameters<Parameters<WebSocketAdapter["attach"]>[1]>[1],
    reject: Parameters<Parameters<WebSocketAdapter["attach"]>[1]>[2],
  ): Promise<void> {
    if (this.#closed) {
      this.#recordRejection("<gateway>", "gateway_closed");
      await reject(503, "WebSocket gateway is shutting down.");
      return;
    }

    const matched = matchRoutePattern(this.#routes, request.path);
    if (matched === undefined) {
      this.#recordRejection("<unmatched>", "route_not_found");
      await reject(404, "WebSocket route not found.");
      return;
    }

    const routePattern = matched.route.path;
    const normalized = normalizeHandlerEntry(matched.route.handler);
    const opts = normalized.options;

    const maxConnections = Math.max(
      1,
      opts.maxConnections ?? this.#defaults.maxConnections ?? 10_000,
    );
    if (this.#connections.size >= maxConnections) {
      this.#recordRejection(routePattern, "max_connections");
      await reject(503, "Maximum concurrent WebSocket connections reached.");
      return;
    }

    const allowedOrigins = opts.allowedOrigins ?? this.#defaults.allowedOrigins;
    const allowMissingOrigin =
      opts.allowMissingOrigin ?? this.#defaults.allowMissingOrigin ?? false;
    const requireOrigin = opts.requireOrigin ?? this.#defaults.requireOrigin ?? false;
    const upgradeTimeoutMs = Math.max(
      100,
      opts.upgradeTimeoutMs ?? this.#defaults.upgradeTimeoutMs ?? 10_000,
    );

    try {
      const originOk = await runWithTimeout(
        checkOrigin(allowedOrigins, allowMissingOrigin, requireOrigin, request),
        upgradeTimeoutMs,
        request.signal,
        "WebSocket origin check",
      );
      if (!originOk) {
        this.#recordRejection(routePattern, "origin_rejected");
        await reject(403, "WebSocket origin rejected.");
        return;
      }
    } catch (err) {
      this.#recordRejection(routePattern, "origin_error");
      const status = err instanceof WebSocketError ? err.statusCode : 403;
      await reject(status, "WebSocket origin validation failed.");
      return;
    }

    const authenticateOwner = opts.authenticate !== undefined ? opts : this.#defaults;
    const requireAuth = opts.requireAuth ?? this.#defaults.requireAuth ?? false;
    let principal: unknown = undefined;

    if (authenticateOwner.authenticate !== undefined) {
      try {
        principal = await runWithTimeout(
          Promise.resolve(authenticateOwner.authenticate(request, this.#container)),
          upgradeTimeoutMs,
          request.signal,
          "WebSocket authentication",
        );
      } catch (err) {
        this.#recordRejection(routePattern, "auth_error");
        const status = err instanceof WebSocketError ? err.statusCode : 401;
        await reject(status, "WebSocket authentication failed.");
        return;
      }
    }

    if (requireAuth && principal === undefined) {
      this.#recordRejection(routePattern, "unauthenticated");
      await reject(401, "WebSocket authentication required.");
      return;
    }

    const authorizeOwner = opts.authorize !== undefined ? opts : this.#defaults;
    if (authorizeOwner.authorize !== undefined) {
      try {
        const authorized = await runWithTimeout(
          Promise.resolve(authorizeOwner.authorize(request, principal, this.#container)),
          upgradeTimeoutMs,
          request.signal,
          "WebSocket authorization",
        );
        if (!authorized) {
          this.#recordRejection(routePattern, "unauthorized");
          await reject(403, "WebSocket connection forbidden.");
          return;
        }
      } catch (err) {
        this.#recordRejection(routePattern, "authz_error");
        const status = err instanceof WebSocketError ? err.statusCode : 403;
        await reject(status, "WebSocket authorization failed.");
        return;
      }
    }

    const maxConnectionsPerKey = opts.maxConnectionsPerKey ?? this.#defaults.maxConnectionsPerKey;
    const keyOwner =
      opts.connectionKey !== undefined
        ? opts
        : this.#defaults.connectionKey !== undefined
          ? this.#defaults
          : undefined;
    let connKey: string | undefined;
    if (maxConnectionsPerKey !== undefined) {
      connKey =
        keyOwner?.connectionKey !== undefined
          ? keyOwner.connectionKey(request, principal)
          : (request.remoteAddress ?? "unknown");
      const currentForKey = this.#connectionsByKey.get(connKey) ?? 0;
      if (currentForKey >= maxConnectionsPerKey) {
        this.#recordRejection(routePattern, "rate_limit_key");
        await reject(429, "Too many concurrent WebSocket connections for this client.");
        return;
      }
    }

    let selectedProtocol: string | undefined;
    if (opts.selectProtocol !== undefined) {
      selectedProtocol = opts.selectProtocol(request.protocols, request);
    } else if (opts.protocols !== undefined && opts.protocols.length > 0) {
      selectedProtocol = request.protocols.find((p) => opts.protocols?.includes(p));
    }

    let rawSocket: WebSocketAdapterSocket;
    try {
      rawSocket = await accept({
        maxBufferedBytes: opts.maxBufferedBytes ?? this.#defaults.maxBufferedBytes,
        maxPayloadBytes: opts.maxPayloadBytes ?? this.#defaults.maxPayloadBytes,
        protocol: selectedProtocol,
      });
    } catch {
      this.#recordRejection(routePattern, "accept_failed");
      return;
    }

    if (connKey !== undefined) {
      this.#connectionsByKey.set(connKey, (this.#connectionsByKey.get(connKey) ?? 0) + 1);
    }

    const connectedAtMs = this.#clock();
    const abortController = new AbortController();
    const joinedRooms = new Set<string>();
    const connState = new Map<string, unknown>();
    const requestScope = this.#container?.createRequestScope();

    const connection: WebSocketConnection = Object.freeze({
      get bufferedBytes(): number {
        return rawSocket.bufferedBytes;
      },
      connectedAtMs,
      headers: request.headers,
      id: rawSocket.id,
      origin: request.origin,
      params: matched.params,
      path: request.path,
      principal,
      protocol: rawSocket.protocol,
      query: request.query,
      remoteAddress: request.remoteAddress,
      rooms: joinedRooms,
      signal: abortController.signal,
      get state() {
        return rawSocket.state;
      },
      close: (code?: number, reason?: string) => rawSocket.close(code, reason),
      getState: (key: string) => connState.get(key),
      join: (room: string) => {
        if (rawSocket.state !== "open" || joinedRooms.has(room)) {
          return;
        }
        joinedRooms.add(room);
        let set = this.#rooms.get(room);
        const isFirstInRoom = set === undefined;
        if (set === undefined) {
          set = new Set();
          this.#rooms.set(room, set);
        }
        set.add(connection);
        if (isFirstInRoom && this.broker !== undefined && !this.#brokerSubscriptions.has(room)) {
          const localInstanceId = (this.broker as { readonly instanceId?: string }).instanceId;
          void this.broker
            .subscribe(room, (msg) => {
              if (localInstanceId !== undefined && msg.originInstanceId === localInstanceId) {
                return;
              }
              const payload = msg.data as { readonly data?: unknown } | undefined;
              const raw =
                payload !== undefined && typeof payload === "object" && "data" in payload
                  ? payload.data
                  : msg.data;
              const encoded: WebSocketMessageData =
                typeof raw === "string" || raw instanceof Uint8Array ? raw : JSON.stringify(raw);
              void this.#deliverLocalRoom(room, encoded);
            })
            .then((unsub) => {
              if (this.#closed || !this.#rooms.has(room)) {
                void unsub();
              } else {
                this.#brokerSubscriptions.set(room, unsub);
              }
            })
            .catch(() => {
              // Non-fatal if broker disconnects
            });
        }
      },
      leave: (room: string) => {
        if (!joinedRooms.delete(room)) {
          return;
        }
        const set = this.#rooms.get(room);
        if (set !== undefined) {
          set.delete(connection);
          if (set.size === 0) {
            this.#rooms.delete(room);
            const unsub = this.#brokerSubscriptions.get(room);
            if (unsub !== undefined) {
              this.#brokerSubscriptions.delete(room);
              void Promise.resolve(unsub()).catch(() => {});
            }
          }
        }
      },
      ping: (data?: Uint8Array) => rawSocket.ping(data),
      send: async (data: WebSocketMessageData): Promise<boolean> => {
        const wasOpen = rawSocket.state === "open";
        const bytes = typeof data === "string" ? Buffer.byteLength(data, "utf8") : data.byteLength;
        const kind: WebSocketMessageKind = typeof data === "string" ? "text" : "binary";
        const ok = await rawSocket.send(data);
        if (ok) {
          this.#totalMessagesSent += 1;
          this.#telemetry?.onMessageSent?.(routePattern, kind, bytes);
        } else if (wasOpen) {
          this.#totalBackpressureEvents += 1;
          const policy =
            opts.backpressurePolicy ?? this.#defaults.backpressurePolicy ?? "close-slow";
          this.#telemetry?.onBackpressure?.(routePattern, policy);
        }
        return ok;
      },
      sendJson: (value: unknown) => connection.send(JSON.stringify(value)),
      setState: (key: string, value: unknown) => {
        connState.set(key, value);
      },
      terminate: () => {
        rawSocket.terminate();
      },
    });

    this.#connections.set(connection.id, connection);
    this.#totalAccepted += 1;
    this.#telemetry?.onConnectionAccepted?.(routePattern);

    const activeContainer = requestScope ?? this.#container;
    const context: WebSocketContext = Object.freeze({
      connection,
      container: activeContainer,
      headers: request.headers,
      id: connection.id,
      params: matched.params,
      path: request.path,
      principal,
      query: request.query,
      signal: abortController.signal,
      broadcast: (room, data, broadcastOpts) =>
        this.broadcast(room, data, {
          ...(broadcastOpts?.excludeSelf ? { excludeConnectionId: connection.id } : {}),
        }),
      close: (code?: number, reason?: string) => connection.close(code, reason),
      get: <TValue>(token: ProviderToken<TValue>): TValue => {
        if (activeContainer === undefined) {
          throw new WebSocketConfigurationError(
            "No DI container is configured for this WebSocketGateway.",
          );
        }
        return activeContainer.get(token);
      },
      join: (room: string) => {
        connection.join(room);
      },
      leave: (room: string) => {
        connection.leave(room);
      },
      send: (data: WebSocketMessageData) => connection.send(data),
      sendJson: (value: unknown) => connection.sendJson(value),
    });

    let classInstance: WebSocketHandlerInstance<unknown> | undefined;
    try {
      if (normalized.classDef !== undefined) {
        classInstance = resolveHandlerInstance(normalized.classDef, activeContainer);
      }
    } catch (cause) {
      this.#logger?.error?.({
        event: "websocket.di_resolution_failed",
        resource: routePattern,
        state: redactWebSocketError(cause),
      });
      await rawSocket.close(1011, "Handler initialization failed");
      this.#cleanupConnection(connection, connKey, joinedRooms, requestScope, abortController);
      return;
    }

    const invokeOnError = async (err: unknown): Promise<void> => {
      try {
        if (classInstance?.onError !== undefined) {
          await classInstance.onError(context, err);
        } else if (normalized.funcDef?.onError !== undefined) {
          await normalized.funcDef.onError(context, err);
        }
      } catch {
        // Error handler failures must not bubble unhandled
      }
    };

    const heartbeatIntervalMs = Math.max(
      0,
      opts.heartbeatIntervalMs ?? this.#defaults.heartbeatIntervalMs ?? 30_000,
    );
    const heartbeatTimeoutMs = Math.max(
      100,
      opts.heartbeatTimeoutMs ?? this.#defaults.heartbeatTimeoutMs ?? 10_000,
    );
    const idleTimeoutMs = Math.max(0, opts.idleTimeoutMs ?? this.#defaults.idleTimeoutMs ?? 0);

    let lastActivityMs = this.#clock();
    let awaitingPong = false;
    let heartbeatTimer: NodeJS.Timeout | undefined;
    let pongTimeoutTimer: NodeJS.Timeout | undefined;
    let idleTimer: NodeJS.Timeout | undefined;
    let cleanedUp = false;

    const clearTimers = (): void => {
      if (heartbeatTimer !== undefined) {
        clearInterval(heartbeatTimer);
        heartbeatTimer = undefined;
      }
      if (pongTimeoutTimer !== undefined) {
        clearTimeout(pongTimeoutTimer);
        pongTimeoutTimer = undefined;
      }
      if (idleTimer !== undefined) {
        clearInterval(idleTimer);
        idleTimer = undefined;
      }
    };

    if (heartbeatIntervalMs > 0) {
      heartbeatTimer = setInterval(() => {
        if (rawSocket.state !== "open" || cleanedUp) {
          return;
        }
        if (awaitingPong) {
          return;
        }
        awaitingPong = true;
        void rawSocket.ping();
        pongTimeoutTimer = setTimeout(() => {
          if (awaitingPong && rawSocket.state === "open") {
            void rawSocket.close(1001, "Heartbeat timeout");
          }
        }, heartbeatTimeoutMs);
        pongTimeoutTimer.unref();
      }, heartbeatIntervalMs);
      heartbeatTimer.unref();
    }

    if (idleTimeoutMs > 0) {
      const checkMs = Math.max(50, Math.min(idleTimeoutMs, 1000));
      idleTimer = setInterval(() => {
        if (rawSocket.state !== "open" || cleanedUp) {
          return;
        }
        if (this.#clock() - lastActivityMs >= idleTimeoutMs) {
          void rawSocket.close(1000, "Idle timeout");
        }
      }, checkMs);
      idleTimer.unref();
    }

    rawSocket.onPong(() => {
      awaitingPong = false;
      lastActivityMs = this.#clock();
      if (pongTimeoutTimer !== undefined) {
        clearTimeout(pongTimeoutTimer);
        pongTimeoutTimer = undefined;
      }
    });

    const msgRateLimit = opts.messageRateLimit ?? this.#defaults.messageRateLimit;
    let windowStartMs = this.#clock();
    let windowCount = 0;
    let rateLimitExceeded = false;

    rawSocket.onMessage((raw, kind) => {
      if (rawSocket.state !== "open" || cleanedUp || rateLimitExceeded) {
        return;
      }

      lastActivityMs = this.#clock();
      const byteCount = typeof raw === "string" ? Buffer.byteLength(raw, "utf8") : raw.byteLength;
      this.#totalMessagesReceived += 1;
      this.#telemetry?.onMessageReceived?.(routePattern, kind, byteCount);

      if (msgRateLimit !== undefined) {
        const now = this.#clock();
        if (now - windowStartMs >= msgRateLimit.windowMs) {
          windowStartMs = now;
          windowCount = 0;
        }
        windowCount += 1;
        if (windowCount > msgRateLimit.maxMessages) {
          rateLimitExceeded = true;
          this.#totalMessageFailures += 1;
          this.#telemetry?.onMessageFailed?.(routePattern, "rate_limit");
          void rawSocket.close(1008, "Message rate limit exceeded");
          return;
        }
      }

      void (async () => {
        let validated: unknown = raw;
        if (opts.validateMessage !== undefined) {
          try {
            validated = await validateMessagePayload(opts.validateMessage, raw, context);
          } catch (err) {
            this.#totalMessageFailures += 1;
            this.#telemetry?.onMessageFailed?.(routePattern, "validation_failed");
            await invokeOnError(err);
            if (err instanceof WebSocketValidationError && rawSocket.state === "open") {
              await rawSocket.close(1007, err.message);
            }
            return;
          }
        }

        const msgContext: WebSocketMessageContext = Object.freeze({
          ...context,
          data: validated as WebSocketMessageData,
          isBinary: kind === "binary",
          kind,
          raw,
          json: (): unknown => {
            const text =
              typeof raw === "string" ? raw : new TextDecoder("utf-8", { fatal: true }).decode(raw);
            return safeWebSocketJsonParse(text);
          },
        });

        try {
          if (classInstance?.onMessage !== undefined) {
            await classInstance.onMessage(msgContext);
          } else if (normalized.funcDef?.onMessage !== undefined) {
            await normalized.funcDef.onMessage(msgContext);
          }
        } catch (err) {
          this.#totalMessageFailures += 1;
          this.#telemetry?.onMessageFailed?.(routePattern, "handler_error");
          await invokeOnError(err);
        }
      })();
    });

    rawSocket.onError((err) => {
      if (err instanceof WebSocketProtocolError) {
        this.#totalMessageFailures += 1;
        this.#telemetry?.onMessageFailed?.(routePattern, "protocol_error");
      }
      void invokeOnError(err);
    });

    rawSocket.onClose((code, reason, wasClean) => {
      if (cleanedUp) {
        return;
      }
      cleanedUp = true;
      clearTimers();

      const durationMs = Math.max(0, this.#clock() - connectedAtMs);
      const abnormal = !wasClean || code === 1006 || code === 1011;
      this.#telemetry?.onConnectionClosed?.(routePattern, durationMs, code, abnormal);

      const closeInfo: WebSocketCloseInfo = Object.freeze({ code, reason, wasClean });
      void (async () => {
        try {
          if (classInstance?.onClose !== undefined) {
            await classInstance.onClose(context, closeInfo);
          } else if (normalized.funcDef?.onClose !== undefined) {
            await normalized.funcDef.onClose(context, closeInfo);
          }
        } catch {
          // Ignore close handler failures
        } finally {
          this.#cleanupConnection(connection, connKey, joinedRooms, requestScope, abortController);
        }
      })();
    });

    try {
      if (classInstance?.onConnect !== undefined) {
        await classInstance.onConnect(context);
      } else if (normalized.funcDef?.onConnect !== undefined) {
        await normalized.funcDef.onConnect(context);
      }
    } catch (err) {
      this.#totalMessageFailures += 1;
      this.#telemetry?.onMessageFailed?.(routePattern, "connect_error");
      await invokeOnError(err);
      await rawSocket.close(1011, "Connection initialization failed");
    }
  }

  #recordRejection(routePattern: string, reason: string): void {
    this.#totalRejected += 1;
    this.#telemetry?.onConnectionRejected?.(routePattern, reason);
  }

  #cleanupConnection(
    connection: WebSocketConnection,
    connKey: string | undefined,
    joinedRooms: Set<string>,
    requestScope: RequestScopeContainer | undefined,
    abortController: AbortController,
  ): void {
    abortController.abort();
    this.#connections.delete(connection.id);

    if (connKey !== undefined) {
      const count = this.#connectionsByKey.get(connKey) ?? 0;
      if (count <= 1) {
        this.#connectionsByKey.delete(connKey);
      } else {
        this.#connectionsByKey.set(connKey, count - 1);
      }
    }

    for (const room of [...joinedRooms]) {
      connection.leave(room);
    }
    joinedRooms.clear();

    if (requestScope !== undefined) {
      void requestScope.dispose().catch(() => {
        // Ignore request-scope disposal error during disconnect
      });
    }
  }
}

export function createWebSocketGateway(options?: WebSocketGatewayOptions): WebSocketGateway {
  return new WebSocketGateway(options);
}
