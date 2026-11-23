import {
  composeMiddleware,
  type HttpHandler,
  type HttpMiddleware,
  type HttpRequest,
  type HttpResponse,
} from "@rovixjs-internal/http";

export const STANDARD_HTTP_METHODS = Object.freeze([
  "DELETE",
  "GET",
  "HEAD",
  "OPTIONS",
  "PATCH",
  "POST",
  "PUT",
] as const);

export type StandardHttpMethod = (typeof STANDARD_HTTP_METHODS)[number];

export type RouteParameterValue = string | undefined;

export type RouteParameters = Readonly<Record<string, RouteParameterValue>>;

export type ExtractParamNames<T extends string> = T extends `${string}:${infer Param}/${infer Rest}`
  ? Param | ExtractParamNames<`/${Rest}`>
  : T extends `${string}:${infer Param}`
    ? Param
    : T extends `${string}*${infer CatchAll}`
      ? CatchAll
      : never;

export type ExtractRouteParams<TPath extends string> = [ExtractParamNames<TPath>] extends [never]
  ? RouteParameters
  : Readonly<
      { [K in ExtractParamNames<TPath>]: RouteParameterValue } & Record<string, RouteParameterValue>
    >;

export interface RouteMetadata {
  readonly [key: string]: unknown;
}

export interface RouteInfo {
  readonly id: string;
  readonly metadata: RouteMetadata;
  readonly methods: readonly string[];
  readonly path: string;
}

export interface RouteMatch<TParams extends RouteParameters = RouteParameters> {
  readonly params: TParams;
  readonly pathname: string;
  readonly queryString: string;
  readonly route: RouteInfo;
}

export interface RouteContext<
  TRequest extends HttpRequest = HttpRequest,
  TParams extends RouteParameters = RouteParameters,
> {
  readonly allowedMethods?: readonly string[];
  readonly params: TParams;
  readonly pathname: string;
  readonly queryString: string;
  readonly request: TRequest;
  readonly route?: RouteInfo;
}

export type RouteHandler<
  TRequest extends HttpRequest = HttpRequest,
  TParams extends RouteParameters = RouteParameters,
> = (context: RouteContext<TRequest, TParams>) => HttpResponse | Promise<HttpResponse>;

export type RouteMiddleware<
  TRequest extends HttpRequest = HttpRequest,
  TParams extends RouteParameters = RouteParameters,
> = HttpMiddleware<RouteContext<TRequest, TParams>>;

export interface RouteRegistrationOptions<
  TRequest extends HttpRequest = HttpRequest,
  TParams extends RouteParameters = RouteParameters,
> {
  readonly id?: string;
  readonly metadata?: RouteMetadata;
  readonly middleware?: readonly RouteMiddleware<TRequest, TParams>[];
}

export interface RouteGroupOptions<TRequest extends HttpRequest = HttpRequest> {
  readonly middleware?: readonly RouteMiddleware<TRequest>[];
}

export type RouteMethodNotAllowedHandler<TRequest extends HttpRequest = HttpRequest> = (
  context: RouteContext<TRequest>,
  allowedMethods: readonly string[],
) => HttpResponse | Promise<HttpResponse>;

export interface RouterOptions<TRequest extends HttpRequest = HttpRequest> {
  readonly autoHead?: boolean;
  readonly autoOptions?: boolean;
  readonly methodNotAllowed?: boolean | RouteMethodNotAllowedHandler<TRequest>;
  readonly notFound?: RouteHandler<TRequest>;
  readonly trailingSlash?: "ignore" | "strict";
}

type RouteConfigure<TRequest extends HttpRequest> = (routes: RouteRegistry<TRequest>) => void;

