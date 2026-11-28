import { randomBytes } from "node:crypto";

import { TRACE_FLAGS_NONE, type TraceContext } from "./contracts.js";

const TRACE_PARENT_REGEX = /^([0-9a-f]{2})-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})(?:-.*)?$/i;
const ALL_ZEROS_TRACE_ID = "00000000000000000000000000000000";
const ALL_ZEROS_SPAN_ID = "0000000000000000";

/**
 * Generates a valid 16-byte (32 hex characters) trace ID.
 */
export function generateTraceId(): string {
  let id: string;
  do {
    id = randomBytes(16).toString("hex");
  } while (id === ALL_ZEROS_TRACE_ID);
  return id;
}

/**
 * Generates a valid 8-byte (16 hex characters) span ID.
 */
export function generateSpanId(): string {
  let id: string;
  do {
    id = randomBytes(8).toString("hex");
  } while (id === ALL_ZEROS_SPAN_ID);
  return id;
}

/**
 * Validates a trace ID.
 */
export function isValidTraceId(traceId: string): boolean {
  return /^[0-9a-f]{32}$/i.test(traceId) && traceId !== ALL_ZEROS_TRACE_ID;
}

/**
 * Validates a span ID.
 */
export function isValidSpanId(spanId: string): boolean {
  return /^[0-9a-f]{16}$/i.test(spanId) && spanId !== ALL_ZEROS_SPAN_ID;
}

/**
 * Parses a W3C traceparent header value.
 * Format: {version}-{traceId}-{parentSpanId}-{traceFlags}
 * Returns undefined if invalid.
 */
export function parseTraceParent(
  headerValue?: string | readonly string[],
): TraceContext | undefined {
  if (headerValue === undefined) {
    return undefined;
  }

  const raw: unknown = Array.isArray(headerValue) ? headerValue[0] : headerValue;
  if (typeof raw !== "string") {
    return undefined;
  }

  const trimmed = raw.trim();
  if (trimmed.length < 55) {
    return undefined;
  }

  const match = TRACE_PARENT_REGEX.exec(trimmed);
  if (
    match === null ||
    match[1] === undefined ||
    match[2] === undefined ||
    match[3] === undefined ||
    match[4] === undefined
  ) {
    return undefined;
  }

  const version = match[1].toLowerCase();
  const traceId = match[2].toLowerCase();
  const parentSpanId = match[3].toLowerCase();
  const flagsHex = match[4].toLowerCase();

  // Version ff is invalid in W3C specification
  if (version === "ff") {
    return undefined;
  }

  // Version 00 must be exactly 55 characters
  if (version === "00" && trimmed.length !== 55) {
    return undefined;
  }

  // traceId and spanId cannot be all zeros
  if (traceId === ALL_ZEROS_TRACE_ID || parentSpanId === ALL_ZEROS_SPAN_ID) {
    return undefined;
  }

  const traceFlags = parseInt(flagsHex, 16);
  if (Number.isNaN(traceFlags)) {
    return undefined;
  }

  return Object.freeze({
    isRemote: true,
    spanId: parentSpanId,
    traceFlags,
    traceId,
  });
}

/**
 * Parses and sanitizes a W3C tracestate header value.
 */
export function parseTraceState(headerValue?: string | readonly string[]): string | undefined {
  if (headerValue === undefined) {
    return undefined;
  }

  const raw = Array.isArray(headerValue) ? headerValue.join(",") : headerValue;
  if (typeof raw !== "string") {
    return undefined;
  }

  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > 512) {
    return undefined;
  }

  // Sanitize members (max 32 members, comma-separated key=value)
  const members = trimmed
    .split(",")
    .map((m) => m.trim())
    .filter((m) => m.length > 0 && m.includes("="));

  if (members.length === 0) {
    return undefined;
  }

  return members.slice(0, 32).join(",");
}

/**
 * Serializes a TraceContext to a W3C traceparent header string.
 */
export function serializeTraceParent(context: TraceContext): string {
  const flagsHex = (context.traceFlags & 0xff).toString(16).padStart(2, "0");
  return `00-${context.traceId}-${context.spanId}-${flagsHex}`;
}

/**
 * Creates a fresh root TraceContext.
 */
export function createRootTraceContext(sampled = true): TraceContext {
  return Object.freeze({
    isRemote: false,
    spanId: generateSpanId(),
    traceFlags: sampled ? 0x01 : TRACE_FLAGS_NONE,
    traceId: generateTraceId(),
  });
}
