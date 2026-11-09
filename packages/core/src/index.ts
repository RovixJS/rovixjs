export {
  createApplication,
  type ApplicationInitializationContext,
  type ApplicationOptions,
  type CoreApplication,
} from "./application.js";
export {
  ConfigurationSnapshot,
  createConfigurationSnapshot,
  type ConfigurationDefinition,
  type ConfigurationPath,
  type ConfigurationPathSegment,
  type DeepReadonly,
} from "./configuration.js";
export {
  ApplicationInitializationError,
  ApplicationShutdownError,
  ConfigurationValidationError,
  ConfigurationValueError,
  LifecycleStateError,
  ResourceCleanupTimeoutError,
  ResourceRegistrationError,
  RovixError,
  type CleanupFailure,
  type DiagnosticContextValue,
  type RovixDiagnostic,
  type RovixErrorCategory,
} from "./errors.js";
export { isLifecycleTransitionAllowed, type ApplicationState } from "./lifecycle.js";
export type { CoreLogEvent, CoreLogger } from "./logging.js";
export type { DisposableResource } from "./resource-manager.js";