export interface RouteRegistry<TRequest extends HttpRequest = HttpRequest> {
  all<TPath extends string = string>(
    path: TPath,
    handler: RouteHandler<TRequest, ExtractRouteParams<TPath>>,
  ): void;
  all<TPath extends string = string>(
    path: TPath,
    options: RouteRegistrationOptions<TRequest, ExtractRouteParams<TPath>>,
    handler: RouteHandler<TRequest, ExtractRouteParams<TPath>>,
  ): void;
  delete<TPath extends string = string>(
    path: TPath,
    handler: RouteHandler<TRequest, ExtractRouteParams<TPath>>,
  ): void;
  delete<TPath extends string = string>(
    path: TPath,
    options: RouteRegistrationOptions<TRequest, ExtractRouteParams<TPath>>,
    handler: RouteHandler<TRequest, ExtractRouteParams<TPath>>,
  ): void;
  get<TPath extends string = string>(
    path: TPath,
    handler: RouteHandler<TRequest, ExtractRouteParams<TPath>>,
  ): void;
  get<TPath extends string = string>(
    path: TPath,
    options: RouteRegistrationOptions<TRequest, ExtractRouteParams<TPath>>,
    handler: RouteHandler<TRequest, ExtractRouteParams<TPath>>,
  ): void;
  group(prefix: string, configure: RouteConfigure<TRequest>): void;
  group(
    prefix: string,
    options: RouteGroupOptions<TRequest>,
    configure: RouteConfigure<TRequest>,
  ): void;
  head<TPath extends string = string>(
    path: TPath,
    handler: RouteHandler<TRequest, ExtractRouteParams<TPath>>,
  ): void;
  head<TPath extends string = string>(
    path: TPath,
    options: RouteRegistrationOptions<TRequest, ExtractRouteParams<TPath>>,
    handler: RouteHandler<TRequest, ExtractRouteParams<TPath>>,
  ): void;
  on<TPath extends string = string>(
    methods: string | readonly string[],
    path: TPath,
    handler: RouteHandler<TRequest, ExtractRouteParams<TPath>>,
  ): void;
  on<TPath extends string = string>(
    methods: string | readonly string[],
    path: TPath,
    options: RouteRegistrationOptions<TRequest, ExtractRouteParams<TPath>>,
    handler: RouteHandler<TRequest, ExtractRouteParams<TPath>>,
  ): void;
  options<TPath extends string = string>(
    path: TPath,
    handler: RouteHandler<TRequest, ExtractRouteParams<TPath>>,
  ): void;
  options<TPath extends string = string>(
    path: TPath,
    options: RouteRegistrationOptions<TRequest, ExtractRouteParams<TPath>>,
    handler: RouteHandler<TRequest, ExtractRouteParams<TPath>>,
  ): void;
  patch<TPath extends string = string>(
    path: TPath,
    handler: RouteHandler<TRequest, ExtractRouteParams<TPath>>,
  ): void;
  patch<TPath extends string = string>(
    path: TPath,
    options: RouteRegistrationOptions<TRequest, ExtractRouteParams<TPath>>,
    handler: RouteHandler<TRequest, ExtractRouteParams<TPath>>,
  ): void;
  post<TPath extends string = string>(
    path: TPath,
    handler: RouteHandler<TRequest, ExtractRouteParams<TPath>>,
  ): void;
  post<TPath extends string = string>(
    path: TPath,
    options: RouteRegistrationOptions<TRequest, ExtractRouteParams<TPath>>,
    handler: RouteHandler<TRequest, ExtractRouteParams<TPath>>,
  ): void;
  put<TPath extends string = string>(
    path: TPath,
    handler: RouteHandler<TRequest, ExtractRouteParams<TPath>>,
  ): void;
  put<TPath extends string = string>(
    path: TPath,
    options: RouteRegistrationOptions<TRequest, ExtractRouteParams<TPath>>,
    handler: RouteHandler<TRequest, ExtractRouteParams<TPath>>,
  ): void;
  use(...middleware: readonly RouteMiddleware<TRequest>[]): void;
}

export interface HttpRouter<TRequest extends HttpRequest = HttpRequest> {
  readonly findAllowedMethods: (url: string) => readonly string[];
  readonly handle: HttpHandler<TRequest>;
  readonly routes: readonly RouteInfo[];
  match<TParams extends RouteParameters = RouteParameters>(
    method: string,
    url: string,
  ): RouteMatch<TParams> | undefined;
}

export class RouterError extends Error {
  readonly code: string;

  constructor(code: string, message: string, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = new.target.name;
    this.code = code;
  }
}

export class RouteDefinitionError extends RouterError {
  constructor(message: string, cause?: unknown) {
    super("ROVIX_ROUTER_ROUTE_INVALID", message, cause);
  }
}

export class RouteConflictError extends RouterError {
  readonly conflictingRouteId: string;
  readonly method: string;
  readonly routeId: string;

  constructor(method: string, routeId: string, conflictingRouteId: string) {
    super(
      "ROVIX_ROUTER_ROUTE_CONFLICT",
      `Route ${JSON.stringify(routeId)} conflicts with ${JSON.stringify(conflictingRouteId)} for ${method}.`,
    );
    this.method = method;
    this.routeId = routeId;
    this.conflictingRouteId = conflictingRouteId;
  }
}

