export {
  createCliClientForWorkspace,
  getWorkspaceRoot,
  refreshWorkspaceView,
  runCheckCompatibilityCommand,
  runDoctorCommand,
  runGenerateCommand,
  runOpenRelatedFileCommand,
  type ExtensionState,
} from "./commands.js";
export { RovixCompletionProvider } from "./completion.js";
export {
  applyWorkspaceDiagnostics,
  RovixDiagnosticsTreeProvider,
  type DiagnosticsSnapshot,
  type DiagnosticTreeEntry,
} from "./diagnostics.js";
export {
  activate,
  deactivate,
  getActiveExtensionState,
  waitForPendingRefresh,
} from "./extension.js";
export {
  extractFeatureStem,
  findRelatedFiles,
  RovixTokenDefinitionProvider,
  type RelatedFileCandidate,
} from "./navigation.js";
export {
  checkProtocolCompatibility,
  EXPECTED_CLI_PROTOCOL_MAJOR,
  EXTENSION_SUPPORTED_PROTOCOL_RANGE,
  parseJsonOutput,
  resolveCliExecutable,
  RovixCliClient,
  type CliCommandResult,
  type CliCompatibilityResult,
  type CliRunnerFn,
  type DoctorCliJsonPayload,
  type GenerateCliInput,
  type GenerateCliJsonPayload,
} from "./protocol.js";
export {
  buildRouteTreeGroups,
  RovixFeaturesTreeProvider,
  RovixRoutesTreeProvider,
  type FeatureTreeNode,
  type RouteTreeNode,
} from "./routeTree.js";
export {
  assertTrustedWorkspace,
  detectRovixWorkspace,
  evaluateWorkspaceTrust,
  UNTRUSTED_WORKSPACE_MESSAGE,
  type RovixWorkspaceDetection,
  type WorkspaceTrustEvaluation,
} from "./trust.js";
export type {
  VsCodeCompletionItem,
  VsCodeCompletionProvider,
  VsCodeDefinitionProvider,
  VsCodeDiagnostic,
  VsCodeDiagnosticCollection,
  VsCodeDiagnosticSeverity,
  VsCodeDisposable,
  VsCodeExtensionContext,
  VsCodeFileSystemWatcher,
  VsCodeHost,
  VsCodeLocation,
  VsCodeOutputChannel,
  VsCodePosition,
  VsCodeQuickPickItem,
  VsCodeRange,
  VsCodeTextDocument,
  VsCodeTreeDataProvider,
  VsCodeTreeItem,
  VsCodeUri,
  VsCodeWorkspaceConfiguration,
  VsCodeWorkspaceFolder,
} from "./vscode-api.js";
