import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  activate,
  applyWorkspaceDiagnostics,
  assertTrustedWorkspace,
  buildRouteTreeGroups,
  checkProtocolCompatibility,
  deactivate,
  evaluateWorkspaceTrust,
  extractFeatureStem,
  findRelatedFiles,
  RovixCliClient,
  RovixCompletionProvider,
  RovixDiagnosticsTreeProvider,
  RovixFeaturesTreeProvider,
  RovixRoutesTreeProvider,
  RovixTokenDefinitionProvider,
  UNTRUSTED_WORKSPACE_MESSAGE,
  waitForPendingRefresh,
  type CliRunnerFn,
  type VsCodeCompletionItem,
  type VsCodeCompletionProvider,
  type VsCodeDefinitionProvider,
  type VsCodeDiagnostic,
  type VsCodeDisposable,
  type VsCodeExtensionContext,
  type VsCodeHost,
  type VsCodeQuickPickItem,
  type VsCodeTextDocument,
  type VsCodeTreeDataProvider,
  type VsCodeUri,
} from "../apps/vscode-extension/src/index.js";

const currentDir = dirname(fileURLToPath(import.meta.url));
const monorepoRoot = join(currentDir, "..");
const cliBinPath = join(monorepoRoot, "packages", "cli", "bin", "rovix.js");

