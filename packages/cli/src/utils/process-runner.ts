import { spawn, type ChildProcess } from "node:child_process";
import { watch, type FSWatcher } from "node:fs";
import { access, readdir, readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, extname, isAbsolute, join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { assertSafePathWithinRoot, toPosixPath } from "./path-safety.js";

import type { InspectFlagConfig, ProjectContext, RovixProjectConfig } from "../types.js";

const DEV_ENTRY_CANDIDATES = [
  "src/server.ts",
  "src/main.ts",
  "src/index.ts",
  "src/server/main.ts",
  "src/server.mts",
  "src/main.mts",
  "src/index.mts",
  "src/server.js",
  "src/main.js",
  "src/index.js",
  "src/server/main.js",
  "server.ts",
  "main.ts",
  "index.ts",
  "server.js",
  "main.js",
  "index.js",
] as const;

const PROD_ENTRY_CANDIDATES = [
  "dist/src/server.js",
  "dist/src/main.js",
  "dist/src/index.js",
  "dist/server.js",
  "dist/main.js",
  "dist/index.js",
  "dist/server/main.js",
  "dist/server/index.js",
  "dist/src/server.mjs",
  "dist/src/main.mjs",
  "dist/server.mjs",
  "dist/main.mjs",
] as const;

const IGNORED_WATCH_DIRS = new Set([
  ".git",
  ".next",
  ".turbo",
  ".vercel",
  "build",
  "coverage",
  "dist",
  "node_modules",
]);

const WATCHED_EXTENSIONS = new Set([
  ".cjs",
  ".cts",
  ".js",
  ".json",
  ".jsx",
  ".mjs",
  ".mts",
  ".ts",
  ".tsx",
]);

const TYPESCRIPT_EXTENSIONS = new Set([".ts", ".mts", ".cts", ".tsx"]);
const JAVASCRIPT_EXTENSIONS = new Set([".js", ".mjs", ".cjs"]);

export interface TsconfigInfo {
  readonly exists: boolean;
  readonly hasReferences: boolean;
  readonly outDir?: string | undefined;
  readonly path: string;
  readonly rootDir?: string | undefined;
}

export async function fileExists(targetPath: string): Promise<boolean> {
  try {
    await access(targetPath);
    return true;
  } catch {
    return false;
  }
}

export function isTypeScriptFile(filePath: string): boolean {
  return TYPESCRIPT_EXTENSIONS.has(extname(filePath).toLowerCase());
}

export function isJavaScriptFile(filePath: string): boolean {
  return JAVASCRIPT_EXTENSIONS.has(extname(filePath).toLowerCase());
}

export function stripJsonComments(input: string): string {
  let out = "";
  let inString = false;
  let stringChar = "";
  let inLineComment = false;
  let inBlockComment = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    const next = input[i + 1];
    if (ch === undefined) continue;

    if (inLineComment) {
      if (ch === "\n") {
        inLineComment = false;
        out += ch;
      }
      continue;
    }

    if (inBlockComment) {
      if (ch === "*" && next === "/") {
        inBlockComment = false;
        i++;
      }
      continue;
    }

    if (inString) {
      out += ch;
      if (ch === "\\") {
        if (next !== undefined) {
          out += next;
          i++;
        }
        continue;
      }
      if (ch === stringChar) {
        inString = false;
      }
      continue;
    }

    if (ch === '"' || ch === "'") {
      inString = true;
      stringChar = ch;
      out += ch;
      continue;
    }

    if (ch === "/" && next === "/") {
      inLineComment = true;
      i++;
      continue;
    }

    if (ch === "/" && next === "*") {
      inBlockComment = true;
      i++;
      continue;
    }

    out += ch;
  }

  return out.replace(/,\s*([}\]])/g, "$1");
}

