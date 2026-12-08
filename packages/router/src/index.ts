import {
  composeMiddleware,
  createValidationMiddleware,
  emptyResponse,
  getCachedBody,
  getValidatedData,
  htmlResponse,
  jsonResponse,
  parseQueryString,
  parseRequestBody,
  readBodyBuffer,
  readJsonBody,
  readMultipartBody,
  readTextBody,
  readUrlEncodedBody,
  redirectResponse,
  setCachedBody,
  streamResponse,
  textResponse,
  type BodyReaderOptions,
  type HttpHandler,
  type HttpMiddleware,
  type HttpRequest,
  type HttpResponse,
  type HttpResponseInit,
  type InferSchemaOutput,
  type JsonBodyOptions,
  type MultipartBodyOptions,
  type MultipartData,
  type ParseBodyOptions,
  type SchemaValidator,
  type TextBodyOptions,
  type TypedHttpResponse,
  type UrlEncodedBodyOptions,
  type ValidatedRequestData,
} from "@rovixjs/http";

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

export type ExtractRouteParams<TPath extends string> = string extends TPath
  ? RouteParameters
  : [ExtractParamNames<TPath>] extends [never]
    ? RouteParameters
    : Readonly<{ [K in ExtractParamNames<TPath>]: string }>;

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

export interface RouteSchemaDefinition<
  TBodySchema extends SchemaValidator<unknown, unknown> | undefined =
    SchemaValidator<unknown, unknown> | undefined,
  TQuerySchema extends SchemaValidator<unknown, unknown> | undefined =
    SchemaValidator<unknown, unknown> | undefined,
  TParamsSchema extends SchemaValidator<unknown, unknown> | undefined =
    SchemaValidator<unknown, unknown> | undefined,
  THeadersSchema extends SchemaValidator<unknown, unknown> | undefined =
    SchemaValidator<unknown, unknown> | undefined,
> {
  readonly body?: TBodySchema;
  readonly headers?: THeadersSchema;
  readonly params?: TParamsSchema;
  readonly query?: TQuerySchema;
}

export type InferSchemaValidatedData<TSchema> =
  TSchema extends RouteSchemaDefinition<
    infer TBodySchema,
    infer TQuerySchema,
    infer TParamsSchema,
    infer THeadersSchema
  >
    ? ValidatedRequestData<
        TBodySchema extends SchemaValidator<unknown, unknown>
          ? InferSchemaOutput<TBodySchema>
          : unknown,
        TQuerySchema extends SchemaValidator<unknown, unknown>
          ? InferSchemaOutput<TQuerySchema>
          : unknown,
        TParamsSchema extends SchemaValidator<unknown, unknown>
          ? InferSchemaOutput<TParamsSchema>
          : unknown,
        THeadersSchema extends SchemaValidator<unknown, unknown>
          ? InferSchemaOutput<THeadersSchema>
          : unknown
      >
    : ValidatedRequestData;

type MergeValidatedData<
  A extends ValidatedRequestData,
  B extends ValidatedRequestData,
> = ValidatedRequestData<
  unknown extends A["body"] ? B["body"] : A["body"],
  unknown extends A["query"] ? B["query"] : A["query"],
  unknown extends A["params"] ? B["params"] : A["params"],
  unknown extends A["headers"] ? B["headers"] : A["headers"]
>;

export type InferMiddlewareValidatedData<TMiddleware extends readonly unknown[]> =
  TMiddleware extends readonly [infer First, ...infer Rest]
    ? First extends { readonly __validatedType?: infer V extends ValidatedRequestData }
      ? MergeValidatedData<V, InferMiddlewareValidatedData<Rest>>
      : InferMiddlewareValidatedData<Rest>
    : ValidatedRequestData;

export type InferRouteValidatedData<
  TSchema,
  TMiddleware extends readonly unknown[] = readonly [],
> = [TSchema] extends [undefined]
  ? InferMiddlewareValidatedData<TMiddleware>
  : TSchema extends RouteSchemaDefinition
    ? InferSchemaValidatedData<TSchema>
    : InferMiddlewareValidatedData<TMiddleware>;

export interface RouteContext<
  TRequest extends HttpRequest = HttpRequest,
  TParams extends RouteParameters = RouteParameters,
  TValidated extends ValidatedRequestData = ValidatedRequestData,
> {
  readonly allowedMethods?: readonly string[] | undefined;
  body?: unknown;
  readonly container?: unknown;
  readonly headers: TRequest["headers"];
  readonly logger?: unknown;
  readonly metadata: RouteMetadata;
  readonly method: string;
  readonly metrics?: unknown;
  readonly params: TParams;
  readonly pathname: string;
  readonly query: Readonly<Record<string, string | readonly string[]>>;
  readonly queryString: string;
  readonly raw?: unknown;
  readonly request: TRequest;
  readonly route?: RouteInfo | undefined;
  readonly signal: AbortSignal;
  readonly span?: unknown;
  readonly state: Record<string, unknown>;
  readonly trace?: unknown;
  readonly url: string;
  readonly validated: TValidated;

  empty(init?: HttpResponseInit | number): HttpResponse;
  getHeader(name: string): string | undefined;
  getParam<K extends keyof TParams>(name: K): TParams[K];
  getParam(name: string): string | undefined;
  getQuery(name: string): string | undefined;
  getQueryAll(name: string): readonly string[];
  html(data: string, init?: HttpResponseInit | number): HttpResponse;
  json<TData = unknown>(data: TData, init?: HttpResponseInit | number): TypedHttpResponse<TData>;
  parseBody<T = unknown>(options?: ParseBodyOptions): Promise<T>;
  readBody(options?: BodyReaderOptions): Promise<Buffer>;
  readJson<T = unknown>(options?: JsonBodyOptions): Promise<T>;
  readMultipart(options?: MultipartBodyOptions): Promise<MultipartData>;
  readText(options?: TextBodyOptions): Promise<string>;
  readUrlEncoded<T = Record<string, string | readonly string[]>>(
    options?: UrlEncodedBodyOptions,
  ): Promise<T>;
  redirect(location: string, init?: HttpResponseInit | number): HttpResponse;
  stream(
    stream: AsyncIterable<string | Uint8Array>,
    init?: HttpResponseInit | number,
  ): HttpResponse;
  text(data: string, init?: HttpResponseInit | number): HttpResponse;
}