function createMockHost(options: {
  readonly activeFile?: string;
  readonly cliPath?: string;
  readonly isTrusted: boolean;
  readonly quickPickResponses?: readonly (string | undefined)[];
  readonly inputBoxResponse?: string | undefined;
  readonly workspaceRoot: string;
}): {
  commands: Map<string, (...args: readonly unknown[]) => unknown>;
  completionProviders: VsCodeCompletionProvider[];
  definitionProviders: VsCodeDefinitionProvider[];
  diagnostics: Map<string, readonly VsCodeDiagnostic[]>;
  errorMessages: string[];
  grantTrust: () => void;
  host: VsCodeHost;
  infoMessages: string[];
  openedFiles: string[];
  treeProviders: Map<string, VsCodeTreeDataProvider<unknown>>;
  triggerWatchChange: (path: string) => void;
  warningMessages: string[];
} {
  const commands = new Map<string, (...args: readonly unknown[]) => unknown>();
  const completionProviders: VsCodeCompletionProvider[] = [];
  const definitionProviders: VsCodeDefinitionProvider[] = [];
  const diagnostics = new Map<string, readonly VsCodeDiagnostic[]>();
  const treeProviders = new Map<string, VsCodeTreeDataProvider<unknown>>();
  const infoMessages: string[] = [];
  const warningMessages: string[] = [];
  const errorMessages: string[] = [];
  const openedFiles: string[] = [];
  const trustListeners: (() => void)[] = [];
  const watchChangeListeners: ((uri: VsCodeUri) => void)[] = [];
  const quickPickQueue = [...(options.quickPickResponses ?? [])];
  let trusted = options.isTrusted;

  const uriFile = (fsPath: string): VsCodeUri => ({
    fsPath,
    scheme: "file",
    toString: () => `file://${fsPath}`,
  });

  const noopDisposable: VsCodeDisposable = {
    dispose: () => undefined,
  };

  const host: VsCodeHost = {
    commands: {
      async executeCommand<T = unknown>(command: string, ...args: readonly unknown[]): Promise<T> {
        const fn = commands.get(command);
        if (fn === undefined) {
          throw new Error(`Command not registered: ${command}`);
        }
        return (await fn(...args)) as T;
      },
      registerCommand(command, callback) {
        commands.set(command, callback);
        return noopDisposable;
      },
    },
    createTreeItem(label, collapsibleState) {
      return { collapsibleState, label };
    },
    languages: {
      createDiagnosticCollection() {
        return {
          clear() {
            diagnostics.clear();
          },
          delete(uri) {
            diagnostics.delete(uri.fsPath);
          },
          dispose: () => undefined,
          set(uri, items) {
            diagnostics.set(uri.fsPath, items);
          },
        };
      },
      registerCompletionItemProvider(_selector, provider) {
        completionProviders.push(provider);
        return noopDisposable;
      },
      registerDefinitionProvider(_selector, provider) {
        definitionProviders.push(provider);
        return noopDisposable;
      },
    },
    uriFile,
    window: {
      activeTextEditor:
        options.activeFile !== undefined
          ? {
              document: {
                getText: () => "",
                languageId: "typescript",
                lineAt: () => ({ text: "" }),
                uri: uriFile(options.activeFile),
              },
            }
          : undefined,
      createOutputChannel() {
        return {
          appendLine: () => undefined,
          dispose: () => undefined,
          show: () => undefined,
        };
      },
      registerTreeDataProvider(viewId, provider) {
        treeProviders.set(viewId, provider);
        return noopDisposable;
      },
      showErrorMessage(message) {
        errorMessages.push(message);
        return Promise.resolve(undefined);
      },
      showInformationMessage(message) {
        infoMessages.push(message);
        return Promise.resolve(undefined);
      },
      showInputBox() {
        return Promise.resolve(options.inputBoxResponse);
      },
      showQuickPick<T extends VsCodeQuickPickItem>(items: readonly T[]) {
        const wanted = quickPickQueue.shift();
        if (wanted === undefined) {
          return Promise.resolve(items[0]);
        }
        return Promise.resolve(
          items.find((item) => item.label === wanted || item.value === wanted),
        );
      },
      showTextDocument(uri) {
        openedFiles.push(uri.fsPath);
        return Promise.resolve(undefined);
      },
      showWarningMessage(message) {
        warningMessages.push(message);
        return Promise.resolve(undefined);
      },
    },
    workspace: {
      createFileSystemWatcher() {
        return {
          dispose: () => undefined,
          onDidChange(listener) {
            watchChangeListeners.push(listener);
            return noopDisposable;
          },
          onDidCreate: () => noopDisposable,
          onDidDelete: () => noopDisposable,
        };
      },
      getConfiguration() {
        return {
          get<T>(key: string, defaultValue: T): T {
            if (key === "cliPath" && options.cliPath !== undefined) {
              return options.cliPath as T;
            }
            return defaultValue;
          },
        };
      },
      get isTrusted() {
        return trusted;
      },
      onDidGrantWorkspaceTrust(listener) {
        trustListeners.push(listener);
        return noopDisposable;
      },
      workspaceFolders: [{ name: "test", uri: uriFile(options.workspaceRoot) }],
    },
  };

  return {
    commands,
    completionProviders,
    definitionProviders,
    diagnostics,
    errorMessages,
    grantTrust: () => {
      trusted = true;
      for (const listener of trustListeners) {
        listener();
      }
    },
    host,
    infoMessages,
    openedFiles,
    treeProviders,
    triggerWatchChange: (filePath: string) => {
      for (const listener of watchChangeListeners) {
        listener(uriFile(filePath));
      }
    },
    warningMessages,
  };
}