function parseRovixConfigRecord(raw: unknown): RovixProjectConfig {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return {};
  }
  const rec = raw as Record<string, unknown>;
  const buildScripts = Array.isArray(rec["buildScripts"])
    ? rec["buildScripts"].filter(
        (item): item is string => typeof item === "string" && item.length > 0,
      )
    : undefined;
  const watchPaths = Array.isArray(rec["watchPaths"])
    ? rec["watchPaths"].filter(
        (item): item is string => typeof item === "string" && item.length > 0,
      )
    : undefined;

  return {
    buildScripts: buildScripts && buildScripts.length > 0 ? buildScripts : undefined,
    entry:
      typeof rec["entry"] === "string" && rec["entry"].trim().length > 0
        ? rec["entry"].trim()
        : undefined,
    prodEntry:
      typeof rec["prodEntry"] === "string" && rec["prodEntry"].trim().length > 0
        ? rec["prodEntry"].trim()
        : undefined,
    tsconfig:
      typeof rec["tsconfig"] === "string" && rec["tsconfig"].trim().length > 0
        ? rec["tsconfig"].trim()
        : undefined,
    watchPaths: watchPaths && watchPaths.length > 0 ? watchPaths : undefined,
  };
}

export async function readRovixProjectConfig(
  projectRoot: string,
  context?: ProjectContext,
): Promise<RovixProjectConfig> {
  const configFile = join(projectRoot, "rovix.config.json");
  if (await fileExists(configFile)) {
    try {
      const content = await readFile(configFile, "utf8");
      return parseRovixConfigRecord(JSON.parse(content));
    } catch {
      return {};
    }
  }

  if (context && context.packageJson["rovix"] !== undefined) {
    return parseRovixConfigRecord(context.packageJson["rovix"]);
  }

  const pkgPath = join(projectRoot, "package.json");
  if (await fileExists(pkgPath)) {
    try {
      const content = await readFile(pkgPath, "utf8");
      const parsed = JSON.parse(content) as Record<string, unknown>;
      return parseRovixConfigRecord(parsed["rovix"]);
    } catch {
      return {};
    }
  }

  return {};
}

export async function readTsconfigInfo(
  projectRoot: string,
  explicitTsconfig?: string,
): Promise<TsconfigInfo> {
  const candidate = explicitTsconfig
    ? isAbsolute(explicitTsconfig)
      ? explicitTsconfig
      : join(projectRoot, explicitTsconfig)
    : join(projectRoot, "tsconfig.json");
  const safePath = assertSafePathWithinRoot(candidate, projectRoot);

  if (!(await fileExists(safePath))) {
    return {
      exists: false,
      hasReferences: false,
      path: safePath,
    };
  }

  try {
    const raw = await readFile(safePath, "utf8");
    const parsed = JSON.parse(stripJsonComments(raw)) as {
      compilerOptions?: Record<string, unknown>;
      references?: unknown;
    };
    const compilerOptions = parsed.compilerOptions ?? {};
    const outDir =
      typeof compilerOptions["outDir"] === "string" ? compilerOptions["outDir"] : undefined;
    const rootDir =
      typeof compilerOptions["rootDir"] === "string" ? compilerOptions["rootDir"] : undefined;
    const hasReferences = Array.isArray(parsed.references) && parsed.references.length > 0;

    return {
      exists: true,
      hasReferences,
      outDir,
      path: safePath,
      rootDir,
    };
  } catch {
    return {
      exists: true,
      hasReferences: false,
      path: safePath,
    };
  }
}

export function resolveSafeProjectFile(projectRoot: string, candidatePath: string): string {
  if (candidatePath.includes("\0")) {
    throw new Error(`Invalid path "${candidatePath}": path must not contain null bytes.`);
  }
  const normalizedCandidate = candidatePath.replace(/\\/g, "/");
  const target = isAbsolute(normalizedCandidate)
    ? normalizedCandidate
    : join(projectRoot, normalizedCandidate);
  return assertSafePathWithinRoot(target, projectRoot);
}