export class RouteRequestTargetError extends RouterError {
  constructor(message: string, cause?: unknown) {
    super("ROVIX_ROUTER_REQUEST_TARGET_INVALID", message, cause);
  }
}

type Segment =
  | { readonly kind: "catchAll"; readonly name: string }
  | { readonly kind: "parameter"; readonly name: string }
  | { readonly kind: "static"; readonly value: string };

interface ParsedPath {
  readonly pathname: string;
  readonly segments: readonly string[];
}

interface ParsedTarget extends ParsedPath {
  readonly queryString: string;
}

interface PendingRoute<TRequest extends HttpRequest> {
  readonly handler: RouteHandler<TRequest>;
  readonly info: RouteInfo;
  readonly middleware: readonly RouteMiddleware<TRequest>[];
  readonly scopes: readonly (readonly RouteMiddleware<TRequest>[])[];
  readonly segments: readonly Segment[];
}

interface CompiledRoute<TRequest extends HttpRequest> extends PendingRoute<TRequest> {
  readonly dispatch: (context: RouteContext<TRequest>) => Promise<HttpResponse>;
  readonly parameterNames: readonly string[];
}

interface TrieNode<TRequest extends HttpRequest> {
  catchAll: CompiledRoute<TRequest> | undefined;
  parameter: TrieNode<TRequest> | undefined;
  route: CompiledRoute<TRequest> | undefined;
  readonly static: Map<string, TrieNode<TRequest>>;
}

interface InternalMatch<TRequest extends HttpRequest> {
  readonly params: RouteParameters;
  readonly route: CompiledRoute<TRequest>;
}

interface RegistryState<TRequest extends HttpRequest> {
  closed: boolean;
  readonly ids: Set<string>;
  readonly pending: PendingRoute<TRequest>[];
}

type RegistrationArgument<
  TRequest extends HttpRequest,
  TParams extends RouteParameters = RouteParameters,
> = RouteHandler<TRequest, TParams> | RouteRegistrationOptions<TRequest, TParams>;

const methodPattern = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/u;
const parameterNamePattern = /^[A-Za-z_][A-Za-z0-9_]*$/u;
const badRequestResponse: HttpResponse = Object.freeze({
  body: "Bad Request",
  headers: Object.freeze({ "content-type": "text/plain; charset=utf-8" }),
  statusCode: 400,
});
const notFoundResponse: HttpResponse = Object.freeze({
  body: "Not Found",
  headers: Object.freeze({ "content-type": "text/plain; charset=utf-8" }),
  statusCode: 404,
});
const emptyParameters: RouteParameters = Object.freeze(
  Object.create(null) as Record<string, RouteParameterValue>,
);

function createTrieNode<TRequest extends HttpRequest>(): TrieNode<TRequest> {
  return {
    catchAll: undefined,
    parameter: undefined,
    route: undefined,
    static: new Map(),
  };
}

function hasControlCharacter(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);

    if (code <= 31 || code === 127) {
      return true;
    }
  }

  return false;
}

function decodeSegment(value: string, source: "request target" | "route path"): string {
  if (value.indexOf("%") === -1) {
    return value;
  }

  let decoded: string;

  try {
    decoded = decodeURIComponent(value);
  } catch (cause) {
    const message = `${source} contains malformed percent encoding.`;

    if (source === "route path") {
      throw new RouteDefinitionError(message, cause);
    }

    throw new RouteRequestTargetError(message, cause);
  }

  if (decoded.includes("/") || decoded.includes("\\") || hasControlCharacter(decoded)) {
    const message = `${source} contains an unsafe encoded path segment.`;

    if (source === "route path") {
      throw new RouteDefinitionError(message);
    }

    throw new RouteRequestTargetError(message);
  }

  return decoded;
}

function normalizeSeparators(pathname: string, trailingSlash: "ignore" | "strict"): string {
  let normalized = pathname.includes("//") ? pathname.replace(/\/{2,}/gu, "/") : pathname;

  if (trailingSlash === "ignore" && normalized.length > 1 && normalized.endsWith("/")) {
    normalized = normalized.slice(0, -1);
  }

  return normalized;
}