describe("Phase 12 VS Code extension", () => {
  it("enforces workspace trust and blocks CLI execution in untrusted workspaces", () => {
    const untrusted = evaluateWorkspaceTrust(false);
    expect(untrusted.allowed).toBe(false);
    expect(untrusted.reason).toBe(UNTRUSTED_WORKSPACE_MESSAGE);
    expect(() => {
      assertTrustedWorkspace(false);
    }).toThrow(UNTRUSTED_WORKSPACE_MESSAGE);

    const trusted = evaluateWorkspaceTrust(true);
    expect(trusted.allowed).toBe(true);
    expect(() => {
      assertTrustedWorkspace(true);
    }).not.toThrow();
  });

  it("diagnoses compatible and incompatible CLI protocol versions", () => {
    const ok = checkProtocolCompatibility({
      capabilities: {
        doctorJson: true,
        generateDryRun: true,
        generateJson: true,
        staticInspect: true,
        workspaceTrustSafe: true,
      },
      cliVersion: "0.0.0",
      command: "protocol",
      commands: ["generate", "doctor", "inspect", "protocol", "help", "version"],
      generators: [
        "controller",
        "route",
        "service",
        "repository",
        "middleware",
        "guard",
        "validator",
        "feature",
      ],
      protocolVersion: "1.0.0",
      styles: ["functional", "class"],
      supportedProtocolVersions: ["1.0.0"],
    });
    expect(ok.compatible).toBe(true);

    const incompatible = checkProtocolCompatibility({
      capabilities: {
        doctorJson: true,
        generateDryRun: true,
        generateJson: true,
        staticInspect: true,
        workspaceTrustSafe: true,
      },
      cliVersion: "2.0.0",
      command: "protocol",
      commands: ["generate", "doctor", "inspect", "protocol", "help", "version"],
      generators: ["service"],
      protocolVersion: "2.0.0",
      styles: ["functional", "class"],
      supportedProtocolVersions: ["2.0.0"],
    });
    expect(incompatible.compatible).toBe(false);
    expect(incompatible.message).toContain("Incompatible CLI protocol version");
    expect(incompatible.remediation).toBeDefined();

    const invalid = checkProtocolCompatibility({
      capabilities: {
        doctorJson: true,
        generateDryRun: true,
        generateJson: true,
        staticInspect: true,
        workspaceTrustSafe: true,
      },
      cliVersion: "0.0.0",
      command: "protocol",
      commands: ["protocol"],
      generators: ["service"],
      protocolVersion: "invalid",
      styles: ["functional"],
      supportedProtocolVersions: [],
    });
    expect(invalid.compatible).toBe(false);
  });

  it("handles malformed CLI output gracefully via RovixCliClient", async () => {
    const brokenRunner: CliRunnerFn = () =>
      Promise.resolve({
        exitCode: 1,
        stderr: "command not found",
        stdout: "not-json",
      });
    const client = new RovixCliClient({
      runner: brokenRunner,
      workspaceRoot: process.cwd(),
    });
    const compat = await client.checkCompatibility();
    expect(compat.compatible).toBe(false);
    expect(compat.message).toContain("command not found");
  });

  it("activates in untrusted mode without invoking CLI and refreshes when trust is granted", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "rovix-ext-trust-"));
    try {
      await writeFile(
        join(tempDir, "package.json"),
        JSON.stringify({
          dependencies: {
            "@rovixjs-internal/core": "^0.0.0",
            "@rovixjs-internal/node": "^0.0.0",
            "@rovixjs-internal/router": "^0.0.0",
          },
          name: "ext-trust-app",
          type: "module",
        }),
        "utf8",
      );
      await mkdir(join(tempDir, "src", "features", "orders"), { recursive: true });
      await writeFile(
        join(tempDir, "src", "features", "orders", "orders.feature.ts"),
        `import { createToken, defineFeature } from "@rovixjs-internal/core";
export const ORDERS_TOKEN = createToken("OrdersService");
export const ordersFeature = defineFeature({ name: "orders" });
export function registerOrdersRoutes(routes: any) {
  routes.get("/api/orders", () => ({ statusCode: 200 }));
}
`,
        "utf8",
      );

      const mock = createMockHost({
        cliPath: cliBinPath,
        isTrusted: false,
        workspaceRoot: tempDir,
      });
      const context: VsCodeExtensionContext = { subscriptions: [] };

      const state = await activate(context, mock.host);
      expect(state.lastInspectReport).toBeUndefined();
      const diagEntries = state.diagnosticsTree.getChildren();
      expect(diagEntries).toHaveLength(1);
      expect(diagEntries[0]?.source).toBe("trust");

      // Refresh command while untrusted must warn and refuse CLI execution
      await mock.host.commands.executeCommand("rovix.refreshWorkspace");
      expect(mock.warningMessages).toContain(UNTRUSTED_WORKSPACE_MESSAGE);

      // Granting trust triggers automatic refresh via CLI protocol + inspect + doctor
      mock.grantTrust();
      await waitForPendingRefresh();

      expect(state.lastCompatibility?.compatible).toBe(true);
      expect(state.lastInspectReport?.routes).toHaveLength(1);
      expect(state.routesTree.getChildren()).toHaveLength(1);
      expect(state.featuresTree.getChildren().length).toBeGreaterThanOrEqual(2);
    } finally {
      deactivate();
      await rm(tempDir, { force: true, recursive: true });
    }
  });

  it("supports end-to-end CLI generation, related-file navigation, completions, and definitions", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "rovix-ext-e2e-"));
    try {
      await writeFile(
        join(tempDir, "package.json"),
        JSON.stringify({
          dependencies: {
            "@rovixjs-internal/core": "^0.0.0",
            "@rovixjs-internal/node": "^0.0.0",
            "@rovixjs-internal/router": "^0.0.0",
          },
          name: "ext-e2e-app",
          type: "module",
        }),
        "utf8",
      );
      await mkdir(join(tempDir, "src", "features", "users"), { recursive: true });
      const featureFile = join(tempDir, "src", "features", "users", "users.feature.ts");
      const serviceFile = join(tempDir, "src", "features", "users", "users.service.ts");
      await writeFile(
        featureFile,
        `import { createToken, defineFeature } from "@rovixjs-internal/core";
export const USER_REPO_TOKEN = createToken("UserRepo");
export const usersFeature = defineFeature({ name: "users", exports: [USER_REPO_TOKEN] });
export function registerUsersRoutes(routes: any) {
  routes.get("/api/users", () => ({ statusCode: 200 }));
  routes.post("no-slash", () => ({ statusCode: 201 }));
}
`,
        "utf8",
      );
      await writeFile(
        serviceFile,
        `import { USER_REPO_TOKEN } from "./users.feature.js";
export class UsersService {
  static readonly inject = [USER_REPO_TOKEN] as const;
}
`,
        "utf8",
      );

      const mock = createMockHost({
        activeFile: featureFile,
        cliPath: cliBinPath,
        inputBoxResponse: "payments",
        isTrusted: true,
        quickPickResponses: ["service", "class", "users.service.ts"],
        workspaceRoot: tempDir,
      });
      const context: VsCodeExtensionContext = { subscriptions: [] };

      const state = await activate(context, mock.host);
      expect(state.lastInspectReport?.routes).toHaveLength(2);
      expect(mock.diagnostics.size).toBeGreaterThan(0);

      // 1. Run CLI compatibility check command
      await mock.host.commands.executeCommand("rovix.checkCliCompatibility");
      expect(mock.infoMessages.some((m) => m.includes("compatible"))).toBe(true);

      // 2. Run doctor command
      await mock.host.commands.executeCommand("rovix.doctor");
      expect(mock.infoMessages.some((m) => m.includes("Doctor scan completed"))).toBe(true);

      // 3. Generate a new service via CLI command
      await mock.host.commands.executeCommand("rovix.generate");
      expect(mock.infoMessages.some((m) => m.includes('Generated service "payments"'))).toBe(true);
      expect(
        mock.openedFiles.some((p) =>
          p.endsWith(join("src", "features", "payments", "payments.service.ts")),
        ),
      ).toBe(true);

      // 4. Related-file navigation
      expect(extractFeatureStem(featureFile)).toBe("users");
      const related = await findRelatedFiles(featureFile);
      expect(related.map((r) => r.label)).toContain("users.service.ts");
      await mock.host.commands.executeCommand("rovix.openRelatedFile");
      expect(mock.openedFiles).toContain(serviceFile);

      // 5. DI token definition navigation
      const defProvider = mock.definitionProviders[0];
      expect(defProvider).toBeDefined();
      const serviceDoc: VsCodeTextDocument = {
        getText: () => "USER_REPO_TOKEN",
        languageId: "typescript",
        lineAt: () => ({ text: "  static readonly inject = [USER_REPO_TOKEN] as const;" }),
        uri: mock.host.uriFile(serviceFile),
      };
      const location = await defProvider?.provideDefinition(serviceDoc, {
        character: 30,
        line: 0,
      });
      expect(location?.uri.fsPath).toBe(featureFile);
      expect(location?.range.start.line).toBe(1);

      // 6. Framework-aware completions
      const compProvider = mock.completionProviders[0];
      expect(compProvider).toBeDefined();
      const ctxDoc: VsCodeTextDocument = {
        getText: () => "",
        languageId: "typescript",
        lineAt: () => ({ text: "  return ctx." }),
        uri: mock.host.uriFile(featureFile),
      };
      const ctxItems = (await compProvider?.provideCompletionItems(ctxDoc, {
        character: 13,
        line: 0,
      })) as readonly VsCodeCompletionItem[];
      expect(ctxItems.some((item) => item.label === "json")).toBe(true);
      expect(ctxItems.some((item) => item.label === "readJson")).toBe(true);

      const injectDoc: VsCodeTextDocument = {
        getText: () => "",
        languageId: "typescript",
        lineAt: () => ({ text: "  static readonly inject = [" }),
        uri: mock.host.uriFile(serviceFile),
      };
      const tokenItems = (await compProvider?.provideCompletionItems(injectDoc, {
        character: 28,
        line: 0,
      })) as readonly VsCodeCompletionItem[];
      expect(tokenItems.some((item) => item.label === "USER_REPO_TOKEN")).toBe(true);
    } finally {
      deactivate();
      await rm(tempDir, { force: true, recursive: true });
    }
  });

  it("builds deterministic route tree groups and redacts secrets in diagnostics", () => {
    const groups = buildRouteTreeGroups([
      {
        column: 3,
        file: "src/b.ts",
        fullPath: "/b",
        line: 10,
        method: "GET",
        path: "/b",
        sourceKind: "router",
      },
      {
        column: 3,
        file: "src/a.ts",
        fullPath: "/a2",
        line: 20,
        method: "POST",
        path: "/a2",
        sourceKind: "router",
      },
      {
        column: 3,
        file: "src/a.ts",
        fullPath: "/a1",
        line: 5,
        method: "GET",
        path: "/a1",
        sourceKind: "router",
      },
    ]);

    expect(groups).toHaveLength(2);
    expect(groups[0]?.kind === "group" && groups[0].file).toBe("src/a.ts");
    expect(groups[0]?.kind === "group" && groups[0].routes.map((r) => r.fullPath)).toEqual([
      "/a1",
      "/a2",
    ]);

    const mock = createMockHost({ isTrusted: true, workspaceRoot: "/tmp/app" });
    const collection = mock.host.languages.createDiagnosticCollection("rovixjs");
    const count = applyWorkspaceDiagnostics(mock.host, collection, "/tmp/app", {
      inspectReport: {
        cliVersion: "0.0.0",
        command: "inspect",
        components: [],
        diagnostics: [
          {
            code: "ROVIX_TEST",
            column: 1,
            file: "src/app.ts",
            line: 2,
            message: "Leak postgresql://user:secretpass@localhost:5432/db",
            severity: "warn",
          },
        ],
        elapsedMs: 1,
        features: [],
        hasTypeScript: true,
        packageScope: "@rovixjs-internal",
        projectRoot: "/tmp/app",
        protocolVersion: "1.0.0",
        routes: [],
        rovixPackages: [],
        scannedFiles: 1,
        skippedFiles: 0,
        tokens: [],
        truncated: false,
      },
    });

    expect(count).toBe(1);
    const diags = [...mock.diagnostics.values()][0] ?? [];
    expect(diags[0]?.message).not.toContain("secretpass");
    expect(diags[0]?.message).toContain("postgresql://user:***@");

    // Ensure standalone tree/provider exports construct cleanly
    const routesTree = new RovixRoutesTreeProvider(mock.host);
    const featuresTree = new RovixFeaturesTreeProvider(mock.host);
    const diagTree = new RovixDiagnosticsTreeProvider(mock.host);
    const compProvider = new RovixCompletionProvider();
    const defProvider = new RovixTokenDefinitionProvider(mock.host);
    expect(routesTree.getChildren()).toEqual([]);
    expect(featuresTree.getChildren()).toEqual([]);
    expect(diagTree.getChildren()).toEqual([]);
    expect(compProvider).toBeDefined();
    expect(defProvider).toBeDefined();
  });
});