export async function resolveDevelopmentEntry(
  projectRoot: string,
  config: RovixProjectConfig,
  explicitEntry?: string,
): Promise<string | undefined> {
  const rawExplicit = explicitEntry ?? config.entry;
  if (rawExplicit !== undefined) {
    const safePath = resolveSafeProjectFile(projectRoot, rawExplicit);
    return (await fileExists(safePath)) ? safePath : undefined;
  }

  for (const candidate of DEV_ENTRY_CANDIDATES) {
    const absPath = join(projectRoot, candidate);
    if (await fileExists(absPath)) {
      return absPath;
    }
  }

  return undefined;
}

function mapSourceEntryToCompiledPath(
  projectRoot: string,
  sourceEntry: string,
  tsconfig: TsconfigInfo,
): readonly string[] {
  const mapped: string[] = [];
  const outDirRel = tsconfig.outDir ?? "dist";
  const outDirAbs = assertSafePathWithinRoot(
    isAbsolute(outDirRel) ? outDirRel : join(projectRoot, outDirRel),
    projectRoot,
  );
  const compiledName = sourceEntry.replace(/\.(mts|cts|tsx|ts)$/i, (ext) =>
    ext.toLowerCase() === ".mts" ? ".mjs" : ext.toLowerCase() === ".cts" ? ".cjs" : ".js",
  );

  if (tsconfig.rootDir !== undefined) {
    const rootDirAbs = assertSafePathWithinRoot(
      isAbsolute(tsconfig.rootDir) ? tsconfig.rootDir : join(projectRoot, tsconfig.rootDir),
      projectRoot,
    );
    const relFromRootDir = relative(rootDirAbs, compiledName);
    if (!relFromRootDir.startsWith("..") && !isAbsolute(relFromRootDir)) {
      mapped.push(join(outDirAbs, relFromRootDir));
    }
  }

  const relFromProject = relative(projectRoot, compiledName);
  if (!relFromProject.startsWith("..")) {
    mapped.push(join(outDirAbs, relFromProject));
    if (
      relFromProject.startsWith(`src${process.platform === "win32" ? "\\" : "/"}`) ||
      relFromProject.startsWith("src/")
    ) {
      const strippedSrc = relFromProject.replace(/^src[/\\]/, "");
      mapped.push(join(outDirAbs, strippedSrc));
    }
  }

  return mapped;
}

export async function resolveProductionEntry(
  projectRoot: string,
  config: RovixProjectConfig,
  tsconfig: TsconfigInfo,
  packageJson: Record<string, unknown> | undefined,
  explicitEntry?: string,
): Promise<string | undefined> {
  const candidates: string[] = [];

  if (explicitEntry !== undefined) {
    const safeExplicit = resolveSafeProjectFile(projectRoot, explicitEntry);
    if (isTypeScriptFile(safeExplicit)) {
      candidates.push(...mapSourceEntryToCompiledPath(projectRoot, safeExplicit, tsconfig));
    } else {
      candidates.push(safeExplicit);
    }
  }

  if (config.prodEntry !== undefined) {
    candidates.push(resolveSafeProjectFile(projectRoot, config.prodEntry));
  }

  if (config.entry !== undefined && explicitEntry === undefined) {
    const safeConfigEntry = resolveSafeProjectFile(projectRoot, config.entry);
    if (isTypeScriptFile(safeConfigEntry)) {
      candidates.push(...mapSourceEntryToCompiledPath(projectRoot, safeConfigEntry, tsconfig));
    } else {
      candidates.push(safeConfigEntry);
    }
  }

  for (const devCandidate of DEV_ENTRY_CANDIDATES) {
    const absDev = join(projectRoot, devCandidate);
    if (isTypeScriptFile(absDev) && (await fileExists(absDev))) {
      candidates.push(...mapSourceEntryToCompiledPath(projectRoot, absDev, tsconfig));
    }
  }

  for (const relCandidate of PROD_ENTRY_CANDIDATES) {
    candidates.push(join(projectRoot, relCandidate));
  }

  const mainField = packageJson?.["main"];
  if (typeof mainField === "string" && mainField.trim().length > 0) {
    try {
      const safeMain = resolveSafeProjectFile(projectRoot, mainField.trim());
      if (isJavaScriptFile(safeMain)) {
        candidates.push(safeMain);
      }
    } catch {
      // Ignore unsafe main field paths
    }
  }

  if (!tsconfig.exists && explicitEntry === undefined && config.prodEntry === undefined) {
    for (const devCandidate of DEV_ENTRY_CANDIDATES) {
      if (isJavaScriptFile(devCandidate)) {
        candidates.push(join(projectRoot, devCandidate));
      }
    }
  }

  const seen = new Set<string>();
  for (const candidate of candidates) {
    if (seen.has(candidate)) continue;
    seen.add(candidate);
    if (await fileExists(candidate)) {
      return candidate;
    }
  }

  return undefined;
}