function parsePathname(
  pathname: string,
  source: "request target" | "route path",
  trailingSlash: "ignore" | "strict",
): ParsedPath {
  if (pathname === "/") {
    return {
      pathname: "/",
      segments: [],
    };
  }

  if (!pathname.startsWith("/")) {
    const message = `${source} must start with a slash.`;

    if (source === "route path") {
      throw new RouteDefinitionError(message);
    }

    throw new RouteRequestTargetError(message);
  }

  if (pathname.includes("\\") || hasControlCharacter(pathname)) {
    const message = `${source} contains an unsafe character.`;

    if (source === "route path") {
      throw new RouteDefinitionError(message);
    }

    throw new RouteRequestTargetError(message);
  }

  const normalized = normalizeSeparators(pathname, trailingSlash);
  const encodedSegments = normalized === "/" ? [] : normalized.slice(1).split("/");
  const decodedSegments = encodedSegments.map((segment) => decodeSegment(segment, source));

  return {
    pathname: normalized,
    segments: decodedSegments,
  };
}

function parseRequestTarget(url: string, trailingSlash: "ignore" | "strict"): ParsedTarget {
  let pathname: string;
  let queryString: string;

  if (url.startsWith("/")) {
    if (url.includes("#")) {
      throw new RouteRequestTargetError("Request target must not contain a fragment.");
    }

    const queryIndex = url.indexOf("?");
    pathname = queryIndex === -1 ? url : url.slice(0, queryIndex);
    queryString = queryIndex === -1 ? "" : url.slice(queryIndex + 1);
  } else {
    let parsed: URL;

    try {
      parsed = new URL(url);
    } catch (cause) {
      throw new RouteRequestTargetError("Request target is not a valid URL.", cause);
    }

    if (
      (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
      parsed.username.length > 0 ||
      parsed.password.length > 0 ||
      parsed.hash.length > 0
    ) {
      throw new RouteRequestTargetError("Absolute request target is not a safe HTTP URL.");
    }

    pathname = parsed.pathname;
    queryString = parsed.search.slice(1);
  }

  const parsedPath = parsePathname(pathname, "request target", trailingSlash);

  return {
    ...parsedPath,
    queryString,
  };
}

function parseRoutePath(path: string): {
  readonly path: string;
  readonly segments: readonly Segment[];
} {
  if (path.includes("?") || path.includes("#")) {
    throw new RouteDefinitionError("Route path must not contain a query string or fragment.");
  }

  const parsed = parsePathname(path, "route path", "ignore");
  const names = new Set<string>();
  const segments = parsed.segments.map<Segment>((segment, index) => {
    const marker = segment[0];

    if (marker !== ":" && marker !== "*") {
      return Object.freeze({ kind: "static", value: segment });
    }

    const name = segment.slice(1);

    if (!parameterNamePattern.test(name)) {
      throw new RouteDefinitionError(
        `Route parameter ${JSON.stringify(segment)} must have a valid identifier name.`,
      );
    }

    if (names.has(name)) {
      throw new RouteDefinitionError(`Route parameter ${JSON.stringify(name)} is duplicated.`);
    }

    names.add(name);

    if (marker === "*") {
      if (index !== parsed.segments.length - 1) {
        throw new RouteDefinitionError("Catch-all route parameters must be the final segment.");
      }

      return Object.freeze({ kind: "catchAll", name });
    }

    return Object.freeze({ kind: "parameter", name });
  });

  const normalizedPath =
    segments.length === 0
      ? "/"
      : `/${segments
          .map((segment) =>
            segment.kind === "static"
              ? segment.value
              : `${segment.kind === "parameter" ? ":" : "*"}${segment.name}`,
          )
          .join("/")}`;

  return { path: normalizedPath, segments: Object.freeze(segments) };
}

function normalizeMethods(input: string | readonly string[]): readonly string[] {
  const requested = typeof input === "string" ? [input] : input;

  if (requested.length === 0) {
    throw new RouteDefinitionError("A route must declare at least one HTTP method.");
  }

  const methods = new Set<string>();

  for (const candidate of requested) {
    if (typeof candidate !== "string" || !methodPattern.test(candidate)) {
      throw new RouteDefinitionError(`Invalid HTTP method ${JSON.stringify(candidate)}.`);
    }

    const method = candidate.toUpperCase();

    if (methods.has(method)) {
      throw new RouteDefinitionError(`HTTP method ${method} is duplicated on the route.`);
    }

    methods.add(method);
  }

  return Object.freeze([...methods].sort());
}

function combinePaths(prefix: string, path: string): string {
  if (!path.startsWith("/")) {
    throw new RouteDefinitionError("Route path must start with a slash.");
  }

  if (prefix === "/") {
    return path;
  }

  return `${prefix}${path === "/" ? "" : path}`;
}

function resolveRegistration<
  TRequest extends HttpRequest,
  TParams extends RouteParameters = RouteParameters,
>(
  argument: RegistrationArgument<TRequest, TParams>,
  handler: RouteHandler<TRequest, TParams> | undefined,
): {
  readonly handler: RouteHandler<TRequest, TParams>;
  readonly options: RouteRegistrationOptions<TRequest, TParams>;
} {
  if (typeof argument === "function") {
    if (handler !== undefined) {
      throw new RouteDefinitionError("Route handler was provided more than once.");
    }

    return { handler: argument, options: {} };
  }

  if (handler === undefined || typeof handler !== "function") {
    throw new RouteDefinitionError("Route handler must be a function.");
  }

  return { handler, options: argument };
}

function assertMiddleware<TRequest extends HttpRequest>(
  middleware: readonly RouteMiddleware<TRequest, never>[],
): void {
  for (const candidate of middleware) {
    if (typeof candidate !== "function") {
      throw new RouteDefinitionError("Middleware must be a function.");
    }
  }
}

class RouteRegistryImplementation<TRequest extends HttpRequest> implements RouteRegistry<TRequest> {
  readonly #prefix: string;
  readonly #scopes: readonly (readonly RouteMiddleware<TRequest>[])[];
  readonly #state: RegistryState<TRequest>;
  readonly #middleware: RouteMiddleware<TRequest>[] = [];

  constructor(
    state: RegistryState<TRequest>,
    prefix = "/",
    parentScopes: readonly (readonly RouteMiddleware<TRequest>[])[] = [],
    initialMiddleware: readonly RouteMiddleware<TRequest>[] = [],
  ) {
    assertMiddleware(initialMiddleware);
    this.#state = state;
    this.#prefix = parseRoutePath(prefix).path;
    this.#middleware.push(...initialMiddleware);
    this.#scopes = [...parentScopes, this.#middleware];
  }

  get middleware(): readonly RouteMiddleware<TRequest>[] {
    return this.#middleware;
  }

  all<TPath extends string = string>(
    path: TPath,
    optionsOrHandler: RegistrationArgument<TRequest, ExtractRouteParams<TPath>>,
    handler?: RouteHandler<TRequest, ExtractRouteParams<TPath>>,
  ): void {
    this.on(STANDARD_HTTP_METHODS, path, optionsOrHandler, handler);
  }

  delete<TPath extends string = string>(
    path: TPath,
    optionsOrHandler: RegistrationArgument<TRequest, ExtractRouteParams<TPath>>,
    handler?: RouteHandler<TRequest, ExtractRouteParams<TPath>>,
  ): void {
    this.on("DELETE", path, optionsOrHandler, handler);
  }

  get<TPath extends string = string>(
    path: TPath,
    optionsOrHandler: RegistrationArgument<TRequest, ExtractRouteParams<TPath>>,
    handler?: RouteHandler<TRequest, ExtractRouteParams<TPath>>,
  ): void {
    this.on("GET", path, optionsOrHandler, handler);
  }

  group(
    prefix: string,
    optionsOrConfigure: RouteGroupOptions<TRequest> | RouteConfigure<TRequest>,
    configure?: RouteConfigure<TRequest>,
  ): void {
    this.#assertOpen();
    const options = typeof optionsOrConfigure === "function" ? {} : optionsOrConfigure;
    const callback = typeof optionsOrConfigure === "function" ? optionsOrConfigure : configure;

    if (callback === undefined || typeof callback !== "function") {
      throw new RouteDefinitionError("Route group configure callback must be a function.");
    }

    const groupPrefix = parseRoutePath(combinePaths(this.#prefix, prefix)).path;
    const registry = new RouteRegistryImplementation(
      this.#state,
      groupPrefix,
      this.#scopes,
      options.middleware ?? [],
    );
    callback(registry);
  }

  head<TPath extends string = string>(
    path: TPath,
    optionsOrHandler: RegistrationArgument<TRequest, ExtractRouteParams<TPath>>,
    handler?: RouteHandler<TRequest, ExtractRouteParams<TPath>>,
  ): void {
    this.on("HEAD", path, optionsOrHandler, handler);
  }

  on<TPath extends string = string>(
    methods: string | readonly string[],
    path: TPath,
    optionsOrHandler: RegistrationArgument<TRequest, ExtractRouteParams<TPath>>,
    handler?: RouteHandler<TRequest, ExtractRouteParams<TPath>>,
  ): void {
    this.#assertOpen();
    const registration = resolveRegistration(optionsOrHandler, handler);
    const parsed = parseRoutePath(combinePaths(this.#prefix, path));
    const normalizedMethods = normalizeMethods(methods);
    const routeMiddleware = registration.options.middleware ?? [];

    assertMiddleware(routeMiddleware);

    const id: unknown = registration.options.id ?? `${normalizedMethods.join("|")} ${parsed.path}`;

    if (typeof id !== "string" || id.length === 0 || hasControlCharacter(id)) {
      throw new RouteDefinitionError(
        "Route id must be a non-empty string without control characters.",
      );
    }

    if (this.#state.ids.has(id)) {
      throw new RouteDefinitionError(`Route id ${JSON.stringify(id)} is already registered.`);
    }

    this.#state.ids.add(id);
    const info: RouteInfo = Object.freeze({
      id,
      metadata: Object.freeze({ ...(registration.options.metadata ?? {}) }),
      methods: normalizedMethods,
      path: parsed.path,
    });

    this.#state.pending.push({
      handler: registration.handler as unknown as RouteHandler<TRequest>,
      info,
      middleware: Object.freeze([
        ...routeMiddleware,
      ]) as unknown as readonly RouteMiddleware<TRequest>[],
      scopes: this.#scopes,
      segments: parsed.segments,
    });
  }

  options<TPath extends string = string>(
    path: TPath,
    optionsOrHandler: RegistrationArgument<TRequest, ExtractRouteParams<TPath>>,
    handler?: RouteHandler<TRequest, ExtractRouteParams<TPath>>,
  ): void {
    this.on("OPTIONS", path, optionsOrHandler, handler);
  }

  patch<TPath extends string = string>(
    path: TPath,
    optionsOrHandler: RegistrationArgument<TRequest, ExtractRouteParams<TPath>>,
    handler?: RouteHandler<TRequest, ExtractRouteParams<TPath>>,
  ): void {
    this.on("PATCH", path, optionsOrHandler, handler);
  }

  post<TPath extends string = string>(
    path: TPath,
    optionsOrHandler: RegistrationArgument<TRequest, ExtractRouteParams<TPath>>,
    handler?: RouteHandler<TRequest, ExtractRouteParams<TPath>>,
  ): void {
    this.on("POST", path, optionsOrHandler, handler);
  }

  put<TPath extends string = string>(
    path: TPath,
    optionsOrHandler: RegistrationArgument<TRequest, ExtractRouteParams<TPath>>,
    handler?: RouteHandler<TRequest, ExtractRouteParams<TPath>>,
  ): void {
    this.on("PUT", path, optionsOrHandler, handler);
  }

  use(...middleware: readonly RouteMiddleware<TRequest>[]): void {
    this.#assertOpen();
    assertMiddleware(middleware);
    this.#middleware.push(...middleware);
  }

  #assertOpen(): void {
    if (this.#state.closed) {
      throw new RouteDefinitionError("Route registration is closed after router compilation.");
    }
  }
}

function compileRoute<TRequest extends HttpRequest>(
  pending: PendingRoute<TRequest>,
): CompiledRoute<TRequest> {
  const middleware = [...pending.scopes.flat(), ...pending.middleware];

  return {
    ...pending,
    dispatch: composeMiddleware(middleware, pending.handler),
    parameterNames: Object.freeze(
      pending.segments.flatMap((segment) => (segment.kind === "static" ? [] : [segment.name])),
    ),
  };
}

function insertRoute<TRequest extends HttpRequest>(
  root: TrieNode<TRequest>,
  method: string,
  route: CompiledRoute<TRequest>,
): void {
  let node = root;

  for (const segment of route.segments) {
    if (segment.kind === "catchAll") {
      if (node.catchAll !== undefined) {
        throw new RouteConflictError(method, route.info.id, node.catchAll.info.id);
      }

      node.catchAll = route;
      return;
    }

    if (segment.kind === "parameter") {
      node.parameter ??= createTrieNode();
      node = node.parameter;
      continue;
    }

    let child = node.static.get(segment.value);

    if (child === undefined) {
      child = createTrieNode();
      node.static.set(segment.value, child);
    }

    node = child;
  }

  if (node.route !== undefined) {
    throw new RouteConflictError(method, route.info.id, node.route.info.id);
  }

  node.route = route;
}

function createParameters(names: readonly string[], values: readonly string[]): RouteParameters {
  if (names.length === 0) {
    return emptyParameters;
  }

  const params = Object.create(null) as Record<string, RouteParameterValue>;

  for (let index = 0; index < names.length; index += 1) {
    const name = names[index];

    if (name !== undefined) {
      params[name] = values[index];
    }
  }

  return Object.freeze(params);
}

function matchNode<TRequest extends HttpRequest>(
  node: TrieNode<TRequest>,
  segments: readonly string[],
  index: number,
  values: string[],
): InternalMatch<TRequest> | undefined {
  if (index === segments.length) {
    if (node.route === undefined) {
      return undefined;
    }

    return {
      params:
        node.route.parameterNames.length === 0
          ? emptyParameters
          : createParameters(node.route.parameterNames, values),
      route: node.route,
    };
  }

  const segment = segments[index];

  if (segment === undefined) {
    return undefined;
  }

  const staticChild = node.static.get(segment);

  if (staticChild !== undefined) {
    const staticMatch = matchNode(staticChild, segments, index + 1, values);

    if (staticMatch !== undefined) {
      return staticMatch;
    }
  }

  if (segment.length > 0 && node.parameter !== undefined) {
    values.push(segment);
    const parameterMatch = matchNode(node.parameter, segments, index + 1, values);

    if (parameterMatch !== undefined) {
      return parameterMatch;
    }

    values.pop();
  }

  if (segment.length > 0 && node.catchAll !== undefined) {
    values.push(segments.slice(index).join("/"));
    const params = createParameters(node.catchAll.parameterNames, values);
    values.pop();
    return { params, route: node.catchAll };
  }

  return undefined;
}

function compareRouteInfo(left: RouteInfo, right: RouteInfo): number {
  return (
    left.path.localeCompare(right.path) ||
    left.methods.join(",").localeCompare(right.methods.join(",")) ||
    left.id.localeCompare(right.id)
  );
}

export function createRouter<TRequest extends HttpRequest = HttpRequest>(
  configure: RouteConfigure<TRequest>,
  options: RouterOptions<TRequest> = {},
): HttpRouter<TRequest> {
  if (typeof configure !== "function") {
    throw new RouteDefinitionError("Router configure callback must be a function.");
  }

  const requestedTrailingSlash: unknown = options.trailingSlash ?? "ignore";

  if (requestedTrailingSlash !== "ignore" && requestedTrailingSlash !== "strict") {
    throw new RouteDefinitionError("Router trailingSlash must be either ignore or strict.");
  }

  if (options.notFound !== undefined && typeof options.notFound !== "function") {
    throw new RouteDefinitionError("Router notFound must be a function.");
  }

  if (
    options.methodNotAllowed !== undefined &&
    typeof options.methodNotAllowed !== "boolean" &&
    typeof options.methodNotAllowed !== "function"
  ) {
    throw new RouteDefinitionError("Router methodNotAllowed must be a boolean or function.");
  }

  if (options.autoHead !== undefined && typeof options.autoHead !== "boolean") {
    throw new RouteDefinitionError("Router autoHead must be a boolean.");
  }

  if (options.autoOptions !== undefined && typeof options.autoOptions !== "boolean") {
    throw new RouteDefinitionError("Router autoOptions must be a boolean.");
  }

  const trailingSlash = requestedTrailingSlash;

  const state: RegistryState<TRequest> = { closed: false, ids: new Set(), pending: [] };
  const registry = new RouteRegistryImplementation(state);
  configure(registry);
  state.closed = true;

  const compiledRoutes = state.pending.map(compileRoute);
  const roots = new Map<string, TrieNode<TRequest>>();

  for (const route of compiledRoutes) {
    for (const method of route.info.methods) {
      let root = roots.get(method);

      if (root === undefined) {
        root = createTrieNode();
        roots.set(method, root);
      }

      insertRoute(root, method, route);
    }
  }

  const notFound = options.notFound ?? (() => notFoundResponse);
  const dispatchNotFound = composeMiddleware(registry.middleware, notFound);

  const defaultMethodNotAllowed = (context: RouteContext<TRequest>): HttpResponse => {
    const allowed = context.allowedMethods ?? [];
    return Object.freeze({
      body: "Method Not Allowed",
      headers: Object.freeze({
        allow: allowed.join(", "),
        "content-type": "text/plain; charset=utf-8",
      }),
      statusCode: 405,
    });
  };

  const methodNotAllowedHandler: RouteHandler<TRequest> = (context) => {
    if (typeof options.methodNotAllowed === "function") {
      return options.methodNotAllowed(context, context.allowedMethods ?? []);
    }
    return defaultMethodNotAllowed(context);
  };

  const dispatchMethodNotAllowed = composeMiddleware(registry.middleware, methodNotAllowedHandler);

  const autoOptionsHandler: RouteHandler<TRequest> = (context) => {
    const allowedSet = new Set(context.allowedMethods ?? []);
    allowedSet.add("OPTIONS");
    if (allowedSet.has("GET") || options.autoHead) {
      allowedSet.add("HEAD");
    }
    return Object.freeze({
      headers: Object.freeze({
        allow: [...allowedSet].sort().join(", "),
      }),
      statusCode: 204,
    });
  };

  const dispatchAutoOptions = composeMiddleware(registry.middleware, autoOptionsHandler);

  const find = (method: string, target: ParsedTarget): InternalMatch<TRequest> | undefined => {
    const root = roots.get(method);
    return root === undefined ? undefined : matchNode(root, target.segments, 0, []);
  };

  const findAllowedForTarget = (target: ParsedTarget): readonly string[] => {
    const allowed: string[] = [];
    for (const [method, root] of roots.entries()) {
      if (matchNode(root, target.segments, 0, []) !== undefined) {
        allowed.push(method);
      }
    }
    return Object.freeze(allowed.sort());
  };

  const findAllowedMethods = (url: string): readonly string[] => {
    const target = parseRequestTarget(url, trailingSlash);
    return findAllowedForTarget(target);
  };

  const match = <TParams extends RouteParameters = RouteParameters>(
    method: string,
    url: string,
  ): RouteMatch<TParams> | undefined => {
    const target = parseRequestTarget(url, trailingSlash);
    const matched = find(method, target);

    return matched === undefined
      ? undefined
      : Object.freeze({
          params: matched.params as TParams,
          pathname: target.pathname,
          queryString: target.queryString,
          route: matched.route.info,
        });
  };

  const handle: HttpHandler<TRequest> = async (request) => {
    let target: ParsedTarget;

    try {
      target = parseRequestTarget(request.url, trailingSlash);
    } catch (cause) {
      if (cause instanceof RouteRequestTargetError) {
        return badRequestResponse;
      }

      throw cause;
    }

    const matched = find(request.method, target);

    if (matched !== undefined) {
      const context: RouteContext<TRequest> = Object.freeze({
        params: matched.params,
        pathname: target.pathname,
        queryString: target.queryString,
        request,
        route: matched.route.info,
      });
      return matched.route.dispatch(context);
    }

    if (request.method === "HEAD" && options.autoHead) {
      const getMatched = find("GET", target);

      if (getMatched !== undefined) {
        const context: RouteContext<TRequest> = Object.freeze({
          params: getMatched.params,
          pathname: target.pathname,
          queryString: target.queryString,
          request,
          route: getMatched.route.info,
        });
        const response = await getMatched.route.dispatch(context);
        const headers = response.headers;
        return Object.freeze({
          statusCode: response.statusCode,
          ...(headers !== undefined ? { headers } : {}),
        });
      }
    }

    if (options.autoOptions && request.method === "OPTIONS") {
      const allowed = findAllowedForTarget(target);

      if (allowed.length > 0) {
        return dispatchAutoOptions(
          Object.freeze({
            allowedMethods: allowed,
            params: emptyParameters,
            pathname: target.pathname,
            queryString: target.queryString,
            request,
          }),
        );
      }
    }

    if (options.methodNotAllowed) {
      const allowed = findAllowedForTarget(target);

      if (allowed.length > 0) {
        return dispatchMethodNotAllowed(
          Object.freeze({
            allowedMethods: allowed,
            params: emptyParameters,
            pathname: target.pathname,
            queryString: target.queryString,
            request,
          }),
        );
      }
    }

    return dispatchNotFound(
      Object.freeze({
        params: emptyParameters,
        pathname: target.pathname,
        queryString: target.queryString,
        request,
      }),
    );
  };
  const routes = Object.freeze(compiledRoutes.map((route) => route.info).sort(compareRouteInfo));

  return Object.freeze({ findAllowedMethods, handle, match, routes });
}
