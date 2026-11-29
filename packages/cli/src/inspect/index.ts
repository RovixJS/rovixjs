import { lstat, readdir, readFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";

import { getCliVersion } from "../commands/version.js";
import { CLI_PROTOCOL_VERSION } from "../protocol.js";
import { assertSafePathWithinRoot, toPosixPath } from "../utils/path-safety.js";
import { resolveProjectContext } from "../utils/project-context.js";

import type {
  InspectDiagnostic,
  InspectedComponent,
  InspectedComponentKind,
  InspectedFeature,
  InspectedRoute,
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

function getLineAndColumn(content: string, index: number): { line: number; column: number } {
  let line = 1;
  let lastLineStart = 0;
  for (let i = 0; i < index && i < content.length; i++) {
    if (content.charCodeAt(i) === 10) {
      line++;
      lastLineStart = i + 1;
    }
  }
  return {
    column: index - lastLineStart + 1,
    line,
  };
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

function extractBalancedBlock(content: string, openBraceIndex: number): string {
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  let escaped = false;

  for (let i = openBraceIndex; i < content.length; i++) {
    const ch = content[i];
    if (ch === undefined) break;

    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === "\\") {
      escaped = true;
      continue;
    }
    if (!inDouble && !inTemplate && ch === "'") {
      inSingle = !inSingle;
      continue;
    }
    if (!inSingle && !inTemplate && ch === '"') {
      inDouble = !inDouble;
      continue;
    }
    if (!inSingle && !inDouble && ch === "`") {
      inTemplate = !inTemplate;
      continue;
    }
    if (inSingle || inDouble || inTemplate) {
      continue;
    }

    if (ch === "{") {
      depth++;
    } else if (ch === "}") {
      depth--;
      if (depth === 0) {
        return content.slice(openBraceIndex + 1, i);
      }
    }
  }

  return content.slice(openBraceIndex + 1, Math.min(content.length, openBraceIndex + 4096));
}

function extractStringList(raw: string): string[] {
  const items: string[] = [];
  const pattern = /["'`]([^"'`]+)["'`]|([A-Za-z_$][A-Za-z0-9_$]*)/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(raw)) !== null) {
    const val = match[1] ?? match[2];
    if (val !== undefined && val.length > 0) {
      items.push(val);
    }
  }
  return items;
}

function stripCommentsForParsing(content: string): string {
  // Replace comments with spaces of identical length so line/column offsets remain exact.
  let out = "";
  let i = 0;
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  let escaped = false;

  while (i < content.length) {
    const ch = content[i] ?? "";
    const next = content[i + 1] ?? "";

    if (escaped) {
      out += ch;
      escaped = false;
      i++;
      continue;
    }

    if ((inSingle || inDouble || inTemplate) && ch === "\\") {
      out += ch;
      escaped = true;
      i++;
      continue;
    }

    if (!inDouble && !inTemplate && ch === "'") {
      inSingle = !inSingle;
      out += ch;
      i++;
      continue;
    }
    if (!inSingle && !inTemplate && ch === '"') {
      inDouble = !inDouble;
      out += ch;
      i++;
      continue;
    }
    if (!inSingle && !inDouble && ch === "`") {
      inTemplate = !inTemplate;
      out += ch;
      i++;
      continue;
    }

    if (!inSingle && !inDouble && !inTemplate && ch === "/" && next === "/") {
      while (i < content.length && content[i] !== "\n") {
        out += " ";
        i++;
      }
      continue;
    }

    if (!inSingle && !inDouble && !inTemplate && ch === "/" && next === "*") {
      out += "  ";
      i += 2;
      while (i < content.length) {
        if (content[i] === "*" && content[i + 1] === "/") {
          out += "  ";
          i += 2;
          break;
        }
        out += content[i] === "\n" ? "\n" : " ";
        i++;
      }
      continue;
    }

    out += ch;
    i++;
  }

  return out;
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

function isInsideRanges(index: number, ranges: readonly (readonly [number, number])[]): boolean {
  for (const [start, end] of ranges) {
    if (index >= start && index <= end) {
      return true;
    }
  }
  return false;
}

function findMatchingParen(content: string, openParenIndex: number): number {
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  let escaped = false;

  for (let i = openParenIndex; i < content.length; i++) {
    const ch = content[i];
    if (ch === undefined) break;

    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === "\\") {
      escaped = true;
      continue;
    }
    if (!inDouble && !inTemplate && ch === "'") {
      inSingle = !inSingle;
      continue;
    }
    if (!inSingle && !inTemplate && ch === '"') {
      inDouble = !inDouble;
      continue;
    }
    if (!inSingle && !inDouble && ch === "`") {
      inTemplate = !inTemplate;
      continue;
    }
    if (inSingle || inDouble || inTemplate) {
      continue;
    }

    if (ch === "(") {
      depth++;
    } else if (ch === ")") {
      depth--;
      if (depth === 0) {
        return i;
      }
    }
  }

  return -1;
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
  const content = stripCommentsForParsing(rawContent);
  const routes: InspectedRoute[] = [];
  const features: InspectedFeature[] = [];
  const tokens: InspectedToken[] = [];
  const components: InspectedComponent[] = [];
  const diagnostics: InspectDiagnostic[] = [];

  // 1. Collect tokens: createToken<...>("Name")
  const tokenRegex =
    /(?:export\s+)?(?:const|let)\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*=\s*createToken(?:<[^>]*>)?\(\s*["'`]([^"'`]+)["'`]/g;
  let match: RegExpExecArray | null;
  while ((match = tokenRegex.exec(content)) !== null) {
    const variableName = match[1];
    const tokenName = match[2];
    if (!variableName || !tokenName) continue;
    const pos = getLineAndColumn(content, match.index);
    tokens.push({
      file: relFile,
      line: pos.line,
      tokenName,
      variableName,
    });
  }

  // 2. Collect route calls on router/app instances and route groups (routes.group("/prefix", (g) => ...))
  const groupBodyRanges: (readonly [number, number])[] = [];

  const scanRouteCallsInSlice = (
    sliceStart: number,
    sliceEnd: number,
    prefix: string,
    receivers: readonly string[],
    excludedRanges: readonly (readonly [number, number])[],
    defaultSourceKind: "router" | "app",
  ): void => {
    const slice = content.slice(sliceStart, sliceEnd);
    const receiverAlt = receivers.map((r) => r.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
    const callRegex = new RegExp(
      `\\b(${receiverAlt})\\s*\\.\\s*(get|post|put|patch|delete|head|options|all)\\(\\s*["'\`]([^"'\`]*)["'\`]`,
      "g",
    );
    let callMatch: RegExpExecArray | null;
    while ((callMatch = callRegex.exec(slice)) !== null) {
      const absIndex = sliceStart + callMatch.index;
      if (isInsideRanges(absIndex, excludedRanges)) {
        continue;
      }
      const receiver = callMatch[1];
      const rawMethod = callMatch[2];
      const routePath = callMatch[3] ?? "";
      if (!receiver || !rawMethod) continue;

      const pos = getLineAndColumn(content, absIndex);
      const method = rawMethod.toUpperCase();
      const sourceKind = receiver === "app" ? "app" : defaultSourceKind;

      if (prefix.length === 0 && (routePath.length === 0 || !routePath.startsWith("/"))) {
        diagnostics.push({
          code: "ROVIX_ROUTE_PATH_LEADING_SLASH",
          column: pos.column,
          file: relFile,
          line: pos.line,
          message: `Route "${method} ${routePath}" should start with "/".`,
          remediation: `Change "${routePath}" to "/${routePath.replace(/^\/+/, "")}".`,
          severity: "warn",
        });
      }

      const normalizedPath = routePath.startsWith("/") ? routePath : `/${routePath}`;
      const fullPath =
        prefix.length > 0 ? normalizeJoinedPath(prefix, normalizedPath) : normalizedPath;

      routes.push({
        column: pos.column,
        file: relFile,
        fullPath,
        line: pos.line,
        method,
        path: routePath,
        sourceKind,
      });
    }
  };

  const scanGroupsInSlice = (
    sliceStart: number,
    sliceEnd: number,
    currentPrefix: string,
    parentReceivers: readonly string[],
  ): readonly (readonly [number, number])[] => {
    const slice = content.slice(sliceStart, sliceEnd);
    const receiverAlt = parentReceivers
      .map((r) => r.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join("|");
    const groupRegex = new RegExp(
      `\\b(${receiverAlt})\\s*\\.\\s*group\\s*\\(\\s*["'\`]([^"'\`]*)["'\`]`,
      "g",
    );
    const localRanges: (readonly [number, number])[] = [];
    let groupMatch: RegExpExecArray | null;

    while ((groupMatch = groupRegex.exec(slice)) !== null) {
      const receiver = groupMatch[1] ?? "routes";
      const groupPrefix = groupMatch[2] ?? "/";
      const absMatchStart = sliceStart + groupMatch.index;
      if (isInsideRanges(absMatchStart, localRanges)) {
        continue;
      }

      const openParenOffset = slice.indexOf("(", groupMatch.index);
      if (openParenOffset === -1) continue;
      const absOpenParen = sliceStart + openParenOffset;
      const absCloseParen = findMatchingParen(content, absOpenParen);
      if (absCloseParen === -1) continue;

      const argsText = content.slice(absOpenParen + 1, absCloseParen);
      const cbMatch =
        /(?:\(\s*([A-Za-z_$][A-Za-z0-9_$]*)(?:\s*:[^)]*)?\s*\)|([A-Za-z_$][A-Za-z0-9_$]*))\s*=>\s*\{|function\s*\(\s*([A-Za-z_$][A-Za-z0-9_$]*)\s*\)\s*\{/.exec(
          argsText,
        );
      if (!cbMatch) continue;

      const cbParam = cbMatch[1] ?? cbMatch[2] ?? cbMatch[3] ?? "routes";
      const braceRelInArgs = cbMatch.index + cbMatch[0].length - 1;
      const absBraceOpen = absOpenParen + 1 + braceRelInArgs;
      const bodySlice = extractBalancedBlock(content, absBraceOpen);
      const absBodyStart = absBraceOpen + 1;
      const absBodyEnd = absBodyStart + bodySlice.length;

      const combinedPrefix =
        currentPrefix.length > 0
          ? normalizeJoinedPath(currentPrefix, groupPrefix)
          : normalizeJoinedPath("", groupPrefix);
      const groupReceivers = [...new Set([cbParam, "routes", "router", "app"])];
      const nestedRanges = scanGroupsInSlice(
        absBodyStart,
        absBodyEnd,
        combinedPrefix,
        groupReceivers,
      );
      scanRouteCallsInSlice(
        absBodyStart,
        absBodyEnd,
        combinedPrefix,
        groupReceivers,
        nestedRanges,
        receiver === "app" ? "app" : "router",
      );

      const range: readonly [number, number] = [absBodyStart, absBodyEnd];
      localRanges.push(range);
      groupBodyRanges.push(range);
    }

    return localRanges;
  };

  scanGroupsInSlice(0, content.length, "", ["routes", "router", "app"]);
  scanRouteCallsInSlice(
    0,
    content.length,
    "",
    ["routes", "router", "app"],
    groupBodyRanges,
    "router",
  );

  // 2b. Collect defineController({ prefix, controller, routes: { ... } })
  const defineControllerRegex = /defineController\s*\(\s*\{/g;
  while ((match = defineControllerRegex.exec(content)) !== null) {
    const openBraceIndex = match.index + match[0].length - 1;
    const block = extractBalancedBlock(content, openBraceIndex);

    const prefixMatch = /\bprefix\s*:\s*["'`]([^"'`]*)["'`]/.exec(block);
    const prefix = prefixMatch?.[1] ?? "";

    const routesFieldMatch = /\broutes\s*:\s*\{/.exec(block);
    if (!routesFieldMatch) continue;

    const routesOpenIdx = routesFieldMatch.index + routesFieldMatch[0].length - 1;
    const routesBlock = extractBalancedBlock(block, routesOpenIdx);
    const routeEntryRegex =
      /["'`](GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|ALL)\s+([^"'`]+)["'`]\s*:\s*(?:["'`]([^"'`]+)["'`]|(\{[^}]*\}))?/gi;
    let routeMatch: RegExpExecArray | null;
    while ((routeMatch = routeEntryRegex.exec(routesBlock)) !== null) {
      const entryMethod = routeMatch[1]?.toUpperCase();
      const entryPath = routeMatch[2] ?? "/";
      if (!entryMethod) continue;

      let handlerName = routeMatch[3];
      if (handlerName === undefined && routeMatch[4] !== undefined) {
        const actionMatch = /\baction\s*:\s*["'`]([^"'`]+)["'`]/.exec(routeMatch[4]);
        handlerName = actionMatch?.[1];
      }

      const absIndex = openBraceIndex + 1 + routesOpenIdx + 1 + routeMatch.index;
      const entryPos = getLineAndColumn(content, absIndex);
      routes.push({
        column: entryPos.column,
        file: relFile,
        fullPath: normalizeJoinedPath(prefix, entryPath),
        ...(handlerName !== undefined ? { handlerName } : {}),
        line: entryPos.line,
        method: entryMethod,
        path: entryPath,
        sourceKind: "controller",
      });
    }
  }

  // 3. Collect defineFeature({ name: "...", ... })
  const featureRegex =
    /(?:export\s+)?const\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*=\s*defineFeature\s*\(\s*\{/g;
  while ((match = featureRegex.exec(content)) !== null) {
    const variableName = match[1];
    if (!variableName) continue;
    const openBraceIndex = match.index + match[0].length - 1;
    const block = extractBalancedBlock(content, openBraceIndex);
    const pos = getLineAndColumn(content, match.index);

    const nameMatch = /\bname\s*:\s*["'`]([^"'`]+)["'`]/.exec(block);
    const featureName = nameMatch?.[1] ?? variableName;

    const exportsMatch = /\bexports\s*:\s*\[([^\]]*)\]/.exec(block);
    const exportsList = exportsMatch?.[1] ? extractStringList(exportsMatch[1]) : [];

    const depsMatch = /\bdependencies\s*:\s*\[([^\]]*)\]/.exec(block);
    const depsList = depsMatch?.[1] ? extractStringList(depsMatch[1]) : [];

    const globalMatch = /\bglobal\s*:\s*(true|false)/.exec(block);
    const isGlobal = globalMatch?.[1] === "true";

    features.push({
      dependencies: depsList,
      exports: exportsList,
      file: relFile,
      global: isGlobal,
      line: pos.line,
      name: featureName,
      variableName,
    });

    components.push({
      file: relFile,
      injectTokens: [],
      kind: "feature",
      line: pos.line,
      name: featureName,
      style: "functional",
    });

    // Check inline routes inside defineFeature({ routes: { "GET /items": ... } })
    const featureRoutesMatch = /\broutes\s*:\s*\{/.exec(block);
    if (featureRoutesMatch) {
      const routesOpenIdx = featureRoutesMatch.index + featureRoutesMatch[0].length - 1;
      const routesBlock = extractBalancedBlock(block, routesOpenIdx);
      const routeEntryRegex =
        /["'`](GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|ALL)\s+([^"'`]+)["'`]\s*:/gi;
      let routeMatch: RegExpExecArray | null;
      while ((routeMatch = routeEntryRegex.exec(routesBlock)) !== null) {
        const entryMethod = routeMatch[1]?.toUpperCase();
        const entryPath = routeMatch[2] ?? "/";
        if (!entryMethod) continue;
        const absIndex = openBraceIndex + 1 + routesOpenIdx + 1 + routeMatch.index;
        const entryPos = getLineAndColumn(content, absIndex);
        routes.push({
          column: entryPos.column,
          file: relFile,
          fullPath: normalizeJoinedPath("", entryPath),
          line: entryPos.line,
          method: entryMethod,
          path: entryPath,
          sourceKind: "feature",
        });
      }
    }
  }

  // 4. Collect classes: class XController / XRoute / XService / ... with static readonly inject / routes
  const classRegex =
    /(?:export\s+)?class\s+([A-Za-z_$][A-Za-z0-9_$]*)(?:\s+extends\s+[A-Za-z0-9_$.]+)?\s*\{/g;
  while ((match = classRegex.exec(content)) !== null) {
    const className = match[1];
    if (!className) continue;
    const openBraceIndex = match.index + match[0].length - 1;
    const block = extractBalancedBlock(content, openBraceIndex);
    const pos = getLineAndColumn(content, match.index);

    const injectMatch = /\bstatic\s+(?:readonly\s+)?inject\s*=\s*\[([^\]]*)\]/.exec(block);
    const injectTokens = injectMatch?.[1] ? extractStringList(injectMatch[1]) : [];

    const prefixMatch = /\bstatic\s+(?:readonly\s+)?prefix\s*=\s*["'`]([^"'`]*)["'`]/.exec(block);
    const prefix = prefixMatch?.[1] ?? "";

    const staticRoutesMatch = /\bstatic\s+(?:readonly\s+)?routes\s*=\s*\{/.exec(block);
    if (staticRoutesMatch) {
      const routesOpenIdx = staticRoutesMatch.index + staticRoutesMatch[0].length - 1;
      const routesBlock = extractBalancedBlock(block, routesOpenIdx);
      const routeEntryRegex =
        /["'`](GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|ALL)\s+([^"'`]+)["'`]\s*:\s*["'`]([^"'`]+)["'`]/gi;
      let routeMatch: RegExpExecArray | null;
      while ((routeMatch = routeEntryRegex.exec(routesBlock)) !== null) {
        const entryMethod = routeMatch[1]?.toUpperCase();
        const entryPath = routeMatch[2] ?? "/";
        const handlerName = routeMatch[3];
        if (!entryMethod) continue;
        const absIndex = openBraceIndex + 1 + routesOpenIdx + 1 + routeMatch.index;
        const entryPos = getLineAndColumn(content, absIndex);
        routes.push({
          column: entryPos.column,
          file: relFile,
          fullPath: normalizeJoinedPath(prefix, entryPath),
          handlerName,
          line: entryPos.line,
          method: entryMethod,
          path: entryPath,
          sourceKind: "route-class",
        });
      }
    }

    const kind = inferComponentKindFromClass(className, relFile);
    if (kind !== undefined) {
      components.push({
        file: relFile,
        injectTokens,
        kind,
        line: pos.line,
        name: className,
        style: "class",
      });
    }
  }

  // 5. Collect functional exported RovixJS helpers (registerXRoutes, registerXController, createXService, etc.)
  const fnRegex = /export\s+(?:async\s+)?function\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*\(/g;
  while ((match = fnRegex.exec(content)) !== null) {
    const fnName = match[1];
    if (!fnName) continue;
    const pos = getLineAndColumn(content, match.index);
    let kind: InspectedComponentKind | undefined;
    if (fnName.startsWith("register") && fnName.endsWith("Routes")) kind = "route";
    else if (fnName.startsWith("register") && fnName.endsWith("Controller")) kind = "controller";
    else if (fnName.endsWith("Middleware")) kind = "middleware";
    else if (fnName.endsWith("Guard")) kind = "guard";
    else if (fnName.startsWith("validate") || /\.validator\.(?:ts|mts|js|mjs)$/.test(relFile)) {
      kind = "validator";
    } else if (fnName.startsWith("create") && fnName.endsWith("Service")) kind = "service";
    else if (fnName.startsWith("create") && fnName.endsWith("Repository")) kind = "repository";

    if (kind !== undefined) {
      components.push({
        file: relFile,
        injectTokens: [],
        kind,
        line: pos.line,
        name: fnName,
        style: "functional",
      });
    }
  }

  return { components, diagnostics, features, routes, tokens };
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

  const routes: InspectedRoute[] = [];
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
      const parsed = inspectSourceContent(raw, relFile);
      routes.push(...parsed.routes);
      features.push(...parsed.features);
      tokens.push(...parsed.tokens);
      components.push(...parsed.components);
      diagnostics.push(...parsed.diagnostics);
      scannedFiles++;
    } catch {
      skippedFiles++;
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