export type HandlerContext<
  TRequest extends HttpRequest = HttpRequest,
  TParams extends RouteParameters = RouteParameters,
  TValidated extends ValidatedRequestData = ValidatedRequestData,
> = RouteContext<TRequest, TParams, TValidated>;

export type RouteHandler<
  TRequest extends HttpRequest = HttpRequest,
  TParams extends RouteParameters = RouteParameters,
  TValidated extends ValidatedRequestData = ValidatedRequestData,
> = (
  context: HandlerContext<TRequest, TParams, TValidated>,
) => HttpResponse | Promise<HttpResponse>;

export type RouteMiddleware<
  TRequest extends HttpRequest = HttpRequest,
  TParams extends RouteParameters = RouteParameters,
> = HttpMiddleware<HandlerContext<TRequest, TParams>>;

export interface RouteRegistrationOptions<
  TRequest extends HttpRequest = HttpRequest,
  TParams extends RouteParameters = RouteParameters,
  TSchema extends RouteSchemaDefinition | undefined = RouteSchemaDefinition | undefined,
  TMiddleware extends readonly RouteMiddleware<TRequest, TParams>[] = readonly RouteMiddleware<
    TRequest,
    TParams
  >[],
> {
  readonly id?: string | undefined;
  readonly metadata?: RouteMetadata | undefined;
  readonly middleware?: TMiddleware | undefined;
  readonly schema?: TSchema | undefined;
}

export interface RouteGroupOptions<TRequest extends HttpRequest = HttpRequest> {
  readonly middleware?: readonly RouteMiddleware<TRequest>[] | undefined;
}

export type RouteMethodNotAllowedHandler<TRequest extends HttpRequest = HttpRequest> = (
  context: HandlerContext<TRequest>,
  allowedMethods: readonly string[],
) => HttpResponse | Promise<HttpResponse>;

