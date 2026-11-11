import type { ProviderToken } from "./tokens.js";

export interface Container {
  get<T>(token: ProviderToken<T>): T;
  has(token: ProviderToken): boolean;
}

export interface ApplicationContainer extends Container {
  createRequestScope(): RequestScopeContainer;
}

export interface RequestScopeContainer extends Container {
  dispose(signal?: AbortSignal): Promise<void>;
}