function getModuleResolvers(projectRoot: string): readonly NodeJS.Require[] {
  const resolvers: NodeJS.Require[] = [];
  try {
    resolvers.push(createRequire(join(projectRoot, "package.json")));
  } catch {
    // Ignore invalid projectRoot package anchor
  }
  try {
    const cliDir = dirname(fileURLToPath(import.meta.url));
    resolvers.push(createRequire(join(cliDir, "..", "..", "package.json")));
  } catch {
    // Ignore fallback resolver error
  }
  return resolvers;
}

export function resolveTypeScriptCompilerBin(projectRoot: string): string | undefined {
  for (const req of getModuleResolvers(projectRoot)) {
    try {
      return req.resolve("typescript/bin/tsc");
    } catch {
      // Try next resolver
    }
  }
  return undefined;
}

export function resolveTsxEsmLoaderUrl(projectRoot: string): string | undefined {
  for (const req of getModuleResolvers(projectRoot)) {
    for (const target of ["tsx/esm", "tsx/dist/esm/index.mjs"]) {
      try {
        const resolved = req.resolve(target);
        return pathToFileURL(resolved).href;
      } catch {
        // Try next candidate
      }
    }
  }
  return undefined;
}

export async function detectProjectPackageManager(
  projectRoot: string,
  packageJson?: Record<string, unknown>,
): Promise<"pnpm" | "npm" | "yarn"> {
  if (await fileExists(join(projectRoot, "pnpm-lock.yaml"))) return "pnpm";
  if (await fileExists(join(projectRoot, "yarn.lock"))) return "yarn";
  if (await fileExists(join(projectRoot, "package-lock.json"))) return "npm";

  const pkgManagerField = packageJson?.["packageManager"];
  if (typeof pkgManagerField === "string") {
    if (pkgManagerField.startsWith("pnpm@")) return "pnpm";
    if (pkgManagerField.startsWith("yarn@")) return "yarn";
    if (pkgManagerField.startsWith("npm@")) return "npm";
  }

  const userAgent = process.env["npm_config_user_agent"] ?? "";
  if (userAgent.startsWith("pnpm/")) return "pnpm";
  if (userAgent.startsWith("yarn/")) return "yarn";
  return "npm";
}

export function isLoopbackHost(host: string): boolean {
  const normalized = host.trim().toLowerCase();
  return (
    normalized === "127.0.0.1" ||
    normalized === "localhost" ||
    normalized === "::1" ||
    normalized === "[::1]"
  );
}

