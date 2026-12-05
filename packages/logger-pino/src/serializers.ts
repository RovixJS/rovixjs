import { redactSecrets, sanitizeErrorForLog, sanitizeLogValue } from "./redact.js";

import type { HttpResponseHeaderValue } from "@rovixjs/http";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function createErrorSerializer(): (err: unknown) => Record<string, unknown> {
  const serialize = (err: unknown): Record<string, unknown> => {
    if (err instanceof Error) {
      const seen = new WeakSet([err]);
      return sanitizeErrorForLog(err, undefined, seen, 0);
    }
    if (typeof err === "string") {
      return { message: redactSecrets(err), type: "Error" };
    }
    if (err !== null && typeof err === "object") {
      return {
        details: sanitizeLogValue(err),
        message: "Non-Error thrown value",
        type: "Error",
      };
    }
    return { message: redactSecrets(String(err)), type: "Error" };
  };

  return serialize;
}

export const frameworkErrorSerializer = createErrorSerializer();

export function requestSerializer(req: unknown): Record<string, unknown> {
  if (!isRecord(req)) {
    return { raw: String(req) };
  }

  const result: Record<string, unknown> = {};

  if (typeof req["method"] === "string") {
    result["method"] = req["method"];
  }

  if (typeof req["url"] === "string") {
    result["url"] = redactSecrets(req["url"]);
  }

  const id =
    req["id"] ??
    req["requestId"] ??
    req["reqId"] ??
    (isRecord(req["headers"])
      ? (req["headers"]["x-request-id"] ?? req["headers"]["x-correlation-id"])
      : undefined);

  if (typeof id === "string" && id.length > 0) {
    result["id"] = id;
  }

  const traceId = req["traceId"] ?? (isRecord(req["trace"]) ? req["trace"]["traceId"] : undefined);
  if (typeof traceId === "string" && traceId.length > 0) {
    result["traceId"] = traceId;
  }

  const spanId = req["spanId"] ?? (isRecord(req["trace"]) ? req["trace"]["spanId"] : undefined);
  if (typeof spanId === "string" && spanId.length > 0) {
    result["spanId"] = spanId;
  }

  if (isRecord(req["headers"])) {
    const sanitizedHeaders: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(req["headers"])) {
      const lowerKey = key.toLowerCase();
      if (
        lowerKey === "authorization" ||
        lowerKey === "cookie" ||
        lowerKey === "set-cookie" ||
        lowerKey === "proxy-authorization"
      ) {
        sanitizedHeaders[key] = "[REDACTED]";
      } else {
        sanitizedHeaders[key] = val;
      }
    }
    result["headers"] = Object.freeze(sanitizedHeaders);
  }

  if (isRecord(req["raw"])) {
    const raw = req["raw"] as { socket?: { remoteAddress?: string; remotePort?: number } };
    if (raw.socket !== undefined) {
      if (typeof raw.socket.remoteAddress === "string") {
        result["remoteAddress"] = raw.socket.remoteAddress;
      }
      if (typeof raw.socket.remotePort === "number") {
        result["remotePort"] = raw.socket.remotePort;
      }
    }
  }

  return result;
}

export function responseSerializer(res: unknown): Record<string, unknown> {
  if (!isRecord(res)) {
    return { raw: String(res) };
  }

  const result: Record<string, unknown> = {};

  if (typeof res["statusCode"] === "number") {
    result["statusCode"] = res["statusCode"];
  }

  if (isRecord(res["headers"])) {
    const sanitizedHeaders: Record<string, HttpResponseHeaderValue> = {};
    for (const [key, val] of Object.entries(res["headers"])) {
      const lowerKey = key.toLowerCase();
      if (lowerKey === "set-cookie") {
        sanitizedHeaders[key] = "[REDACTED]";
      } else {
        sanitizedHeaders[key] = val as HttpResponseHeaderValue;
      }
    }
    result["headers"] = Object.freeze(sanitizedHeaders);
  }

  return result;
}
