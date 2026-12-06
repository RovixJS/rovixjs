export { SessionError } from "./errors.js";

export { createSessionAuthFeature, type SessionAuthFeatureOptions } from "./feature.js";

export {
  clearSessionContext,
  createSessionStrategy,
  getSessionContext,
  sessionMiddleware,
  setSessionContext,
  type SessionMiddlewareOptions,
  type SessionPrincipal,
  type SessionStrategyOptions,
} from "./middleware.js";

export {
  SessionService,
  createSessionManager,
  hashSessionId,
  type ActiveSession,
  type CreateSessionInput,
  type SessionServiceOptions,
  type UpdateSessionInput,
} from "./session.js";

export {
  InMemorySessionStore,
  type InMemorySessionStoreOptions,
  type SessionRecord,
  type SessionStore,
} from "./store.js";

export { SESSION_SERVICE_TOKEN, SESSION_STORE_TOKEN } from "./tokens.js";