export function parseInspectValue(
  flagName: string,
  rawValue: string | undefined,
  mode: "inspect" | "inspect-brk",
): InspectFlagConfig {
  if (rawValue === undefined || rawValue.trim().length === 0) {
    return { host: "127.0.0.1", mode, port: 9229 };
  }

  const trimmed = rawValue.trim();
  if (/[\s\0]/.test(trimmed)) {
    throw new Error(
      `Invalid ${flagName} value "${rawValue}": whitespace or null bytes are not allowed.`,
    );
  }

  if (/^\d+$/.test(trimmed)) {
    const port = Number(trimmed);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error(
        `Invalid ${flagName} port "${trimmed}". Expected an integer between 1 and 65535.`,
      );
    }
    return { host: "127.0.0.1", mode, port };
  }

  const lastColon = trimmed.lastIndexOf(":");
  if (lastColon <= 0) {
    throw new Error(
      `Invalid ${flagName} value "${rawValue}". Use <port> or <host>:<port> (e.g. 9229 or 127.0.0.1:9229).`,
    );
  }

  const host = trimmed.slice(0, lastColon);
  const portStr = trimmed.slice(lastColon + 1);
  if (!/^\d+$/.test(portStr)) {
    throw new Error(
      `Invalid ${flagName} port "${portStr}". Expected an integer between 1 and 65535.`,
    );
  }

  const port = Number(portStr);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(
      `Invalid ${flagName} port "${portStr}". Expected an integer between 1 and 65535.`,
    );
  }

  return { host, mode, port };
}

export function formatNodeInspectArg(inspect: InspectFlagConfig): string {
  const flag = inspect.mode === "inspect-brk" ? "--inspect-brk" : "--inspect";
  return `${flag}=${inspect.host}:${String(inspect.port)}`;
}

export interface SpawnedProcessResult {
  readonly exitCode: number;
  readonly signal: NodeJS.Signals | null;
}

export async function terminateChildProcess(
  child: ChildProcess,
  gracefulTimeoutMs = 4000,
): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) {
    return;
  }

  await new Promise<void>((resolveDone) => {
    let settled = false;
    const finish = (): void => {
      if (settled) return;
      settled = true;
      clearTimeout(forceTimer);
      resolveDone();
    };

    child.once("exit", finish);
    child.once("error", finish);

    const forceTimer = setTimeout(() => {
      try {
        if (child.exitCode === null && child.signalCode === null) {
          child.kill("SIGKILL");
        }
      } catch {
        // Process may already have exited
      }
      // Guarantee resolution even if Windows delays exit event
      setTimeout(finish, 250).unref();
    }, gracefulTimeoutMs);
    forceTimer.unref();

    try {
      child.kill("SIGTERM");
    } catch {
      finish();
    }
  });
}

export function spawnPackageManagerScript(
  pm: "pnpm" | "npm" | "yarn",
  scriptName: string,
  cwd: string,
  env: NodeJS.ProcessEnv,
): ChildProcess {
  const npmExecPath = process.env["npm_execpath"];
  if (
    pm === "pnpm" &&
    npmExecPath !== undefined &&
    npmExecPath.toLowerCase().includes("pnpm") &&
    [".cjs", ".js", ".mjs"].includes(extname(npmExecPath).toLowerCase())
  ) {
    return spawn(process.execPath, [npmExecPath, "run", scriptName], {
      cwd,
      env,
      stdio: "inherit",
      windowsHide: true,
    });
  }

  if (process.platform === "win32") {
    const comSpec = process.env["ComSpec"] ?? "cmd.exe";
    return spawn(comSpec, ["/d", "/s", "/c", `${pm}.cmd`, "run", scriptName], {
      cwd,
      env,
      shell: false,
      stdio: "inherit",
      windowsHide: true,
    });
  }

  return spawn(pm, ["run", scriptName], {
    cwd,
    env,
    shell: false,
    stdio: "inherit",
  });
}

export function waitForChildExit(child: ChildProcess): Promise<SpawnedProcessResult> {
  if (child.exitCode !== null || child.signalCode !== null) {
    return Promise.resolve({
      exitCode: child.exitCode ?? 1,
      signal: child.signalCode,
    });
  }

  return new Promise<SpawnedProcessResult>((resolveExit, rejectExit) => {
    const onError = (err: Error): void => {
      cleanup();
      rejectExit(err);
    };
    const onExit = (code: number | null, signal: NodeJS.Signals | null): void => {
      cleanup();
      resolveExit({
        exitCode: code ?? (signal ? 0 : 1),
        signal,
      });
    };
    const cleanup = (): void => {
      child.off("error", onError);
      child.off("exit", onExit);
    };

    child.once("error", onError);
    child.once("exit", onExit);
  });
}

