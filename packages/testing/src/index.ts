export {
  createTestApplication,
  withTestApplication,
  withTestServer,
  type TestApplication,
  type TestApplicationInspection,
  type TestApplicationOptions,
  type WithTestApplicationContext,
  type WithTestApplicationOptions,
  type WithTestServerContext,
} from "./app.js";

export {
  assertCleanShutdown,
  assertHttpStatus,
  assertJsonResponse,
  assertProblemDetails,
  assertRouteRegistered,
  type ProblemDetailsAssertion,
} from "./assertions.js";

export {
  createTestClient,
  type CreateTestClientOptions,
  type TestClient,
  type TestClientRequestOptions,
  type TestClientTarget,
} from "./client.js";

export {
  getDatabaseAdapterContractCases,
  getHttpAdapterContractCases,
  runDatabaseAdapterContractSuite,
  runHttpAdapterContractSuite,
  type ContractCaseFailure,
  type ContractSuiteReport,
  type ContractTestCase,
  type DatabaseAdapterContractOptions,
  type HttpAdapterContractFactory,
  type HttpAdapterContractFactoryOptions,
} from "./contracts.js";

export { TestHarnessError, TestLifecycleError } from "./errors.js";

export {
  createFakeClock,
  createTestLogger,
  disableFeature,
  overrideClass,
  overrideFactory,
  overrideValue,
  replaceFeature,
  type CapturedLogEntry,
  type CreateTestLoggerOptions,
  type FakeClock,
  type TestLogger,
  type TestLogLevel,
} from "./fakes.js";

export {
  createLeakDetector,
  createResourceTracker,
  type LeakDetector,
  type LeakDetectorOptions,
  type LeakReport,
  type ResourceTracker,
  type TrackedResource,
} from "./isolation.js";

export {
  createTestRequest,
  createTestResponse,
  injectRequest,
  type InjectRequestOptions,
  type RequestInjectionTarget,
  type TestFormInput,
  type TestQueryInput,
  type TestRequestBody,
  type TestRequestOptions,
  type TestResponse,
} from "./request.js";

export {
  createMockDatabaseAdapter,
  type MockDatabaseAdapter,
  type MockDatabaseAdapterOptions,
  type MockDatabaseClient,
} from "@rovixjs-internal/database";
