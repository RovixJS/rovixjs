import { AsyncLocalStorage } from "node:async_hooks";

import type { Span, TraceContext } from "./contracts.js";
import type { MetricsRegistry } from "./metrics.js";
import type { Tracer } from "./tracer.js";

const traceContextStore = new WeakMap<object, TraceContext>();
const activeSpanStore = new WeakMap<object, Span>();
const metricsRegistryStore = new WeakMap<object, MetricsRegistry>();
const tracerStore = new WeakMap<object, Tracer>();

let asyncLocalStorageInstance: AsyncLocalStorage<Span> | undefined;

function isObject(val: unknown): val is object {
  return typeof val === "object" && val !== null;
}

export function setTraceContext(target: object, context: TraceContext): void {
  traceContextStore.set(target, context);
  try {
    if (Object.isExtensible(target) && !Object.hasOwn(target, "trace")) {
      Object.defineProperty(target, "trace", {
        configurable: true,
        enumerable: true,
        value: context,
        writable: true,
      });
    }
  } catch {
    // Rely on WeakMap
  }
}

export function getTraceContext(target: object): TraceContext | undefined {
  const direct = traceContextStore.get(target);
  if (direct !== undefined) {
    return direct;
  }

  if (isObject(target) && "trace" in target && target.trace !== undefined) {
    return target.trace as TraceContext;
  }

  if (isObject(target) && "request" in target && isObject(target.request)) {
    return traceContextStore.get(target.request);
  }

  if (isAsyncLocalStorageEnabled()) {
    return getCurrentSpan()?.spanContext;
  }

  return undefined;
}

export function setActiveSpan(target: object, span: Span): void {
  activeSpanStore.set(target, span);
  setTraceContext(target, span.spanContext);
  try {
    if (Object.isExtensible(target) && !Object.hasOwn(target, "span")) {
      Object.defineProperty(target, "span", {
        configurable: true,
        enumerable: true,
        value: span,
        writable: true,
      });
    }
  } catch {
    // Rely on WeakMap
  }
}

export function getActiveSpan(target: object): Span | undefined {
  const direct = activeSpanStore.get(target);
  if (direct !== undefined) {
    return direct;
  }

  if (isObject(target) && "span" in target && target.span !== undefined) {
    return target.span as Span;
  }

  if (isObject(target) && "request" in target && isObject(target.request)) {
    return activeSpanStore.get(target.request);
  }

  if (isAsyncLocalStorageEnabled()) {
    return getCurrentSpan();
  }

  return undefined;
}

export function hasActiveSpan(target: object): boolean {
  return getActiveSpan(target) !== undefined;
}

export function setMetricsRegistry(target: object, registry: MetricsRegistry): void {
  metricsRegistryStore.set(target, registry);
  try {
    if (Object.isExtensible(target) && !Object.hasOwn(target, "metrics")) {
      Object.defineProperty(target, "metrics", {
        configurable: true,
        enumerable: true,
        value: registry,
        writable: true,
      });
    }
  } catch {
    // Rely on WeakMap
  }
}

export function getMetricsRegistry(target: object): MetricsRegistry | undefined {
  const direct = metricsRegistryStore.get(target);
  if (direct !== undefined) {
    return direct;
  }

  if (isObject(target) && "metrics" in target && target.metrics !== undefined) {
    return target.metrics as MetricsRegistry;
  }

  if (isObject(target) && "request" in target && isObject(target.request)) {
    return metricsRegistryStore.get(target.request);
  }

  return undefined;
}

export function setTracer(target: object, tracer: Tracer): void {
  tracerStore.set(target, tracer);
}

export function getTracer(target: object): Tracer | undefined {
  const direct = tracerStore.get(target);
  if (direct !== undefined) {
    return direct;
  }
  if (isObject(target) && "request" in target && isObject(target.request)) {
    return tracerStore.get(target.request);
  }
  return undefined;
}

/**
 * Opt-in AsyncLocalStorage configuration.
 */
export function enableAsyncLocalStorage(): void {
  if (asyncLocalStorageInstance === undefined) {
    asyncLocalStorageInstance = new AsyncLocalStorage<Span>();
  }
}

export function disableAsyncLocalStorage(): void {
  asyncLocalStorageInstance = undefined;
}

export function isAsyncLocalStorageEnabled(): boolean {
  return asyncLocalStorageInstance !== undefined;
}

export function runWithSpan<T>(span: Span, fn: () => T | Promise<T>): T | Promise<T> {
  if (asyncLocalStorageInstance !== undefined) {
    return asyncLocalStorageInstance.run(span, fn);
  }
  return fn();
}

export function getCurrentSpan(): Span | undefined {
  return asyncLocalStorageInstance?.getStore();
}

export function getCurrentTraceContext(): TraceContext | undefined {
  return getCurrentSpan()?.spanContext;
}