export interface ProjectWatcherHandle {
  close(): void;
}

function shouldIgnorePath(relPath: string): boolean {
  const normalized = toPosixPath(relPath);
  const parts = normalized.split("/");
  for (const part of parts) {
    if (IGNORED_WATCH_DIRS.has(part) || part.startsWith(".rovixjs-staging-")) {
      return true;
    }
  }
  return false;
}

function isRelevantWatchFilename(filename: string | Buffer | null): boolean {
  if (filename === null) return true;
  const text = typeof filename === "string" ? filename : filename.toString("utf8");
  if (text.length === 0) return true;
  if (shouldIgnorePath(text)) return false;
  if (text.endsWith("~") || text.endsWith(".tmp") || text.endsWith(".swp")) return false;
  const ext = extname(text).toLowerCase();
  if (ext.length === 0) return true;
  return WATCHED_EXTENSIONS.has(ext);
}

async function collectSubdirectories(dir: string, out: string[] = []): Promise<string[]> {
  out.push(dir);
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (IGNORED_WATCH_DIRS.has(entry.name) || entry.name.startsWith(".rovixjs-staging-")) {
        continue;
      }
      await collectSubdirectories(join(dir, entry.name), out);
    }
  } catch {
    // Ignore unreadable directories
  }
  return out;
}

export async function createProjectWatcher(
  projectRoot: string,
  watchRoots: readonly string[],
  onChange: (changedPath: string) => void,
  debounceMs = 150,
): Promise<ProjectWatcherHandle> {
  const watchers: FSWatcher[] = [];
  let closed = false;
  let debounceTimer: NodeJS.Timeout | undefined;
  let latestChanged = "";

  const triggerDebounced = (relPath: string): void => {
    if (closed) return;
    latestChanged = relPath;
    if (debounceTimer !== undefined) {
      clearTimeout(debounceTimer);
    }
    debounceTimer = setTimeout(() => {
      debounceTimer = undefined;
      if (!closed) {
        onChange(latestChanged);
      }
    }, debounceMs);
  };

  for (const watchRoot of watchRoots) {
    if (!(await fileExists(watchRoot))) continue;

    let recursiveSucceeded: boolean;
    try {
      const watcher = watch(watchRoot, { recursive: true }, (_eventType, filename) => {
        if (!isRelevantWatchFilename(filename)) return;
        const rel =
          filename !== null
            ? toPosixPath(relative(projectRoot, join(watchRoot, filename)))
            : toPosixPath(relative(projectRoot, watchRoot));
        if (shouldIgnorePath(rel)) return;
        triggerDebounced(rel);
      });
      watcher.on("error", () => {
        // Ignore transient watcher errors during atomic editor saves
      });
      watchers.push(watcher);
      recursiveSucceeded = true;
    } catch {
      recursiveSucceeded = false;
    }

    if (!recursiveSucceeded) {
      const dirs = await collectSubdirectories(watchRoot);
      for (const dir of dirs) {
        try {
          const watcher = watch(dir, (_eventType, filename) => {
            if (!isRelevantWatchFilename(filename)) return;
            const rel =
              filename !== null
                ? toPosixPath(relative(projectRoot, join(dir, filename)))
                : toPosixPath(relative(projectRoot, dir));
            if (shouldIgnorePath(rel)) return;
            triggerDebounced(rel);
          });
          watcher.on("error", () => {
            // Ignore transient watcher errors
          });
          watchers.push(watcher);
        } catch {
          // Ignore individual unwatched directory
        }
      }
    }
  }

  return {
    close(): void {
      closed = true;
      if (debounceTimer !== undefined) {
        clearTimeout(debounceTimer);
        debounceTimer = undefined;
      }
      for (const watcher of watchers) {
        try {
          watcher.close();
        } catch {
          // Ignore close errors
        }
      }
      watchers.length = 0;
    },
  };
}
