import { lstat, readdir, readFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";

import { getCliVersion } from "../commands/version.js";
import { CLI_PROTOCOL_VERSION } from "../protocol.js";
import { assertSafePathWithinRoot, toPosixPath } from "../utils/path-safety.js";
import { resolveProjectContext } from "../utils/project-context.js";

import {
  extractNamesFromExpression,
  extractRouteParamsFromPath,
  findMatchingDelimiter,
  readObjectLiteralProperties,
  resolveStringExpression,
  splitTopLevelCommaSpans,
  tokenizeSource,
  trimTrailingTypeAssertion,
  type SourceToken,
} from "./ast.js";

import type {
  InspectDiagnostic,
  InspectedComponent,
  InspectedComponentKind,
  InspectedFeature,
  InspectedRoute,
  InspectedRouteSourceKind,
  InspectedToken,
  InspectOptions,
  InspectReport,
} from "../types.js";

const DEFAULT_MAX_FILES = 500;
const MAX_ALLOWED_FILES = 5000;
const MAX_FILE_SIZE_BYTES = 512 * 1024;
const IGNORED_DIRECTORIES = new Set([
  ".artifacts",
  ".git",
  ".next",
  ".turbo",
  "coverage",
  "dist",
  "node_modules",
]);
const SOURCE_EXTENSIONS = new Set([".ts", ".mts", ".js", ".mjs"]);

const HTTP_METHODS = new Set(["get", "post", "put", "patch", "delete", "head", "options", "all"]);

const DEFAULT_RECEIVERS = new Set(["routes", "router", "app", "server"]);

const SECRET_PATTERN =
  /((?:postgres|postgresql|mysql|mongodb(?:\+srv)?|redis|rediss):\/\/[^:\s"']+:[^@\s"']+@|Bearer\s+[A-Za-z0-9._-]+|(?:api[_-]?key|secret|password|token)\s*[:=]\s*["'][^"']{6,}["'])/gi;

export function redactInspectSecrets(text: string): string {
  return text.replace(SECRET_PATTERN, (match) => {
    if (match.includes("://")) {
      return match.replace(/:\/\/([^:\s"']+):([^@\s"']+)@/, "://$1:***@");
    }
    if (match.toLowerCase().startsWith("bearer ")) {
      return "Bearer ***";
    }
    return match.replace(/[:=]\s*["'][^"']+["']/, '="***"');
  });
}

function isSourceFile(fileName: string, includeTests: boolean): boolean {
  if (fileName.endsWith(".d.ts") || fileName.endsWith(".d.mts")) {
    return false;
  }
  if (!includeTests && /\.(?:test|spec)\.(?:ts|mts|js|mjs)$/.test(fileName)) {
    return false;
  }
  for (const ext of SOURCE_EXTENSIONS) {
    if (fileName.endsWith(ext)) {
      return true;
    }
  }
  return false;
}

function normalizeJoinedPath(prefix: string, path: string): string {
  const cleanPrefix = prefix === "/" ? "" : prefix.replace(/\/+$/, "");
  const cleanPath = path.startsWith("/") ? path : `/${path}`;
  const combined = `${cleanPrefix}${cleanPath}`;
  if (combined.length > 1 && combined.endsWith("/")) {
    return combined.slice(0, -1);
  }
  return combined || "/";
}

function inferComponentKindFromClass(
  name: string,
  filePath: string,
): InspectedComponentKind | undefined {
  if (name.endsWith("Controller") || /\.controller\.(?:ts|mts|js|mjs)$/.test(filePath)) {
    return "controller";
  }
  if (name.endsWith("Route") || /\.route\.(?:ts|mts|js|mjs)$/.test(filePath)) return "route";
  if (name.endsWith("Service") || /\.service\.(?:ts|mts|js|mjs)$/.test(filePath)) return "service";
  if (name.endsWith("Repository") || /\.repository\.(?:ts|mts|js|mjs)$/.test(filePath)) {
    return "repository";
  }
  if (name.endsWith("Middleware") || /\.middleware\.(?:ts|mts|js|mjs)$/.test(filePath)) {
    return "middleware";
  }
  if (name.endsWith("Guard") || /\.guard\.(?:ts|mts|js|mjs)$/.test(filePath)) return "guard";
  if (name.endsWith("Validator") || /\.validator\.(?:ts|mts|js|mjs)$/.test(filePath)) {
    return "validator";
  }
  return undefined;
}

interface ScanScope {
  readonly prefix: string;
  readonly receivers: ReadonlySet<string>;
  readonly defaultSourceKind: InspectedRouteSourceKind;
  readonly featureName?: string | undefined;
  readonly controllerName?: string | undefined;
  readonly middleware: readonly string[];
  readonly functionName?: string | undefined;
}

interface InternalHelperRoute extends InspectedRoute {
  readonly enclosingFunction?: string | undefined;
}

interface HelperInvocation {
  readonly callee: string;
  readonly importedFrom?: string | undefined;
  readonly prefix: string;
  readonly feature?: string | undefined;
  readonly middleware: readonly string[];
}

interface ParsedFileInternal {
  readonly components: InspectedComponent[];
  readonly diagnostics: InspectDiagnostic[];
  readonly features: InspectedFeature[];
  readonly routes: InternalHelperRoute[];
  readonly tokens: InspectedToken[];
  readonly helperCalls: HelperInvocation[];
  readonly imports: ReadonlyMap<string, string>;
}

const ROUTE_MAP_KEY_REGEX = /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|ALL)\s+(.+)$/i;

function extractFunctionCallbackBody(
  tokens: readonly SourceToken[],
  exprStart: number,
  exprEnd: number,
):
  | {
      readonly params: readonly string[];
      readonly bodyStart: number;
      readonly bodyEnd: number;
    }
  | undefined {
  if (exprStart >= exprEnd) return undefined;
  const first = tokens[exprStart];
  if (first === undefined) return undefined;

  let idx = exprStart;
  if (first.kind === "ident" && first.value === "async") {
    idx++;
  }

  const head = tokens[idx];
  if (head === undefined) return undefined;

  // Named or anonymous function expression: function(r) { ... }
  if (head.kind === "ident" && head.value === "function") {
    let cursor = idx + 1;
    if (tokens[cursor]?.kind === "ident") cursor++;
    if (tokens[cursor]?.kind === "punct" && tokens[cursor]?.value === "<") {
      const closeType = findMatchingDelimiter(tokens, cursor);
      if (closeType !== -1) cursor = closeType + 1;
    }
    if (tokens[cursor]?.kind !== "punct" || tokens[cursor]?.value !== "(") return undefined;
    const closeParen = findMatchingDelimiter(tokens, cursor);
    if (closeParen === -1 || closeParen >= exprEnd) return undefined;
    const params = extractParamNames(tokens, cursor + 1, closeParen);
    const openBrace = findNextBraceAfterSignature(tokens, closeParen + 1, exprEnd);
    if (openBrace === -1) return undefined;
    const closeBrace = findMatchingDelimiter(tokens, openBrace);
    if (closeBrace === -1 || closeBrace >= exprEnd) return undefined;
    return { bodyEnd: closeBrace, bodyStart: openBrace + 1, params };
  }

  // Arrow function: (r, c) => { ... } or r => expr
  if (head.kind === "punct" && head.value === "(") {
    const closeParen = findMatchingDelimiter(tokens, idx);
    if (closeParen === -1 || closeParen >= exprEnd) return undefined;
    let arrowIdx = closeParen + 1;
    while (arrowIdx < exprEnd) {
      const t = tokens[arrowIdx];
      if (t !== undefined && t.kind === "punct" && t.value === "=>") break;
      arrowIdx++;
    }
    if (arrowIdx >= exprEnd || tokens[arrowIdx]?.value !== "=>") return undefined;
    const params = extractParamNames(tokens, idx + 1, closeParen);
    const bodyHead = tokens[arrowIdx + 1];
    if (bodyHead === undefined) return undefined;
    if (bodyHead.kind === "punct" && bodyHead.value === "{") {
      const closeBrace = findMatchingDelimiter(tokens, arrowIdx + 1);
      if (closeBrace === -1 || closeBrace >= exprEnd) return undefined;
      return { bodyEnd: closeBrace, bodyStart: arrowIdx + 2, params };
    }
    return { bodyEnd: exprEnd, bodyStart: arrowIdx + 1, params };
  }

  // Single-param arrow without parens: r => ...
  if (
    head.kind === "ident" &&
    tokens[idx + 1]?.kind === "punct" &&
    tokens[idx + 1]?.value === "=>"
  ) {
    const bodyHead = tokens[idx + 2];
    if (bodyHead === undefined) return undefined;
    if (bodyHead.kind === "punct" && bodyHead.value === "{") {
      const closeBrace = findMatchingDelimiter(tokens, idx + 2);
      if (closeBrace === -1 || closeBrace >= exprEnd) return undefined;
      return { bodyEnd: closeBrace, bodyStart: idx + 3, params: [head.value] };
    }
    return { bodyEnd: exprEnd, bodyStart: idx + 2, params: [head.value] };
  }

  return undefined;
}

function extractParamNames(
  tokens: readonly SourceToken[],
  innerStart: number,
  innerEnd: number,
): readonly string[] {
  const spans = splitTopLevelCommaSpans(tokens, innerStart, innerEnd);
  const names: string[] = [];
  for (const span of spans) {
    const t = tokens[span.start];
    if (t !== undefined && t.kind === "ident") {
      names.push(t.value);
    } else if (
      t !== undefined &&
      t.kind === "punct" &&
      t.value === "..." &&
      tokens[span.start + 1]?.kind === "ident"
    ) {
      const restTok = tokens[span.start + 1];
      if (restTok !== undefined) names.push(restTok.value);
    }
  }
  return names;
}

function findNextBraceAfterSignature(
  tokens: readonly SourceToken[],
  fromIdx: number,
  limitIdx: number,
): number {
  let parenDepth = 0;
  let bracketDepth = 0;
  for (let i = fromIdx; i < limitIdx; i++) {
    const tok = tokens[i];
    if (tok === undefined || tok.kind !== "punct") continue;
    if (tok.value === "(") parenDepth++;
    else if (tok.value === ")" && parenDepth > 0) parenDepth--;
    else if (tok.value === "[") bracketDepth++;
    else if (tok.value === "]" && bracketDepth > 0) bracketDepth--;
    else if (tok.value === "{" && parenDepth === 0 && bracketDepth === 0) {
      return i;
    } else if (tok.value === ";" && parenDepth === 0 && bracketDepth === 0) {
      return -1;
    }
  }
  return -1;
}

function extractMethodArrayFromExpr(
  tokens: readonly SourceToken[],
  start: number,
  end: number,
  stringConsts: ReadonlyMap<string, string>,
): readonly string[] {
  const trimmedEnd = trimTrailingTypeAssertion(tokens, start, end);
  const first = tokens[start];
  if (first === undefined) return [];
  if (first.kind === "punct" && first.value === "[") {
    return extractNamesFromExpression(tokens, start, trimmedEnd, stringConsts).map((m) =>
      m.toUpperCase(),
    );
  }
  const single = resolveStringExpression(tokens, start, trimmedEnd, stringConsts);
  if (single !== undefined && single.length > 0) {
    return [single.toUpperCase()];
  }
  return [];
}

function extractMiddlewareNamesFromArg(
  tokens: readonly SourceToken[],
  start: number,
  end: number,
  stringConsts: ReadonlyMap<string, string>,
): readonly string[] {
  const trimmedEnd = trimTrailingTypeAssertion(tokens, start, end);
  const first = tokens[start];
  if (first === undefined) return [];

  if (first.kind === "punct" && first.value === "{") {
    const closeBrace = findMatchingDelimiter(tokens, start);
    if (closeBrace !== -1 && closeBrace < trimmedEnd) {
      const props = readObjectLiteralProperties(tokens, start, closeBrace);
      for (const prop of props) {
        if (prop.key === "middleware") {
          return extractNamesFromExpression(tokens, prop.valueStart, prop.valueEnd, stringConsts);
        }
      }
    }
    return [];
  }

  return extractNamesFromExpression(tokens, start, trimmedEnd, stringConsts);
}

function inspectSourceInternal(rawContent: string, relFile: string): ParsedFileInternal {
  const tokens = tokenizeSource(rawContent);
  const routes: InternalHelperRoute[] = [];
  const features: InspectedFeature[] = [];
  const tokensFound: InspectedToken[] = [];
  const components: InspectedComponent[] = [];
  const diagnostics: InspectDiagnostic[] = [];
  const helperCalls: HelperInvocation[] = [];

  const stringConsts = new Map<string, string>();
  const imports = new Map<string, string>();
  const appVars = new Set<string>();
  const routerVars = new Set<string>();

  // Pass 1: Collect imports, static string constants, and router/app factory bindings
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (tok === undefined) continue;

    // Collect relative imports: import { a, b as c } from "./..." or import Default from "./..."
    if (tok.kind === "ident" && tok.value === "import") {
      let fromIdx = i + 1;
      while (fromIdx < tokens.length) {
        const ft = tokens[fromIdx];
        if (ft?.kind === "ident" && ft.value === "from") break;
        if (ft?.kind === "punct" && ft.value === ";") break;
        fromIdx++;
      }
      if (
        tokens[fromIdx]?.kind === "ident" &&
        tokens[fromIdx]?.value === "from" &&
        tokens[fromIdx + 1]?.kind === "string"
      ) {
        const spec = tokens[fromIdx + 1]?.value;
        if (spec !== undefined && spec.startsWith(".")) {
          for (let j = i + 1; j < fromIdx; j++) {
            const jt = tokens[j];
            if (jt?.kind !== "ident") continue;
            if (jt.value === "type" || jt.value === "as") {
              if (jt.value === "as") {
                const alias = tokens[j + 1];
                if (alias?.kind === "ident") imports.set(alias.value, spec);
              }
              continue;
            }
            if (tokens[j + 1]?.value !== "as") {
              imports.set(jt.value, spec);
            }
          }
        }
        i = fromIdx + 1;
        continue;
      }
    }

    // Collect `const X = "literal"` and `const X = createRouter(...) / createApp(...)`
    if (tok.kind === "ident" && (tok.value === "const" || tok.value === "let")) {
      const nameTok = tokens[i + 1];
      if (nameTok?.kind === "ident") {
        let eqIdx = i + 2;
        if (tokens[eqIdx]?.kind === "punct" && tokens[eqIdx]?.value === ":") {
          while (eqIdx < tokens.length) {
            const et = tokens[eqIdx];
            if (et?.kind === "punct" && (et.value === "=" || et.value === ";")) break;
            eqIdx++;
          }
        }
        if (tokens[eqIdx]?.kind === "punct" && tokens[eqIdx]?.value === "=") {
          let stmtEnd = eqIdx + 1;
          let depth = 0;
          while (stmtEnd < tokens.length) {
            const st = tokens[stmtEnd];
            if (st?.kind === "punct") {
              if (st.value === "(" || st.value === "[" || st.value === "{") depth++;
              else if ((st.value === ")" || st.value === "]" || st.value === "}") && depth > 0) {
                depth--;
              } else if (st.value === ";" && depth === 0) {
                break;
              }
            }
            stmtEnd++;
          }

          const valFirst = tokens[eqIdx + 1];
          const resolvedStr = resolveStringExpression(tokens, eqIdx + 1, stmtEnd, stringConsts);
          if (resolvedStr !== undefined) {
            stringConsts.set(nameTok.value, resolvedStr);
          } else if (valFirst?.kind === "ident") {
            if (
              valFirst.value === "createApp" ||
              valFirst.value === "createNodeHttpApplication" ||
              valFirst.value === "createApplication"
            ) {
              appVars.add(nameTok.value);
            } else if (valFirst.value === "createRouter") {
              routerVars.add(nameTok.value);
            }
          }
        }
      }
    }
  }

  const pushRoute = (
    loc: SourceToken,
    method: string,
    rawPath: string,
    scope: ScanScope,
    sourceKind: InspectedRouteSourceKind,
    extra?: {
      readonly handlerName?: string | undefined;
      readonly controllerName?: string | undefined;
      readonly featureName?: string | undefined;
      readonly middleware?: readonly string[] | undefined;
    },
  ): void => {
    if (scope.prefix.length === 0 && (rawPath.length === 0 || !rawPath.startsWith("/"))) {
      diagnostics.push({
        code: "ROVIX_ROUTE_PATH_LEADING_SLASH",
        column: loc.column,
        file: relFile,
        line: loc.line,
        message: `Route "${method} ${rawPath}" should start with "/".`,
        remediation: `Change "${rawPath}" to "/${rawPath.replace(/^\/+/, "")}".`,
        severity: "warn",
      });
    }

    const normalizedPath = rawPath.startsWith("/") ? rawPath : `/${rawPath}`;
    const fullPath =
      scope.prefix.length > 0 ? normalizeJoinedPath(scope.prefix, normalizedPath) : normalizedPath;
    const params = extractRouteParamsFromPath(fullPath);
    const mergedMw = [...scope.middleware, ...(extra?.middleware ?? [])];
    const uniqueMw = mergedMw.length > 0 ? [...new Set(mergedMw)] : undefined;
    const controller = extra?.controllerName ?? scope.controllerName;
    const feature = extra?.featureName ?? scope.featureName;

    routes.push({
      column: loc.column,
      ...(controller !== undefined ? { controller } : {}),
      ...(extra?.handlerName !== undefined ? { handlerName: extra.handlerName } : {}),
      ...(scope.functionName !== undefined ? { enclosingFunction: scope.functionName } : {}),
      ...(feature !== undefined ? { feature } : {}),
      file: relFile,
      fullPath,
      isDynamic: params.length > 0,
      line: loc.line,
      method,
      ...(uniqueMw !== undefined && uniqueMw.length > 0 ? { middleware: uniqueMw } : {}),
      ...(params.length > 0 ? { params } : {}),
      path: rawPath,
      sourceKind,
    });
  };

  const scanRouteMapObject = (
    openBraceIdx: number,
    scope: ScanScope,
    sourceKind: InspectedRouteSourceKind,
    controllerOverride?: string,
    featureOverride?: string,
  ): void => {
    const closeBrace = findMatchingDelimiter(tokens, openBraceIdx);
    if (closeBrace === -1) return;
    const props = readObjectLiteralProperties(tokens, openBraceIdx, closeBrace);

    for (const prop of props) {
      const keyMatch = ROUTE_MAP_KEY_REGEX.exec(prop.key);
      if (!keyMatch) continue;
      const entryMethod = keyMatch[1]?.toUpperCase();
      const entryPath = keyMatch[2] ?? "/";
      if (!entryMethod) continue;

      let handlerName: string | undefined;
      let routeMw: readonly string[] = [];

      const valTok = tokens[prop.valueStart];
      if (valTok?.kind === "string" || (valTok?.kind === "template" && !valTok.hasInterpolation)) {
        handlerName = valTok.value;
      } else if (valTok?.kind === "punct" && valTok.value === "{") {
        const optClose = findMatchingDelimiter(tokens, prop.valueStart);
        if (optClose !== -1 && optClose < prop.valueEnd) {
          const optProps = readObjectLiteralProperties(tokens, prop.valueStart, optClose);
          for (const optProp of optProps) {
            if (optProp.key === "action") {
              handlerName = resolveStringExpression(
                tokens,
                optProp.valueStart,
                optProp.valueEnd,
                stringConsts,
              );
            } else if (optProp.key === "middleware") {
              routeMw = extractNamesFromExpression(
                tokens,
                optProp.valueStart,
                optProp.valueEnd,
                stringConsts,
              );
            }
          }
        }
      }

      pushRoute(prop.keyToken, entryMethod, entryPath, scope, sourceKind, {
        controllerName: controllerOverride,
        featureName: featureOverride,
        handlerName,
        middleware: routeMw,
      });
    }
  };

  const scanTokenRange = (startIdx: number, endIdx: number, scope: ScanScope): void => {
    for (let i = startIdx; i < endIdx; i++) {
      const tok = tokens[i];
      if (tok === undefined) continue;

      // 1. createToken<...>("Name")
      if (tok.kind === "ident" && (tok.value === "const" || tok.value === "let")) {
        const varTok = tokens[i + 1];
        if (varTok?.kind === "ident") {
          let eqIdx = i + 2;
          if (tokens[eqIdx]?.value === ":") {
            while (eqIdx < endIdx && tokens[eqIdx]?.value !== "=" && tokens[eqIdx]?.value !== ";") {
              eqIdx++;
            }
          }
          if (
            tokens[eqIdx]?.value === "=" &&
            tokens[eqIdx + 1]?.kind === "ident" &&
            tokens[eqIdx + 1]?.value === "createToken"
          ) {
            let parenIdx = eqIdx + 2;
            if (tokens[parenIdx]?.value === "<") {
              const closeType = findMatchingDelimiter(tokens, parenIdx);
              if (closeType !== -1) parenIdx = closeType + 1;
            }
            if (tokens[parenIdx]?.value === "(") {
              const closeParen = findMatchingDelimiter(tokens, parenIdx);
              if (closeParen !== -1) {
                const args = splitTopLevelCommaSpans(tokens, parenIdx + 1, closeParen);
                const firstArg = args[0];
                const tokenName =
                  firstArg !== undefined
                    ? resolveStringExpression(tokens, firstArg.start, firstArg.end, stringConsts)
                    : undefined;
                if (tokenName !== undefined) {
                  tokensFound.push({
                    file: relFile,
                    line: tok.line,
                    tokenName,
                    variableName: varTok.value,
                  });
                }
              }
            }
          }
        }
      }

      // 2. Class declarations: controllers, route classes, services, etc.
      if (tok.kind === "ident" && tok.value === "class" && tokens[i + 1]?.kind === "ident") {
        const classTok = tokens[i + 1];
        if (classTok === undefined) continue;
        const braceIdx = findNextBraceAfterSignature(tokens, i + 2, endIdx);
        if (braceIdx === -1) continue;
        const closeBrace = findMatchingDelimiter(tokens, braceIdx);
        if (closeBrace === -1 || closeBrace >= endIdx) continue;

        let injectTokens: readonly string[] = [];
        let classPrefix = "";
        let classMiddleware: readonly string[] = [];
        let staticRoutesBraceIdx = -1;

        for (let k = braceIdx + 1; k < closeBrace; k++) {
          const ct = tokens[k];
          if (ct === undefined) continue;
          if (ct.kind === "punct" && ct.value === "{") {
            const skip = findMatchingDelimiter(tokens, k);
            if (skip !== -1) {
              k = skip;
            }
            continue;
          }

          if (ct.kind === "ident" && ct.value === "static") {
            let fieldIdx = k + 1;
            if (tokens[fieldIdx]?.kind === "ident" && tokens[fieldIdx]?.value === "readonly") {
              fieldIdx++;
            }
            const fieldTok = tokens[fieldIdx];
            if (fieldTok?.kind === "ident") {
              let eqIdx = fieldIdx + 1;
              if (tokens[eqIdx]?.value === ":") {
                while (eqIdx < closeBrace && tokens[eqIdx]?.value !== "=") eqIdx++;
              }
              if (tokens[eqIdx]?.value === "=") {
                const valIdx = eqIdx + 1;
                let stmtEnd = valIdx;
                let d = 0;
                while (stmtEnd < closeBrace) {
                  const st = tokens[stmtEnd];
                  if (st?.kind === "punct") {
                    if (st.value === "(" || st.value === "[" || st.value === "{") d++;
                    else if ((st.value === ")" || st.value === "]" || st.value === "}") && d > 0) {
                      d--;
                    } else if (st.value === ";" && d === 0) break;
                  }
                  stmtEnd++;
                }

                if (fieldTok.value === "inject") {
                  injectTokens = extractNamesFromExpression(tokens, valIdx, stmtEnd, stringConsts);
                } else if (fieldTok.value === "prefix") {
                  classPrefix =
                    resolveStringExpression(tokens, valIdx, stmtEnd, stringConsts) ?? "";
                } else if (fieldTok.value === "middleware") {
                  classMiddleware = extractNamesFromExpression(
                    tokens,
                    valIdx,
                    stmtEnd,
                    stringConsts,
                  );
                } else if (fieldTok.value === "routes" && tokens[valIdx]?.value === "{") {
                  staticRoutesBraceIdx = valIdx;
                }
              }
            }
          }
        }

        const kind = inferComponentKindFromClass(classTok.value, relFile);
        if (staticRoutesBraceIdx !== -1) {
          const classSourceKind: InspectedRouteSourceKind =
            kind === "controller" ? "controller" : "route-class";
          scanRouteMapObject(
            staticRoutesBraceIdx,
            {
              ...scope,
              controllerName: classTok.value,
              middleware: [...scope.middleware, ...classMiddleware],
              prefix: normalizeJoinedPath(scope.prefix, classPrefix),
            },
            classSourceKind,
            classTok.value,
          );
        }

        if (kind !== undefined) {
          components.push({
            file: relFile,
            injectTokens,
            kind,
            line: tok.line,
            name: classTok.value,
            style: "class",
          });
        }

        i = closeBrace;
        continue;
      }

      // 3. Exported or register* functions (supports ANY parameter name typed or named for routes!)
      if (tok.kind === "ident" && tok.value === "function" && tokens[i + 1]?.kind === "ident") {
        const fnNameTok = tokens[i + 1];
        if (fnNameTok === undefined) continue;
        const fnName = fnNameTok.value;

        // Track exported helper components (legacy + DX conventions)
        const prevIsExport =
          tokens[i - 1]?.value === "export" ||
          (tokens[i - 1]?.value === "async" && tokens[i - 2]?.value === "export");
        if (prevIsExport) {
          let kind: InspectedComponentKind | undefined;
          if (fnName.startsWith("register") && fnName.endsWith("Routes")) kind = "route";
          else if (fnName.startsWith("register") && fnName.endsWith("Controller"))
            kind = "controller";
          else if (fnName.endsWith("Middleware")) kind = "middleware";
          else if (fnName.endsWith("Guard")) kind = "guard";
          else if (
            fnName.startsWith("validate") ||
            /\.validator\.(?:ts|mts|js|mjs)$/.test(relFile)
          ) {
            kind = "validator";
          } else if (fnName.startsWith("create") && fnName.endsWith("Service")) kind = "service";
          else if (fnName.startsWith("create") && fnName.endsWith("Repository"))
            kind = "repository";

          if (kind !== undefined) {
            components.push({
              file: relFile,
              injectTokens: [],
              kind,
              line: tok.line,
              name: fnName,
              style: "functional",
            });
          }
        }

        let openParen = i + 2;
        if (tokens[openParen]?.value === "<") {
          const closeType = findMatchingDelimiter(tokens, openParen);
          if (closeType !== -1) openParen = closeType + 1;
        }
        if (tokens[openParen]?.value === "(") {
          const closeParen = findMatchingDelimiter(tokens, openParen);
          if (closeParen !== -1) {
            const bodyOpen = findNextBraceAfterSignature(tokens, closeParen + 1, endIdx);
            if (bodyOpen !== -1) {
              const bodyClose = findMatchingDelimiter(tokens, bodyOpen);
              if (bodyClose !== -1 && bodyClose < endIdx) {
                const params = extractParamNames(tokens, openParen + 1, closeParen);
                // Detect if first parameter is a RouteRegistry / HttpRouter or register*Routes
                const paramSlice = tokens.slice(openParen + 1, closeParen);
                const hasRouterTypeAnnotation = paramSlice.some(
                  (pt) =>
                    pt.kind === "ident" &&
                    (pt.value === "RouteRegistry" || pt.value === "HttpRouter"),
                );
                const looksLikeRouteHelper =
                  hasRouterTypeAnnotation ||
                  (fnName.startsWith("register") &&
                    (fnName.endsWith("Routes") || fnName.endsWith("Controller")));

                const nextReceivers = new Set(scope.receivers);
                const firstParam = params[0];
                if (looksLikeRouteHelper && firstParam !== undefined) {
                  nextReceivers.add(firstParam);
                }

                scanTokenRange(bodyOpen + 1, bodyClose, {
                  ...scope,
                  functionName: fnName,
                  receivers: nextReceivers,
                });
                i = bodyClose;
                continue;
              }
            }
          }
        }
      }

      // 4. defineFeature({ ... }) — supports const binding, export default, or inline!
      if (tok.kind === "ident" && tok.value === "defineFeature") {
        let parenIdx = i + 1;
        if (tokens[parenIdx]?.value === "<") {
          const closeT = findMatchingDelimiter(tokens, parenIdx);
          if (closeT !== -1) parenIdx = closeT + 1;
        }
        if (tokens[parenIdx]?.value === "(") {
          const closeParen = findMatchingDelimiter(tokens, parenIdx);
          if (closeParen !== -1 && closeParen < endIdx) {
            const argOpen = parenIdx + 1;
            const objTok = tokens[argOpen];
            let variableName = "default";
            if (tokens[i - 1]?.value === "=" && tokens[i - 2]?.kind === "ident") {
              variableName = tokens[i - 2]?.value ?? variableName;
            }

            if (objTok?.kind === "punct" && objTok.value === "{") {
              const closeBrace = findMatchingDelimiter(tokens, argOpen);
              if (closeBrace !== -1 && closeBrace <= closeParen) {
                const props = readObjectLiteralProperties(tokens, argOpen, closeBrace);
                let featureName = variableName;
                let exportsList: readonly string[] = [];
                let depsList: readonly string[] = [];
                let isGlobal = false;
                let featureMiddleware: readonly string[] = [];
                let routesProp: ReturnType<typeof readObjectLiteralProperties>[number] | undefined;

                for (const prop of props) {
                  if (prop.key === "name") {
                    featureName =
                      resolveStringExpression(
                        tokens,
                        prop.valueStart,
                        prop.valueEnd,
                        stringConsts,
                      ) ?? featureName;
                  } else if (prop.key === "exports") {
                    exportsList = extractNamesFromExpression(
                      tokens,
                      prop.valueStart,
                      prop.valueEnd,
                      stringConsts,
                    );
                  } else if (prop.key === "dependencies") {
                    depsList = extractNamesFromExpression(
                      tokens,
                      prop.valueStart,
                      prop.valueEnd,
                      stringConsts,
                    );
                  } else if (prop.key === "global") {
                    isGlobal = tokens[prop.valueStart]?.value === "true";
                  } else if (prop.key === "middleware") {
                    featureMiddleware = extractNamesFromExpression(
                      tokens,
                      prop.valueStart,
                      prop.valueEnd,
                      stringConsts,
                    );
                  } else if (prop.key === "routes") {
                    routesProp = prop;
                  }
                }

                features.push({
                  dependencies: depsList,
                  exports: exportsList,
                  file: relFile,
                  global: isGlobal,
                  line: tok.line,
                  name: featureName,
                  variableName,
                });

                components.push({
                  file: relFile,
                  injectTokens: [],
                  kind: "feature",
                  line: tok.line,
                  name: featureName,
                  style: "functional",
                });

                if (routesProp !== undefined) {
                  const featureScope: ScanScope = {
                    ...scope,
                    defaultSourceKind: "feature",
                    featureName,
                    middleware: [...scope.middleware, ...featureMiddleware],
                  };

                  if (
                    routesProp.isMethod &&
                    routesProp.methodParenIdx !== undefined &&
                    routesProp.methodBraceIdx !== undefined
                  ) {
                    const closeMethodParen = findMatchingDelimiter(
                      tokens,
                      routesProp.methodParenIdx,
                    );
                    const params =
                      closeMethodParen !== -1
                        ? extractParamNames(tokens, routesProp.methodParenIdx + 1, closeMethodParen)
                        : [];
                    const closeMethodBrace = findMatchingDelimiter(
                      tokens,
                      routesProp.methodBraceIdx,
                    );
                    if (closeMethodBrace !== -1) {
                      const nextReceivers = new Set(scope.receivers);
                      if (params[0] !== undefined) nextReceivers.add(params[0]);
                      scanTokenRange(routesProp.methodBraceIdx + 1, closeMethodBrace, {
                        ...featureScope,
                        receivers: nextReceivers,
                      });
                    }
                  } else {
                    const cb = extractFunctionCallbackBody(
                      tokens,
                      routesProp.valueStart,
                      routesProp.valueEnd,
                    );
                    if (cb !== undefined) {
                      const nextReceivers = new Set(scope.receivers);
                      if (cb.params[0] !== undefined) nextReceivers.add(cb.params[0]);
                      scanTokenRange(cb.bodyStart, cb.bodyEnd, {
                        ...featureScope,
                        receivers: nextReceivers,
                      });
                    } else if (tokens[routesProp.valueStart]?.value === "{") {
                      const routesClose = findMatchingDelimiter(tokens, routesProp.valueStart);
                      if (routesClose !== -1) {
                        const subProps = readObjectLiteralProperties(
                          tokens,
                          routesProp.valueStart,
                          routesClose,
                        );
                        // Check controller-bound feature routes: { controller, prefix, routes: { ... } }
                        const nestedRoutes = subProps.find((p) => p.key === "routes");
                        if (
                          nestedRoutes !== undefined &&
                          tokens[nestedRoutes.valueStart]?.value === "{"
                        ) {
                          const prefixProp = subProps.find((p) => p.key === "prefix");
                          const ctrlProp = subProps.find((p) => p.key === "controller");
                          const prefixStr =
                            prefixProp !== undefined
                              ? (resolveStringExpression(
                                  tokens,
                                  prefixProp.valueStart,
                                  prefixProp.valueEnd,
                                  stringConsts,
                                ) ?? "")
                              : "";
                          const ctrlName =
                            ctrlProp !== undefined && tokens[ctrlProp.valueStart]?.kind === "ident"
                              ? tokens[ctrlProp.valueStart]?.value
                              : undefined;
                          scanRouteMapObject(
                            nestedRoutes.valueStart,
                            {
                              ...featureScope,
                              prefix: normalizeJoinedPath(scope.prefix, prefixStr),
                            },
                            "feature",
                            ctrlName,
                            featureName,
                          );
                        } else {
                          scanRouteMapObject(
                            routesProp.valueStart,
                            featureScope,
                            "feature",
                            undefined,
                            featureName,
                          );
                        }
                      }
                    }
                  }
                }
              }
            }

            i = closeParen;
            continue;
          }
        }
      }

      // 5. defineController({ prefix, controller, middleware, routes })
      if (tok.kind === "ident" && tok.value === "defineController") {
        let parenIdx = i + 1;
        if (tokens[parenIdx]?.value === "<") {
          const closeT = findMatchingDelimiter(tokens, parenIdx);
          if (closeT !== -1) parenIdx = closeT + 1;
        }
        if (tokens[parenIdx]?.value === "(") {
          const closeParen = findMatchingDelimiter(tokens, parenIdx);
          if (closeParen !== -1 && closeParen < endIdx) {
            const objStart = parenIdx + 1;
            if (tokens[objStart]?.value === "{") {
              const objClose = findMatchingDelimiter(tokens, objStart);
              if (objClose !== -1 && objClose <= closeParen) {
                const props = readObjectLiteralProperties(tokens, objStart, objClose);
                let ctrlPrefix = "";
                let ctrlName: string | undefined;
                let ctrlMiddleware: readonly string[] = [];
                let routesBrace = -1;

                for (const prop of props) {
                  if (prop.key === "prefix") {
                    ctrlPrefix =
                      resolveStringExpression(
                        tokens,
                        prop.valueStart,
                        prop.valueEnd,
                        stringConsts,
                      ) ?? "";
                  } else if (
                    prop.key === "controller" &&
                    tokens[prop.valueStart]?.kind === "ident"
                  ) {
                    ctrlName = tokens[prop.valueStart]?.value;
                  } else if (prop.key === "middleware") {
                    ctrlMiddleware = extractNamesFromExpression(
                      tokens,
                      prop.valueStart,
                      prop.valueEnd,
                      stringConsts,
                    );
                  } else if (prop.key === "routes" && tokens[prop.valueStart]?.value === "{") {
                    routesBrace = prop.valueStart;
                  }
                }

                if (routesBrace !== -1) {
                  scanRouteMapObject(
                    routesBrace,
                    {
                      ...scope,
                      controllerName: ctrlName,
                      middleware: [...scope.middleware, ...ctrlMiddleware],
                      prefix: normalizeJoinedPath(scope.prefix, ctrlPrefix),
                    },
                    "controller",
                    ctrlName,
                  );
                }
              }
            }
            i = closeParen;
            continue;
          }
        }
      }

      // 6. createRouter((r) => ...) & createApp/createNodeHttpApplication({ features, routes(r) { ... } })
      if (
        tok.kind === "ident" &&
        (tok.value === "createRouter" ||
          tok.value === "createApp" ||
          tok.value === "createNodeHttpApplication" ||
          tok.value === "createRovixApp" ||
          tok.value === "createApplication")
      ) {
        let parenIdx = i + 1;
        if (tokens[parenIdx]?.value === "<") {
          const closeT = findMatchingDelimiter(tokens, parenIdx);
          if (closeT !== -1) parenIdx = closeT + 1;
        }
        if (tokens[parenIdx]?.value === "(") {
          const closeParen = findMatchingDelimiter(tokens, parenIdx);
          if (closeParen !== -1 && closeParen < endIdx) {
            const args = splitTopLevelCommaSpans(tokens, parenIdx + 1, closeParen);
            const isAppFactory = tok.value !== "createRouter";
            const defaultSourceKind: InspectedRouteSourceKind = isAppFactory ? "app" : "router";

            for (const arg of args) {
              const firstArgTok = tokens[arg.start];
              if (firstArgTok === undefined) continue;

              // createRouter((r) => ...)
              if (!isAppFactory) {
                const cb = extractFunctionCallbackBody(tokens, arg.start, arg.end);
                if (cb !== undefined) {
                  const nextReceivers = new Set(scope.receivers);
                  if (cb.params[0] !== undefined) nextReceivers.add(cb.params[0]);
                  scanTokenRange(cb.bodyStart, cb.bodyEnd, {
                    ...scope,
                    defaultSourceKind,
                    receivers: nextReceivers,
                  });
                  continue;
                }
              }

              // { features: [...], routes: (r) => ... } or { routes(r) { ... } }
              if (firstArgTok.value === "{") {
                const objClose = findMatchingDelimiter(tokens, arg.start);
                if (objClose !== -1 && objClose < arg.end) {
                  const props = readObjectLiteralProperties(tokens, arg.start, objClose);
                  const featuresProp = props.find((p) => p.key === "features");
                  if (featuresProp !== undefined) {
                    const featureRefs = extractNamesFromExpression(
                      tokens,
                      featuresProp.valueStart,
                      featuresProp.valueEnd,
                      stringConsts,
                    );
                    for (const fRef of featureRefs) {
                      helperCalls.push({
                        callee: `feature:${fRef}`,
                        importedFrom: imports.get(fRef),
                        middleware: scope.middleware,
                        prefix: scope.prefix,
                      });
                    }
                    // Scan inside features array if it has inline defineFeature(...)
                    scanTokenRange(featuresProp.valueStart, featuresProp.valueEnd, scope);
                  }

                  const routesProp = props.find((p) => p.key === "routes");
                  if (routesProp !== undefined) {
                    if (
                      routesProp.isMethod &&
                      routesProp.methodParenIdx !== undefined &&
                      routesProp.methodBraceIdx !== undefined
                    ) {
                      const closeM = findMatchingDelimiter(tokens, routesProp.methodParenIdx);
                      const params =
                        closeM !== -1
                          ? extractParamNames(tokens, routesProp.methodParenIdx + 1, closeM)
                          : [];
                      const closeB = findMatchingDelimiter(tokens, routesProp.methodBraceIdx);
                      if (closeB !== -1) {
                        const nextReceivers = new Set(scope.receivers);
                        if (params[0] !== undefined) nextReceivers.add(params[0]);
                        scanTokenRange(routesProp.methodBraceIdx + 1, closeB, {
                          ...scope,
                          defaultSourceKind,
                          receivers: nextReceivers,
                        });
                      }
                    } else {
                      const cb = extractFunctionCallbackBody(
                        tokens,
                        routesProp.valueStart,
                        routesProp.valueEnd,
                      );
                      if (cb !== undefined) {
                        const nextReceivers = new Set(scope.receivers);
                        if (cb.params[0] !== undefined) nextReceivers.add(cb.params[0]);
                        scanTokenRange(cb.bodyStart, cb.bodyEnd, {
                          ...scope,
                          defaultSourceKind,
                          receivers: nextReceivers,
                        });
                      }
                    }
                  }
                }
              }
            }
            i = closeParen;
            continue;
          }
        }
      }

      // 7. Route method calls: receiver.get|post|...|on|group|controller(...) + chaining `.get(...)`
      const isDirectReceiverCall =
        tok.kind === "ident" &&
        (scope.receivers.has(tok.value) ||
          appVars.has(tok.value) ||
          routerVars.has(tok.value) ||
          DEFAULT_RECEIVERS.has(tok.value)) &&
        tokens[i + 1]?.kind === "punct" &&
        (tokens[i + 1]?.value === "." || tokens[i + 1]?.value === "?.");

      const isChainedCall =
        tok.kind === "punct" &&
        tok.value === ")" &&
        tokens[i + 1]?.kind === "punct" &&
        tokens[i + 1]?.value === "." &&
        scope.prefix.length >= 0;

      if (isDirectReceiverCall || isChainedCall) {
        const receiverName = isDirectReceiverCall ? tok.value : "routes";
        const methodTok = tokens[i + 2];
        if (methodTok?.kind !== "ident") continue;
        const methodName = methodTok.value;

        let openParen = i + 3;
        if (tokens[openParen]?.value === "<") {
          const closeT = findMatchingDelimiter(tokens, openParen);
          if (closeT !== -1) openParen = closeT + 1;
        }
        if (tokens[openParen]?.value !== "(") continue;
        const closeParen = findMatchingDelimiter(tokens, openParen);
        if (closeParen === -1 || closeParen >= endIdx) continue;

        const args = splitTopLevelCommaSpans(tokens, openParen + 1, closeParen);
        const callSourceKind: InspectedRouteSourceKind =
          receiverName === "app" || appVars.has(receiverName) ? "app" : scope.defaultSourceKind;

        // 7a. `.group(prefix, [options,] callback)`
        if (methodName === "group" && args.length >= 2) {
          const prefixArg = args[0];
          const groupPrefix =
            prefixArg !== undefined
              ? resolveStringExpression(tokens, prefixArg.start, prefixArg.end, stringConsts)
              : undefined;

          if (groupPrefix !== undefined) {
            const cbArg = args[args.length - 1];
            const maybeOptsArg = args.length >= 3 ? args[1] : undefined;
            const groupMw =
              maybeOptsArg !== undefined
                ? extractMiddlewareNamesFromArg(
                    tokens,
                    maybeOptsArg.start,
                    maybeOptsArg.end,
                    stringConsts,
                  )
                : [];

            if (cbArg !== undefined) {
              const cb = extractFunctionCallbackBody(tokens, cbArg.start, cbArg.end);
              if (cb !== undefined) {
                const nextReceivers = new Set(scope.receivers);
                if (cb.params[0] !== undefined) nextReceivers.add(cb.params[0]);
                scanTokenRange(cb.bodyStart, cb.bodyEnd, {
                  ...scope,
                  defaultSourceKind: callSourceKind,
                  middleware: [...scope.middleware, ...groupMw],
                  prefix: normalizeJoinedPath(scope.prefix, groupPrefix),
                  receivers: nextReceivers,
                });
                // Advance to closeParen so chained `.get(...)` checks `)` at closeParen!
                i = closeParen - 1;
                continue;
              }
            }
          }
        }

        // 7b. `.get(...)`, `.post(...)`, ..., `.all(...)`
        if (HTTP_METHODS.has(methodName) && args.length >= 1) {
          const pathArg = args[0];
          const routePath =
            pathArg !== undefined
              ? resolveStringExpression(tokens, pathArg.start, pathArg.end, stringConsts)
              : undefined;
          if (routePath !== undefined) {
            const routeMw: string[] = [];
            for (let a = 1; a < args.length - 1; a++) {
              const mwArg = args[a];
              if (mwArg !== undefined) {
                routeMw.push(
                  ...extractMiddlewareNamesFromArg(tokens, mwArg.start, mwArg.end, stringConsts),
                );
              }
            }
            pushRoute(
              isDirectReceiverCall ? tok : methodTok,
              methodName.toUpperCase(),
              routePath,
              scope,
              callSourceKind,
              { middleware: routeMw },
            );
            i = closeParen - 1;
            continue;
          }
        }

        // 7c. `.on(methodOrMethods, path, ...)`
        if (methodName === "on" && args.length >= 2) {
          const methodsArg = args[0];
          const pathArg = args[1];
          const methods =
            methodsArg !== undefined
              ? extractMethodArrayFromExpr(tokens, methodsArg.start, methodsArg.end, stringConsts)
              : [];
          const routePath =
            pathArg !== undefined
              ? resolveStringExpression(tokens, pathArg.start, pathArg.end, stringConsts)
              : undefined;

          if (methods.length > 0 && routePath !== undefined) {
            const routeMw: string[] = [];
            for (let a = 2; a < args.length - 1; a++) {
              const mwArg = args[a];
              if (mwArg !== undefined) {
                routeMw.push(
                  ...extractMiddlewareNamesFromArg(tokens, mwArg.start, mwArg.end, stringConsts),
                );
              }
            }
            for (const m of methods) {
              pushRoute(
                isDirectReceiverCall ? tok : methodTok,
                m,
                routePath,
                scope,
                callSourceKind,
                { middleware: routeMw },
              );
            }
            i = closeParen - 1;
            continue;
          }
        }
      }

      // 8. Cross-file helper invocation: registerXRoutes(r) inside a prefixed group or feature
      if (tok.kind === "ident" && tokens[i + 1]?.kind === "punct" && tokens[i + 1]?.value === "(") {
        const closeParen = findMatchingDelimiter(tokens, i + 1);
        if (closeParen !== -1 && closeParen < endIdx) {
          const args = splitTopLevelCommaSpans(tokens, i + 2, closeParen);
          const firstArgTok = args[0] !== undefined ? tokens[args[0].start] : undefined;
          if (
            firstArgTok?.kind === "ident" &&
            (scope.receivers.has(firstArgTok.value) || DEFAULT_RECEIVERS.has(firstArgTok.value)) &&
            (scope.prefix.length > 0 ||
              scope.featureName !== undefined ||
              scope.middleware.length > 0)
          ) {
            helperCalls.push({
              callee: tok.value,
              importedFrom: imports.get(tok.value),
              middleware: scope.middleware,
              ...(scope.featureName !== undefined ? { feature: scope.featureName } : {}),
              prefix: scope.prefix,
            });
          }
        }
      }
    }
  };

  scanTokenRange(0, tokens.length, {
    defaultSourceKind: "router",
    middleware: [],
    prefix: "",
    receivers: DEFAULT_RECEIVERS,
  });

  return {
    components,
    diagnostics,
    features,
    helperCalls,
    imports,
    routes,
    tokens: tokensFound,
  };
}

export function inspectSourceContent(
  rawContent: string,
  relFile: string,
): {
  components: InspectedComponent[];
  diagnostics: InspectDiagnostic[];
  features: InspectedFeature[];
  routes: InspectedRoute[];
  tokens: InspectedToken[];
} {
  const parsed = inspectSourceInternal(rawContent, relFile);
  const routes: InspectedRoute[] = parsed.routes.map((r) => {
    const rest: InspectedRoute = {
      column: r.column,
      file: r.file,
      fullPath: r.fullPath,
      line: r.line,
      method: r.method,
      path: r.path,
      sourceKind: r.sourceKind,
      ...(r.controller !== undefined ? { controller: r.controller } : {}),
      ...(r.feature !== undefined ? { feature: r.feature } : {}),
      ...(r.handlerName !== undefined ? { handlerName: r.handlerName } : {}),
      ...(r.isDynamic !== undefined ? { isDynamic: r.isDynamic } : {}),
      ...(r.middleware !== undefined ? { middleware: r.middleware } : {}),
      ...(r.params !== undefined ? { params: r.params } : {}),
    };
    return rest;
  });
  return {
    components: parsed.components,
    diagnostics: parsed.diagnostics,
    features: parsed.features,
    routes,
    tokens: parsed.tokens,
  };
}

function resolveRelativeModulePath(
  fromRelFile: string,
  specifier: string,
  knownRelFiles: ReadonlySet<string>,
): string | undefined {
  const baseDir = dirname(fromRelFile);
  const rawJoined = toPosixPath(join(baseDir, specifier));
  const candidates = [rawJoined];
  if (rawJoined.endsWith(".js")) {
    candidates.push(rawJoined.slice(0, -3) + ".ts");
    candidates.push(rawJoined.slice(0, -3) + ".mts");
  } else if (rawJoined.endsWith(".mjs")) {
    candidates.push(rawJoined.slice(0, -4) + ".mts");
  } else {
    candidates.push(
      `${rawJoined}.ts`,
      `${rawJoined}.mts`,
      `${rawJoined}.js`,
      `${rawJoined}/index.ts`,
    );
  }
  for (const candidate of candidates) {
    if (knownRelFiles.has(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

async function collectSourceFiles(
  rootDir: string,
  scanDir: string,
  maxFiles: number,
  includeTests: boolean,
): Promise<{ files: string[]; skippedFiles: number; truncated: boolean }> {
  const files: string[] = [];
  let skippedFiles = 0;
  let truncated = false;
  const queue: string[] = [scanDir];

  while (queue.length > 0) {
    const currentDir = queue.shift();
    if (currentDir === undefined) break;

    let entries;
    try {
      entries = await readdir(currentDir, { withFileTypes: true });
    } catch {
      continue;
    }

    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      if (entry.isSymbolicLink()) {
        skippedFiles++;
        continue;
      }

      const fullPath = join(currentDir, entry.name);
      try {
        assertSafePathWithinRoot(fullPath, rootDir);
      } catch {
        skippedFiles++;
        continue;
      }

      if (entry.isDirectory()) {
        if (IGNORED_DIRECTORIES.has(entry.name)) {
          continue;
        }
        queue.push(fullPath);
        continue;
      }

      if (entry.isFile() && isSourceFile(entry.name, includeTests)) {
        if (files.length >= maxFiles) {
          truncated = true;
          skippedFiles++;
          continue;
        }
        files.push(fullPath);
      }
    }
  }

  return { files, skippedFiles, truncated };
}

export async function runInspect(options: InspectOptions = {}): Promise<InspectReport> {
  const startedAt = performance.now();
  const targetDir = resolve(options.cwd ?? process.cwd());
  const context = await resolveProjectContext(targetDir);
  const projectRoot = context ? context.projectRoot : targetDir;
  const cliVersion = await getCliVersion();

  const requestedMax = options.maxFiles ?? DEFAULT_MAX_FILES;
  const maxFiles = Math.max(1, Math.min(requestedMax, MAX_ALLOWED_FILES));
  const includeTests = options.includeTests ?? false;

  const deps = (context?.packageJson["dependencies"] ?? {}) as Record<string, string>;
  const devDeps = (context?.packageJson["devDependencies"] ?? {}) as Record<string, string>;
  const allDeps = { ...deps, ...devDeps };
  const rovixPackages = Object.keys(allDeps)
    .filter((name) => name.startsWith("@rovixjs/") || name.startsWith("@rovixjs-internal/"))
    .sort();

  const srcDir = join(projectRoot, "src");
  const scanRoot = await lstat(srcDir)
    .then((stat) => (stat.isDirectory() ? srcDir : projectRoot))
    .catch(() => projectRoot);

  const collected = await collectSourceFiles(projectRoot, scanRoot, maxFiles, includeTests);

  const parsedByFile = new Map<string, ParsedFileInternal>();
  const features: InspectedFeature[] = [];
  const tokens: InspectedToken[] = [];
  const components: InspectedComponent[] = [];
  const diagnostics: InspectDiagnostic[] = [];
  let skippedFiles = collected.skippedFiles;
  let scannedFiles = 0;

  for (const filePath of collected.files) {
    try {
      const stat = await lstat(filePath);
      if (stat.size > MAX_FILE_SIZE_BYTES) {
        skippedFiles++;
        continue;
      }
      const raw = await readFile(filePath, "utf8");
      const relFile = toPosixPath(relative(projectRoot, filePath));
      const parsed = inspectSourceInternal(raw, relFile);
      parsedByFile.set(relFile, parsed);
      features.push(...parsed.features);
      tokens.push(...parsed.tokens);
      components.push(...parsed.components);
      diagnostics.push(...parsed.diagnostics);
      scannedFiles++;
    } catch {
      skippedFiles++;
    }
  }

  // Cross-file enrichment: propagate group prefix / feature / middleware when helper functions are invoked
  const knownFiles = new Set(parsedByFile.keys());
  const helperBindings = new Map<string, HelperInvocation[]>();
  for (const [callerFile, parsed] of parsedByFile.entries()) {
    for (const inv of parsed.helperCalls) {
      if (inv.callee.startsWith("feature:")) continue;
      let targetFile = callerFile;
      if (inv.importedFrom !== undefined) {
        const resolved = resolveRelativeModulePath(callerFile, inv.importedFrom, knownFiles);
        if (resolved !== undefined) targetFile = resolved;
      }
      const key = `${targetFile}::${inv.callee}`;
      const list = helperBindings.get(key) ?? [];
      list.push(inv);
      helperBindings.set(key, list);
    }
  }

  const routes: InspectedRoute[] = [];
  for (const [relFile, parsed] of parsedByFile.entries()) {
    for (const rawRoute of parsed.routes) {
      const { enclosingFunction, ...route } = rawRoute;
      if (enclosingFunction !== undefined) {
        const bindings = helperBindings.get(`${relFile}::${enclosingFunction}`);
        if (bindings !== undefined && bindings.length > 0) {
          for (const binding of bindings) {
            const fullPath =
              binding.prefix.length > 0
                ? normalizeJoinedPath(binding.prefix, route.fullPath)
                : route.fullPath;
            const mergedMw = [...binding.middleware, ...(route.middleware ?? [])];
            const uniqueMw = mergedMw.length > 0 ? [...new Set(mergedMw)] : undefined;
            const params = extractRouteParamsFromPath(fullPath);
            routes.push({
              ...route,
              ...(binding.feature !== undefined && route.feature === undefined
                ? { feature: binding.feature }
                : {}),
              fullPath,
              isDynamic: params.length > 0,
              ...(uniqueMw !== undefined && uniqueMw.length > 0 ? { middleware: uniqueMw } : {}),
              ...(params.length > 0 ? { params } : {}),
            });
          }
          continue;
        }
      }
      routes.push(route);
    }
  }

  // Cross-file diagnostic: duplicate static route registrations (same method + fullPath)
  const routeSeen = new Map<string, InspectedRoute>();
  for (const route of routes) {
    const key = `${route.method} ${route.fullPath}`;
    const existing = routeSeen.get(key);
    if (existing !== undefined) {
      diagnostics.push({
        code: "ROVIX_DUPLICATE_ROUTE",
        column: route.column,
        file: route.file,
        line: route.line,
        message: `Duplicate route "${key}" also defined in ${existing.file}:${String(existing.line)}.`,
        remediation: "Remove or rename one of the conflicting route registrations.",
        severity: "warn",
      });
    } else {
      routeSeen.set(key, route);
    }
  }

  if (collected.truncated) {
    diagnostics.push({
      code: "ROVIX_INSPECT_TRUNCATED",
      column: 1,
      file: ".",
      line: 1,
      message: `Workspace inspection reached the file cap (${String(maxFiles)} files); remaining files were skipped.`,
      remediation: "Increase maxFiles via --max-files if you want broader coverage.",
      severity: "info",
    });
  }

  const sanitizedDiagnostics = diagnostics.map((diag) => ({
    ...diag,
    message: redactInspectSecrets(diag.message),
    ...(diag.remediation !== undefined
      ? { remediation: redactInspectSecrets(diag.remediation) }
      : {}),
  }));

  const elapsedMs = Math.round((performance.now() - startedAt) * 100) / 100;

  return {
    cliVersion,
    command: "inspect",
    components,
    diagnostics: sanitizedDiagnostics,
    elapsedMs,
    features,
    hasTypeScript: context?.hasTypeScript ?? false,
    packageScope: context?.packageScope ?? "@rovixjs",
    projectRoot,
    protocolVersion: CLI_PROTOCOL_VERSION,
    routes,
    rovixPackages,
    scannedFiles,
    skippedFiles,
    tokens,
    truncated: collected.truncated,
  };
}
