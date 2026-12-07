import { JobError } from "./errors.js";

import type { ResolvedRetryPolicy, RetryPolicyInput } from "./contracts.js";

const DEFAULT_MAX_ATTEMPTS = 3;
const DEFAULT_INITIAL_DELAY_MS = 1000;
const DEFAULT_MAX_DELAY_MS = 60_000;
const DEFAULT_FACTOR = 2;

export function resolveRetryPolicy(
  input: RetryPolicyInput = {},
  overrideMaxAttempts?: number,
): ResolvedRetryPolicy {
  const rawAttempts = overrideMaxAttempts ?? input.attempts ?? DEFAULT_MAX_ATTEMPTS;
  const attempts =
    Number.isFinite(rawAttempts) && rawAttempts >= 1
      ? Math.trunc(rawAttempts)
      : DEFAULT_MAX_ATTEMPTS;

  const rawInitial = input.initialDelayMs ?? input.initialDelay ?? DEFAULT_INITIAL_DELAY_MS;
  const initialDelayMs =
    Number.isFinite(rawInitial) && rawInitial >= 0
      ? Math.trunc(rawInitial)
      : DEFAULT_INITIAL_DELAY_MS;

  const rawMaxDelay = input.maxDelayMs ?? input.maxDelay ?? DEFAULT_MAX_DELAY_MS;
  const maxDelayMs =
    Number.isFinite(rawMaxDelay) && rawMaxDelay >= initialDelayMs
      ? Math.trunc(rawMaxDelay)
      : Math.max(initialDelayMs, DEFAULT_MAX_DELAY_MS);

  const rawFactor = input.factor ?? DEFAULT_FACTOR;
  const factor = Number.isFinite(rawFactor) && rawFactor >= 1 ? rawFactor : DEFAULT_FACTOR;

  const jitter: ResolvedRetryPolicy["jitter"] =
    input.jitter === true
      ? "full"
      : input.jitter === false || input.jitter === undefined
        ? "none"
        : input.jitter;

  return Object.freeze({
    attempts,
    backoff: input.backoff ?? "exponential",
    factor,
    initialDelayMs,
    ...(input.isRetryable !== undefined ? { isRetryable: input.isRetryable } : {}),
    jitter,
    maxDelayMs,
  });
}

export function isErrorRetryable(error: unknown, policy?: ResolvedRetryPolicy): boolean {
  if (error instanceof JobError && !error.retryable) {
    return false;
  }
  if (policy?.isRetryable !== undefined) {
    try {
      return policy.isRetryable(error);
    } catch {
      return false;
    }
  }
  if (error instanceof JobError) {
    return error.retryable;
  }
  return true;
}

export function computeRetryDelayMs(
  policy: Pick<
    ResolvedRetryPolicy,
    "backoff" | "factor" | "initialDelayMs" | "jitter" | "maxDelayMs"
  >,
  attemptNumber: number,
  randomFn: () => number = Math.random,
): number {
  const safeAttempt = Math.max(1, Math.trunc(attemptNumber));
  let baseDelay: number;

  if (policy.backoff === "fixed") {
    baseDelay = policy.initialDelayMs;
  } else if (policy.backoff === "linear") {
    baseDelay = policy.initialDelayMs * safeAttempt;
  } else {
    baseDelay = policy.initialDelayMs * Math.pow(policy.factor, safeAttempt - 1);
  }

  const capped = Math.min(policy.maxDelayMs, Math.max(0, Math.round(baseDelay)));

  if (policy.jitter === "none" || capped <= 0) {
    return capped;
  }

  const rand = Math.min(1, Math.max(0, randomFn()));
  if (policy.jitter === "equal") {
    const half = capped / 2;
    return Math.round(half + rand * half);
  }

  // "full" jitter: uniform [0, capped]
  return Math.round(rand * capped);
}