export interface RouterOptions<TRequest extends HttpRequest = HttpRequest> {
  readonly autoHead?: boolean | undefined;
  readonly autoOptions?: boolean | undefined;
  readonly container?: unknown;
  readonly logger?: unknown;
  readonly methodNotAllowed?: boolean | RouteMethodNotAllowedHandler<TRequest> | undefined;
  readonly notFound?: RouteHandler<TRequest> | undefined;
  readonly trailingSlash?: "ignore" | "strict" | undefined;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type ClassConstructor<T = unknown> = new (...args: any[]) => T;

export type ControllerActionKeys<TController> = {
  [K in keyof TController & string]: TController[K] extends (
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    context: any,
  ) => HttpResponse | Promise<HttpResponse>
    ? K
    : never;
}[keyof TController & string];

export type ExtractRouteKeyPath<TKey extends string> = TKey extends `${string} ${infer TPath}`
  ? TPath
  : string;

export interface ControllerActionOptions<
  TRequest extends HttpRequest = HttpRequest,
  TAction extends string = string,
  TParams extends RouteParameters = RouteParameters,
  TSchema extends RouteSchemaDefinition | undefined = RouteSchemaDefinition | undefined,
> {
  readonly action?: TAction | undefined;
  readonly handler?: RouteHandler<TRequest, TParams, InferSchemaValidatedData<TSchema>> | undefined;
  readonly id?: string | undefined;
  readonly metadata?: RouteMetadata | undefined;
  readonly middleware?: readonly RouteMiddleware<TRequest, TParams>[] | undefined;
  readonly schema?: TSchema | undefined;
}

export type ControllerActionDefinition<
  TRequest extends HttpRequest = HttpRequest,
  TAction extends string = string,
  TParams extends RouteParameters = RouteParameters,
> = TAction | RouteHandler<TRequest, TParams> | ControllerActionOptions<TRequest, TAction, TParams>;

export type ControllerActionMap<
  TRequest extends HttpRequest = HttpRequest,
  TAction extends string = string,
> = Readonly<Record<string, ControllerActionDefinition<TRequest, TAction>>>;

export type ControllerRoutes<
  TController extends object,
  TRequest extends HttpRequest = HttpRequest,
> = ControllerActionMap<TRequest, ControllerActionKeys<TController>>;

export type TypedControllerRouteMap<
  TRequest extends HttpRequest,
  TController,
  TRoutes extends Record<string, unknown>,
> = {
  readonly [K in keyof TRoutes & string]: TRoutes[K] extends {
    readonly schema: infer TSchema extends RouteSchemaDefinition;
  }
    ? TRoutes[K] extends { readonly action: unknown }
      ? [TController] extends [never]
        ? never
        : {
            readonly action: ControllerActionKeys<TController>;
            readonly id?: string | undefined;
            readonly metadata?: RouteMetadata | undefined;
            readonly middleware?:
              | readonly RouteMiddleware<TRequest, ExtractRouteParams<ExtractRouteKeyPath<K>>>[]
              | undefined;
            readonly schema: TSchema;
          }
      : {
          readonly handler: RouteHandler<
            TRequest,
            ExtractRouteParams<ExtractRouteKeyPath<K>>,
            InferSchemaValidatedData<TSchema>
          >;
          readonly id?: string | undefined;
          readonly metadata?: RouteMetadata | undefined;
          readonly middleware?:
            | readonly RouteMiddleware<TRequest, ExtractRouteParams<ExtractRouteKeyPath<K>>>[]
            | undefined;
          readonly schema: TSchema;
        }
    : TRoutes[K] extends string
      ? [TController] extends [never]
        ? never
        : ControllerActionKeys<TController>
      : TRoutes[K] extends { readonly action: unknown }
        ? [TController] extends [never]
          ? never
          : {
              readonly action: ControllerActionKeys<TController>;
              readonly id?: string | undefined;
              readonly metadata?: RouteMetadata | undefined;
              readonly middleware?:
                | readonly RouteMiddleware<TRequest, ExtractRouteParams<ExtractRouteKeyPath<K>>>[]
                | undefined;
            }
        : | ([TController] extends [never] ? never : ControllerActionKeys<TController>)
          | RouteHandler<TRequest, ExtractRouteParams<ExtractRouteKeyPath<K>>>
          | ControllerActionOptions<
              TRequest,
              [TController] extends [never] ? never : ControllerActionKeys<TController>,
              ExtractRouteParams<ExtractRouteKeyPath<K>>
            >;
};

export interface ControllerOptions<
  TRequest extends HttpRequest = HttpRequest,
  TController extends object = object,
  TRoutes extends Record<string, unknown> = ControllerActionMap<TRequest>,
> {
  readonly container?: unknown;
  readonly middleware?: readonly RouteMiddleware<TRequest>[] | undefined;
  readonly prefix?: string | undefined;
  readonly routes?:
    | TypedControllerRouteMap<TRequest, TController, TRoutes>
    | ((routes: RouteRegistry<TRequest>) => void)
    | undefined;
}

export const CONTROLLER_DEFINITION_BRAND = Symbol.for("rovix.controller_definition");

export interface ControllerDefinition<TRequest extends HttpRequest = HttpRequest> {
  readonly [CONTROLLER_DEFINITION_BRAND]?: true | undefined;
  readonly middleware?: readonly RouteMiddleware<TRequest>[] | undefined;
  readonly name?: string | undefined;
  readonly prefix?: string | undefined;
  register(routes: RouteRegistry<TRequest>, container?: unknown): void;
}

type RouteConfigure<TRequest extends HttpRequest> = (routes: RouteRegistry<TRequest>) => void;

type ValidateStaticRoutes<TClass, TController extends object> = TClass extends {
  readonly routes: infer TRoutes;
}
  ? TRoutes extends Readonly<Record<string, unknown>>
    ? {
        readonly [K in keyof TRoutes]: TRoutes[K] extends string
          ? string extends TRoutes[K]
            ? TRoutes[K]
            : ControllerActionKeys<TController>
          : TRoutes[K] extends { readonly action: infer TAct extends string }
            ? string extends TAct
              ? TRoutes[K]
              : Omit<TRoutes[K], "action"> & {
                  readonly action: ControllerActionKeys<TController>;
                }
            : TRoutes[K];
      }
    : unknown
  : unknown;

type ControllerTarget<TRequest extends HttpRequest, TController extends object> =
  | ControllerDefinition<TRequest>
  | ClassConstructor<TController>
  | TController
  | ((routes: RouteRegistry<TRequest>) => void);

type ResolveControllerType<TTarget, TFallback extends object> =
  TTarget extends ClassConstructor<infer TInst extends object>
    ? TInst
    : TTarget extends ControllerDefinition
      ? TFallback
      : TTarget extends (...args: never[]) => void
        ? TFallback
        : TTarget extends object
          ? TTarget
          : TFallback;

export interface RouteRegistry<TRequest extends HttpRequest = HttpRequest> {
  all<TPath extends string = string>(
    path: TPath,
    handler: RouteHandler<TRequest, ExtractRouteParams<TPath>>,
  ): void;
  all<
    TPath extends string = string,
    TSchema extends RouteSchemaDefinition | undefined = undefined,
    const TMiddleware extends readonly RouteMiddleware<TRequest, ExtractRouteParams<TPath>>[] =
      readonly RouteMiddleware<TRequest, ExtractRouteParams<TPath>>[],
  >(
    path: TPath,
    options: RouteRegistrationOptions<TRequest, ExtractRouteParams<TPath>, TSchema, TMiddleware>,
    handler: RouteHandler<
      TRequest,
      ExtractRouteParams<TPath>,
      InferRouteValidatedData<TSchema, TMiddleware>
    >,
  ): void;
  controller<
    TController extends object = object,
    TTarget extends ControllerTarget<TRequest, TController> = ControllerTarget<
      TRequest,
      TController
    >,
    TRoutes extends Record<string, unknown> = ControllerActionMap<TRequest>,
  >(
    controller: TTarget &
      (TTarget extends ClassConstructor<infer TInst extends object>
        ? ValidateStaticRoutes<TTarget, TInst>
        : unknown),
    options?: ControllerOptions<TRequest, ResolveControllerType<TTarget, TController>, TRoutes>,
  ): void;
  delete<TPath extends string = string>(
    path: TPath,
    handler: RouteHandler<TRequest, ExtractRouteParams<TPath>>,
  ): void;
  delete<
    TPath extends string = string,
    TSchema extends RouteSchemaDefinition | undefined = undefined,
    const TMiddleware extends readonly RouteMiddleware<TRequest, ExtractRouteParams<TPath>>[] =
      readonly RouteMiddleware<TRequest, ExtractRouteParams<TPath>>[],
  >(
    path: TPath,
    options: RouteRegistrationOptions<TRequest, ExtractRouteParams<TPath>, TSchema, TMiddleware>,
    handler: RouteHandler<
      TRequest,
      ExtractRouteParams<TPath>,
      InferRouteValidatedData<TSchema, TMiddleware>
    >,
  ): void;
  get<TPath extends string = string>(
    path: TPath,
    handler: RouteHandler<TRequest, ExtractRouteParams<TPath>>,
  ): void;
  get<
    TPath extends string = string,
    TSchema extends RouteSchemaDefinition | undefined = undefined,
    const TMiddleware extends readonly RouteMiddleware<TRequest, ExtractRouteParams<TPath>>[] =
      readonly RouteMiddleware<TRequest, ExtractRouteParams<TPath>>[],
  >(
    path: TPath,
    options: RouteRegistrationOptions<TRequest, ExtractRouteParams<TPath>, TSchema, TMiddleware>,
    handler: RouteHandler<
      TRequest,
      ExtractRouteParams<TPath>,
      InferRouteValidatedData<TSchema, TMiddleware>
    >,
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
  head<
    TPath extends string = string,
    TSchema extends RouteSchemaDefinition | undefined = undefined,
    const TMiddleware extends readonly RouteMiddleware<TRequest, ExtractRouteParams<TPath>>[] =
      readonly RouteMiddleware<TRequest, ExtractRouteParams<TPath>>[],
  >(
    path: TPath,
    options: RouteRegistrationOptions<TRequest, ExtractRouteParams<TPath>, TSchema, TMiddleware>,
    handler: RouteHandler<
      TRequest,
      ExtractRouteParams<TPath>,
      InferRouteValidatedData<TSchema, TMiddleware>
    >,
  ): void;
  on<TPath extends string = string>(
    methods: string | readonly string[],
    path: TPath,
    handler: RouteHandler<TRequest, ExtractRouteParams<TPath>>,
  ): void;
  on<
    TPath extends string = string,
    TSchema extends RouteSchemaDefinition | undefined = undefined,
    const TMiddleware extends readonly RouteMiddleware<TRequest, ExtractRouteParams<TPath>>[] =
      readonly RouteMiddleware<TRequest, ExtractRouteParams<TPath>>[],
  >(
    methods: string | readonly string[],
    path: TPath,
    options: RouteRegistrationOptions<TRequest, ExtractRouteParams<TPath>, TSchema, TMiddleware>,
    handler: RouteHandler<
      TRequest,
      ExtractRouteParams<TPath>,
      InferRouteValidatedData<TSchema, TMiddleware>
    >,
  ): void;
  options<TPath extends string = string>(
    path: TPath,
    handler: RouteHandler<TRequest, ExtractRouteParams<TPath>>,
  ): void;
  options<
    TPath extends string = string,
    TSchema extends RouteSchemaDefinition | undefined = undefined,
    const TMiddleware extends readonly RouteMiddleware<TRequest, ExtractRouteParams<TPath>>[] =
      readonly RouteMiddleware<TRequest, ExtractRouteParams<TPath>>[],
  >(
    path: TPath,
    options: RouteRegistrationOptions<TRequest, ExtractRouteParams<TPath>, TSchema, TMiddleware>,
    handler: RouteHandler<
      TRequest,
      ExtractRouteParams<TPath>,
      InferRouteValidatedData<TSchema, TMiddleware>
    >,
  ): void;
  patch<TPath extends string = string>(
    path: TPath,
    handler: RouteHandler<TRequest, ExtractRouteParams<TPath>>,
  ): void;
  patch<
    TPath extends string = string,
    TSchema extends RouteSchemaDefinition | undefined = undefined,
    const TMiddleware extends readonly RouteMiddleware<TRequest, ExtractRouteParams<TPath>>[] =
      readonly RouteMiddleware<TRequest, ExtractRouteParams<TPath>>[],
  >(
    path: TPath,
    options: RouteRegistrationOptions<TRequest, ExtractRouteParams<TPath>, TSchema, TMiddleware>,
    handler: RouteHandler<
      TRequest,
      ExtractRouteParams<TPath>,
      InferRouteValidatedData<TSchema, TMiddleware>
    >,
  ): void;
  post<TPath extends string = string>(
    path: TPath,
    handler: RouteHandler<TRequest, ExtractRouteParams<TPath>>,
  ): void;
  post<
    TPath extends string = string,
    TSchema extends RouteSchemaDefinition | undefined = undefined,
    const TMiddleware extends readonly RouteMiddleware<TRequest, ExtractRouteParams<TPath>>[] =
      readonly RouteMiddleware<TRequest, ExtractRouteParams<TPath>>[],
  >(
    path: TPath,
    options: RouteRegistrationOptions<TRequest, ExtractRouteParams<TPath>, TSchema, TMiddleware>,
    handler: RouteHandler<
      TRequest,
      ExtractRouteParams<TPath>,
      InferRouteValidatedData<TSchema, TMiddleware>
    >,
  ): void;
  put<TPath extends string = string>(
    path: TPath,
    handler: RouteHandler<TRequest, ExtractRouteParams<TPath>>,
  ): void;
  put<
    TPath extends string = string,
    TSchema extends RouteSchemaDefinition | undefined = undefined,
    const TMiddleware extends readonly RouteMiddleware<TRequest, ExtractRouteParams<TPath>>[] =
      readonly RouteMiddleware<TRequest, ExtractRouteParams<TPath>>[],
  >(
    path: TPath,
    options: RouteRegistrationOptions<TRequest, ExtractRouteParams<TPath>, TSchema, TMiddleware>,
    handler: RouteHandler<
      TRequest,
      ExtractRouteParams<TPath>,
      InferRouteValidatedData<TSchema, TMiddleware>
    >,
  ): void;
  registerController<
    TController extends object = object,
    TTarget extends ControllerTarget<TRequest, TController> = ControllerTarget<
      TRequest,
      TController
    >,
    TRoutes extends Record<string, unknown> = ControllerActionMap<TRequest>,
  >(
    controller: TTarget &
      (TTarget extends ClassConstructor<infer TInst extends object>
        ? ValidateStaticRoutes<TTarget, TInst>
        : unknown),
    options?: ControllerOptions<TRequest, ResolveControllerType<TTarget, TController>, TRoutes>,
  ): void;
  use(
    ...middleware: readonly (RouteMiddleware<TRequest> | HttpMiddleware<RouteContext<TRequest>>)[]
  ): void;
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
  TSchema extends RouteSchemaDefinition | undefined = RouteSchemaDefinition | undefined,
  TMiddleware extends readonly RouteMiddleware<TRequest, TParams>[] = readonly RouteMiddleware<
    TRequest,
    TParams
  >[],
> =
  | RouteHandler<TRequest, TParams, InferRouteValidatedData<TSchema, TMiddleware>>
  | RouteRegistrationOptions<TRequest, TParams, TSchema, TMiddleware>;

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

const emptyArray: readonly string[] = Object.freeze([]);
const emptyMetadata: RouteMetadata = Object.freeze(Object.create(null) as Record<string, unknown>);
const DISPOSE_REQUEST_SCOPE = Symbol("rovix.router.disposeRequestScope");

interface RequestScopeContainerLike {
  dispose(signal?: AbortSignal): Promise<void> | void;
  get(token: unknown): unknown;
  has(token: unknown): boolean;
}

interface RequestScopedContainerFactoryLike {
  createRequestScope(): RequestScopeContainerLike;
}

export class DefaultHandlerContext<
  TRequest extends HttpRequest = HttpRequest,
  TParams extends RouteParameters = RouteParameters,
  TValidated extends ValidatedRequestData = ValidatedRequestData,
> implements HandlerContext<TRequest, TParams, TValidated> {
  readonly allowedMethods?: readonly string[] | undefined;
  readonly params: TParams;
  readonly pathname: string;
  readonly queryString: string;
  readonly request: TRequest;
  readonly route?: RouteInfo | undefined;
  readonly #extra?: { container?: unknown; logger?: unknown } | undefined;
  #body?: unknown;
  #query?: Readonly<Record<string, string | readonly string[]>> | undefined;
  #requestScope?: RequestScopeContainerLike | undefined;
  #state?: Record<string, unknown> | undefined;

  constructor(
    request: TRequest,
    pathname: string,
    queryString: string,
    params: TParams,
    route?: RouteInfo,
    allowedMethods?: readonly string[],
    extra?: { container?: unknown; logger?: unknown },
  ) {
    this.request = request;
    this.pathname = pathname;
    this.queryString = queryString;
    this.params = params;
    this.route = route;
    this.allowedMethods = allowedMethods;
    this.#extra = extra;
  }

  get method(): string {
    return this.request.method;
  }

  get url(): string {
    return this.request.url;
  }

  get headers(): TRequest["headers"] {
    return this.request.headers;
  }

  get signal(): AbortSignal {
    return this.request.signal;
  }

  get raw(): unknown {
    return (this.request as unknown as { raw?: unknown }).raw;
  }

  get metadata(): RouteMetadata {
    return this.route?.metadata ?? emptyMetadata;
  }

  get query(): Readonly<Record<string, string | readonly string[]>> {
    if (this.#query === undefined) {
      this.#query = parseQueryString(this.queryString);
    }
    return this.#query;
  }

  get state(): Record<string, unknown> {
    if (this.#state === undefined) {
      this.#state = Object.create(null) as Record<string, unknown>;
    }
    return this.#state;
  }

  get logger(): unknown {
    return (this.request as unknown as { logger?: unknown }).logger ?? this.#extra?.logger;
  }

  get trace(): unknown {
    return (this.request as unknown as { trace?: unknown }).trace;
  }

  get span(): unknown {
    return (this.request as unknown as { span?: unknown }).span;
  }

  get metrics(): unknown {
    return (this.request as unknown as { metrics?: unknown }).metrics;
  }

  get container(): unknown {
    const base = this.#extra?.container;
    if (
      base !== undefined &&
      base !== null &&
      typeof (base as { createRequestScope?: unknown }).createRequestScope === "function"
    ) {
      if (this.#requestScope === undefined) {
        this.#requestScope = (base as RequestScopedContainerFactoryLike).createRequestScope();
      }
      return this.#requestScope;
    }
    return base;
  }

  [DISPOSE_REQUEST_SCOPE](signal?: AbortSignal): Promise<void> | void {
    if (this.#requestScope !== undefined) {
      const scope = this.#requestScope;
      this.#requestScope = undefined;
      return scope.dispose(signal);
    }
    return undefined;
  }

  get validated(): TValidated {
    return getValidatedData<TValidated>(this);
  }

  getQuery(name: string): string | undefined {
    const val = this.query[name];
    if (typeof val === "string") {
      return val;
    }
    if (Array.isArray(val)) {
      const first: unknown = val[0];
      return typeof first === "string" ? first : undefined;
    }
    return undefined;
  }

  getQueryAll(name: string): readonly string[] {
    const val = this.query[name];
    if (val === undefined) {
      return emptyArray;
    }
    return Array.isArray(val) ? (val as readonly string[]) : [val as string];
  }

  getParam<K extends keyof TParams>(name: K): TParams[K];
  getParam(name: string): string | undefined;
  getParam(name: string): string | undefined {
    return (this.params as Record<string, string | undefined>)[name];
  }

  getHeader(name: string): string | undefined {
    const lower = name.toLowerCase();
    const headers = this.request.headers;
    const direct = headers[lower];
    if (direct !== undefined) {
      return Array.isArray(direct) ? direct.join(", ") : (direct as string);
    }
    for (const key of Object.keys(headers)) {
      if (key.toLowerCase() === lower) {
        const val = headers[key];
        return Array.isArray(val) ? val.join(", ") : (val as string | undefined);
      }
    }
    return undefined;
  }

  json<TData = unknown>(data: TData, init?: HttpResponseInit | number): TypedHttpResponse<TData> {
    return jsonResponse(data, init);
  }

  text(data: string, init?: HttpResponseInit | number): HttpResponse {
    return textResponse(data, init);
  }

  html(data: string, init?: HttpResponseInit | number): HttpResponse {
    return htmlResponse(data, init);
  }

  empty(init?: HttpResponseInit | number): HttpResponse {
    return emptyResponse(init);
  }

  redirect(location: string, init?: HttpResponseInit | number): HttpResponse {
    return redirectResponse(location, init);
  }

  stream(
    stream: AsyncIterable<string | Uint8Array>,
    init?: HttpResponseInit | number,
  ): HttpResponse {
    return streamResponse(stream, init);
  }

  get body(): unknown {
    return this.#body ?? getCachedBody(this.request);
  }

  set body(value: unknown) {
    this.#body = value;
    setCachedBody(this.request, value);
  }

  async readBody(options?: BodyReaderOptions): Promise<Buffer> {
    return readBodyBuffer(this.request, options);
  }

  async readText(options?: TextBodyOptions): Promise<string> {
    const result = await readTextBody(this.request, options);
    this.body = result;
    return result;
  }

  async readJson<T = unknown>(options?: JsonBodyOptions): Promise<T> {
    const result = await readJsonBody<T>(this.request, options);
    this.body = result;
    return result;
  }

  async readUrlEncoded<T = Record<string, string | readonly string[]>>(
    options?: UrlEncodedBodyOptions,
  ): Promise<T> {
    const result = await readUrlEncodedBody<T>(this.request, options);
    this.body = result;
    return result;
  }

  async readMultipart(options?: MultipartBodyOptions): Promise<MultipartData> {
    const result = await readMultipartBody(this.request, options);
    this.body = result;
    return result;
  }

  async parseBody<T = unknown>(options?: ParseBodyOptions): Promise<T> {
    const result = await parseRequestBody<T>(this.request, options);
    this.body = result;
    return result;
  }
}

function isConstructor(fn: unknown): fn is ClassConstructor {
  if (typeof fn !== "function") {
    return false;
  }
  const str = Function.prototype.toString.call(fn);
  if (str.startsWith("class ")) {
    return true;
  }
  const proto = (fn as { prototype?: unknown }).prototype;
  if (proto !== null && typeof proto === "object") {
    const desc = Object.getOwnPropertyDescriptor(fn, "prototype");
    if (desc !== undefined && desc.writable === false) {
      return true;
    }
  }
  return false;
}

function isControllerDefinition<TRequest extends HttpRequest>(
  value: unknown,
): value is ControllerDefinition<TRequest> {
  return (
    typeof value === "object" &&
    value !== null &&
    (CONTROLLER_DEFINITION_BRAND in value ||
      typeof (value as { register?: unknown }).register === "function")
  );
}

export function defineController<TRequest extends HttpRequest = HttpRequest>(
  definition: (routes: RouteRegistry<TRequest>) => void,
): ControllerDefinition<TRequest>;
export function defineController<
  TRequest extends HttpRequest = HttpRequest,
  TController extends object = object,
  TRoutes extends Record<string, unknown> = ControllerActionMap<TRequest>,
>(definition: {
  readonly controller: ClassConstructor<TController> | TController;
  readonly middleware?: readonly RouteMiddleware<TRequest>[] | undefined;
  readonly name?: string | undefined;
  readonly prefix?: string | undefined;
  readonly routes:
    | TypedControllerRouteMap<TRequest, TController, TRoutes>
    | ((routes: RouteRegistry<TRequest>) => void);
}): ControllerDefinition<TRequest>;
export function defineController<
  TRequest extends HttpRequest = HttpRequest,
  TRoutes extends Record<string, unknown> = Record<string, unknown>,
>(definition: {
  readonly controller?: undefined;
  readonly middleware?: readonly RouteMiddleware<TRequest>[] | undefined;
  readonly name?: string | undefined;
  readonly prefix?: string | undefined;
  readonly routes:
    TypedControllerRouteMap<TRequest, never, TRoutes> | ((routes: RouteRegistry<TRequest>) => void);
}): ControllerDefinition<TRequest>;
export function defineController<TRequest extends HttpRequest = HttpRequest>(
  definition:
    | {
        readonly controller?: ClassConstructor | object | undefined;
        readonly middleware?: readonly RouteMiddleware<TRequest>[] | undefined;
        readonly name?: string | undefined;
        readonly prefix?: string | undefined;
        readonly routes:
          ControllerActionMap<TRequest> | ((routes: RouteRegistry<TRequest>) => void);
      }
    | ((routes: RouteRegistry<TRequest>) => void),
): ControllerDefinition<TRequest> {
  if (typeof definition === "function") {
    return Object.freeze({
      [CONTROLLER_DEFINITION_BRAND]: true as const,
      register: (routes: RouteRegistry<TRequest>) => {
        definition(routes);
      },
    });
  }

  const { controller, middleware, name, prefix, routes } = definition;

  const result: ControllerDefinition<TRequest> = Object.freeze({
    [CONTROLLER_DEFINITION_BRAND]: true as const,
    ...(middleware !== undefined ? { middleware: Object.freeze([...middleware]) } : {}),
    ...(name !== undefined ? { name } : {}),
    ...(prefix !== undefined ? { prefix } : {}),
    register: (routesRegistry: RouteRegistry<TRequest>, container?: unknown) => {
      if (typeof routes === "function") {
        routes(routesRegistry);
        return;
      }
      registerControllerInternal(routesRegistry, controller ?? {}, {
        ...(container !== undefined ? { container } : {}),
        routes,
      });
    },
  });

  return result;
}

function mergePrefixes(prefix1?: string, prefix2?: string): string | undefined {
  const p1 =
    prefix1 !== undefined && prefix1.trim().length > 0
      ? prefix1.startsWith("/")
        ? prefix1
        : `/${prefix1}`
      : undefined;
  const p2 =
    prefix2 !== undefined && prefix2.trim().length > 0
      ? prefix2.startsWith("/")
        ? prefix2
        : `/${prefix2}`
      : undefined;

  if (p1 !== undefined && p2 !== undefined) {
    return combinePaths(p1, p2);
  }
  return p1 ?? p2;
}

export function registerController<
  TRequest extends HttpRequest = HttpRequest,
  TController extends object = object,
  TTarget extends ControllerTarget<TRequest, TController> = ControllerTarget<TRequest, TController>,
  TRoutes extends Record<string, unknown> = ControllerActionMap<TRequest>,
>(
  routes: RouteRegistry<TRequest>,
  controller: TTarget &
    (TTarget extends ClassConstructor<infer TInst extends object>
      ? ValidateStaticRoutes<TTarget, TInst>
      : unknown),
  options?: ControllerOptions<TRequest, ResolveControllerType<TTarget, TController>, TRoutes>,
): void;
export function registerController<TRequest extends HttpRequest = HttpRequest>(
  routes: RouteRegistry<TRequest>,
  controller:
    | ControllerDefinition<TRequest>
    | ClassConstructor
    | object
    | ((routes: RouteRegistry<TRequest>) => void),
  options: ControllerOptions<TRequest> = {},
): void {
  registerControllerInternal(routes, controller, options as InternalControllerOptions<TRequest>);
}

interface InternalControllerOptions<TRequest extends HttpRequest = HttpRequest> {
  readonly container?: unknown;
  readonly middleware?: readonly RouteMiddleware<TRequest>[] | undefined;
  readonly prefix?: string | undefined;
  readonly routes?:
    ControllerActionMap<TRequest> | ((routes: RouteRegistry<TRequest>) => void) | undefined;
}

function registerControllerInternal<TRequest extends HttpRequest = HttpRequest>(
  routes: RouteRegistry<TRequest>,
  controller:
    | ControllerDefinition<TRequest>
    | ClassConstructor
    | object
    | ((routes: RouteRegistry<TRequest>) => void),
  options: InternalControllerOptions<TRequest> = {},
): void {
  if (typeof controller === "function" && !isConstructor(controller)) {
    const fn = controller as (routes: RouteRegistry<TRequest>) => void;
    if (options.prefix !== undefined) {
      routes.group(options.prefix, { middleware: options.middleware }, fn);
    } else {
      if (options.middleware !== undefined && options.middleware.length > 0) {
        routes.group("/", { middleware: options.middleware }, fn);
      } else {
        fn(routes);
      }
    }
    return;
  }

  if (isControllerDefinition(controller)) {
    const def = controller as ControllerDefinition<TRequest>;
    const combinedPrefix = mergePrefixes(options.prefix, def.prefix);
    const combinedMiddleware = [...(options.middleware ?? []), ...(def.middleware ?? [])];
    const groupOpts: RouteGroupOptions<TRequest> = {
      ...(combinedMiddleware.length > 0 ? { middleware: combinedMiddleware } : {}),
    };
    if (combinedPrefix !== undefined || combinedMiddleware.length > 0) {
      routes.group(combinedPrefix ?? "/", groupOpts, (group) => {
        def.register(group, options.container);
      });
    } else {
      def.register(routes, options.container);
    }
    return;
  }

  let instance: unknown;
  let controllerClass: ClassConstructor | undefined;

  if (typeof controller === "function" && isConstructor(controller)) {
    controllerClass = controller;
    const container = options.container as
      { get?: (token: unknown) => unknown; has?: (token: unknown) => boolean } | undefined;
    if (
      container !== undefined &&
      typeof container.has === "function" &&
      container.has(controllerClass) &&
      typeof container.get === "function"
    ) {
      instance = container.get(controllerClass);
    } else {
      const staticInject = (controllerClass as unknown as Record<string, unknown>)["inject"];
      const needsDependencies =
        controllerClass.length > 0 || (Array.isArray(staticInject) && staticInject.length > 0);
      if (needsDependencies) {
        throw new RouteDefinitionError(
          `Controller ${controllerClass.name} requires constructor dependencies but is not registered in the DI container. Register it in feature/application providers or pass an instantiated controller.`,
        );
      }
      try {
        instance = new controllerClass();
      } catch (cause) {
        throw new RouteDefinitionError(
          `Failed to instantiate controller ${controllerClass.name}. If it requires constructor dependencies, provide a DI container or pass an instantiated controller.`,
          cause,
        );
      }
    }
  } else if (typeof controller === "object") {
    instance = controller;
    controllerClass = (controller as { constructor?: ClassConstructor }).constructor;
  } else {
    throw new RouteDefinitionError(
      "Invalid controller: must be a function, class constructor, instance, or ControllerDefinition.",
    );
  }

  const staticClass = controllerClass as unknown as
    | {
        middleware?: readonly RouteMiddleware<TRequest>[];
        prefix?: string;
        routes?: ControllerActionMap<TRequest> | ((routes: RouteRegistry<TRequest>) => void);
      }
    | undefined;

  const prefix = mergePrefixes(options.prefix, staticClass?.prefix);
  const middleware = [...(options.middleware ?? []), ...(staticClass?.middleware ?? [])];
  const actionRoutes = options.routes ?? staticClass?.routes;

  const mount = (targetRoutes: RouteRegistry<TRequest>): void => {
    if (typeof (instance as { register?: unknown }).register === "function") {
      (instance as { register: (r: RouteRegistry<TRequest>) => void }).register(targetRoutes);
      return;
    }

    if (typeof actionRoutes === "function") {
      actionRoutes(targetRoutes);
      return;
    }

    if (actionRoutes !== undefined) {
      for (const [routeKey, routeDef] of Object.entries(actionRoutes)) {
        const match = /^([A-Za-z]+)\s+(\S+)$/.exec(routeKey.trim());
        if (match === null) {
          throw new RouteDefinitionError(
            `Invalid controller route key "${routeKey}". Expected format: "METHOD /path".`,
          );
        }
        const methodPart = match[1];
        const rawPathPart = match[2];
        if (methodPart === undefined || rawPathPart === undefined) {
          throw new RouteDefinitionError(
            `Invalid controller route key "${routeKey}". Expected format: "METHOD /path".`,
          );
        }
        const method = methodPart.toUpperCase();
        const path = rawPathPart.startsWith("/") ? rawPathPart : `/${rawPathPart}`;

        let actionName: string | undefined;
        let handler: RouteHandler<TRequest> | undefined;
        let routeMiddleware: readonly RouteMiddleware<TRequest>[] = [];
        let metadata: RouteMetadata | undefined;
        let id: string | undefined;
        let schema: RouteSchemaDefinition | undefined;

        if (typeof routeDef === "string") {
          actionName = routeDef;
        } else if (typeof routeDef === "function") {
          handler = routeDef;
        } else {
          actionName = routeDef.action;
          handler = routeDef.handler;
          routeMiddleware = routeDef.middleware ?? [];
          metadata = routeDef.metadata;
          id = routeDef.id;
          schema = routeDef.schema;
        }

        const regOptions: RouteRegistrationOptions<TRequest> = {
          ...(id !== undefined ? { id } : {}),
          ...(metadata !== undefined ? { metadata } : {}),
          middleware: routeMiddleware,
          ...(schema !== undefined ? { schema } : {}),
        };

        if (actionName !== undefined) {
          const actionMethod = (instance as Record<string, unknown>)[actionName];
          if (typeof actionMethod !== "function") {
            const className = controllerClass?.name ?? "Controller";
            throw new RouteDefinitionError(
              `Controller ${className} does not have a method named "${actionName}".`,
            );
          }
          const bound = (ctx: HandlerContext<TRequest>) =>
            (actionMethod as (c: unknown) => HttpResponse | Promise<HttpResponse>).call(
              instance,
              ctx,
            );

          targetRoutes.on(method, path, regOptions, bound);
        } else if (handler !== undefined) {
          targetRoutes.on(method, path, regOptions, handler);
        } else {
          throw new RouteDefinitionError(
            `Route "${routeKey}" must specify an action name or a handler function.`,
          );
        }
      }
      return;
    }

    throw new RouteDefinitionError(
      `Controller ${controllerClass?.name ?? "instance"} must provide routes, a register method, or static routes mapping.`,
    );
  };

  const mountGroupOptions: RouteGroupOptions<TRequest> = {
    ...(middleware.length > 0 ? { middleware } : {}),
  };
  if (prefix !== undefined || middleware.length > 0) {
    routes.group(prefix ?? "/", mountGroupOptions, mount);
  } else {
    mount(routes);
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
    const rawMiddleware = registration.options.middleware ?? [];

    assertMiddleware(rawMiddleware);

    const schemaMiddleware =
      registration.options.schema !== undefined
        ? (createValidationMiddleware(registration.options.schema) as RouteMiddleware<TRequest>)
        : undefined;
    const routeMiddleware =
      schemaMiddleware !== undefined ? [...rawMiddleware, schemaMiddleware] : rawMiddleware;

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

  controller<
    TController extends object = object,
    TTarget extends ControllerTarget<TRequest, TController> = ControllerTarget<
      TRequest,
      TController
    >,
    TRoutes extends Record<string, unknown> = ControllerActionMap<TRequest>,
  >(
    controller: TTarget &
      (TTarget extends ClassConstructor<infer TInst extends object>
        ? ValidateStaticRoutes<TTarget, TInst>
        : unknown),
    options?: ControllerOptions<TRequest, ResolveControllerType<TTarget, TController>, TRoutes>,
  ): void {
    this.registerController(controller, options);
  }

  registerController<
    TController extends object = object,
    TTarget extends ControllerTarget<TRequest, TController> = ControllerTarget<
      TRequest,
      TController
    >,
    TRoutes extends Record<string, unknown> = ControllerActionMap<TRequest>,
  >(
    controller: TTarget &
      (TTarget extends ClassConstructor<infer TInst extends object>
        ? ValidateStaticRoutes<TTarget, TInst>
        : unknown),
    options?: ControllerOptions<TRequest, ResolveControllerType<TTarget, TController>, TRoutes>,
  ): void {
    this.#assertOpen();
    registerController(this, controller, options);
  }

  use(
    ...middleware: readonly (RouteMiddleware<TRequest> | HttpMiddleware<RouteContext<TRequest>>)[]
  ): void {
    this.#assertOpen();
    assertMiddleware(middleware as readonly RouteMiddleware<TRequest>[]);
    this.#middleware.push(...(middleware as readonly RouteMiddleware<TRequest>[]));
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

  const extraContext = { container: options.container, logger: options.logger };
  const hasRequestScopeFactory =
    options.container !== undefined &&
    options.container !== null &&
    typeof (options.container as { createRequestScope?: unknown }).createRequestScope ===
      "function";

  const dispatchWithScope = async (
    dispatchFn: (context: DefaultHandlerContext<TRequest>) => Promise<HttpResponse> | HttpResponse,
    context: DefaultHandlerContext<TRequest>,
  ): Promise<HttpResponse> => {
    try {
      return await dispatchFn(context);
    } finally {
      const pending = context[DISPOSE_REQUEST_SCOPE](context.signal);
      if (pending !== undefined) {
        await pending;
      }
    }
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
      const context = new DefaultHandlerContext(
        request,
        target.pathname,
        target.queryString,
        matched.params,
        matched.route.info,
        undefined,
        extraContext,
      );
      if (!hasRequestScopeFactory) {
        return matched.route.dispatch(context);
      }
      return dispatchWithScope(matched.route.dispatch, context);
    }

    if (request.method === "HEAD" && options.autoHead) {
      const getMatched = find("GET", target);

      if (getMatched !== undefined) {
        const context = new DefaultHandlerContext(
          request,
          target.pathname,
          target.queryString,
          getMatched.params,
          getMatched.route.info,
          undefined,
          extraContext,
        );
        const response = hasRequestScopeFactory
          ? await dispatchWithScope(getMatched.route.dispatch, context)
          : await getMatched.route.dispatch(context);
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
        const context = new DefaultHandlerContext(
          request,
          target.pathname,
          target.queryString,
          emptyParameters,
          undefined,
          allowed,
          extraContext,
        );
        return hasRequestScopeFactory
          ? dispatchWithScope(dispatchAutoOptions, context)
          : dispatchAutoOptions(context);
      }
    }

    if (options.methodNotAllowed) {
      const allowed = findAllowedForTarget(target);

      if (allowed.length > 0) {
        const context = new DefaultHandlerContext(
          request,
          target.pathname,
          target.queryString,
          emptyParameters,
          undefined,
          allowed,
          extraContext,
        );
        return hasRequestScopeFactory
          ? dispatchWithScope(dispatchMethodNotAllowed, context)
          : dispatchMethodNotAllowed(context);
      }
    }

    const notFoundContext = new DefaultHandlerContext(
      request,
      target.pathname,
      target.queryString,
      emptyParameters,
      undefined,
      undefined,
      extraContext,
    );
    return hasRequestScopeFactory
      ? dispatchWithScope(dispatchNotFound, notFoundContext)
      : dispatchNotFound(notFoundContext);
  };
  const routes = Object.freeze(compiledRoutes.map((route) => route.info).sort(compareRouteInfo));

  return Object.freeze({ findAllowedMethods, handle, match, routes });
}

export {
  DEFAULT_MAX_BODY_BYTES,
  DEFAULT_MAX_FIELDS,
  DEFAULT_MAX_FIELDS_SIZE,
  DEFAULT_MAX_FILE_SIZE,
  DEFAULT_MAX_FILES,
  DEFAULT_MAX_MULTIPART_BYTES,
  bodyParser,
  createBodyParserMiddleware,
  getCachedBody,
  isJsonMediaType,
  isMultipartMediaType,
  isTextMediaType,
  isUrlEncodedMediaType,
  parseMediaType,
  parseMultipartBuffer,
  parseRequestBody,
  readBodyBuffer,
  readJsonBody,
  readMultipartBody,
  readTextBody,
  readUrlEncodedBody,
  sanitizeFilename,
  setCachedBody,
  validateMultipartBoundary,
  type BodyParserOptions,
  type BodyReaderOptions,
  type JsonBodyOptions,
  type MultipartBodyOptions,
  type MultipartData,
  type MultipartFile,
  type MultipartOptions,
  type ParseBodyOptions,
  type ParsedMediaType,
  type TextBodyOptions,
  type UrlEncodedBodyOptions,
} from "@rovixjs/http";
