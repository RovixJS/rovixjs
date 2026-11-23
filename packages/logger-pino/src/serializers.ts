import { redactSecrets } from "./redact.js";

import type { HttpResponseHeaderValue } from "@rovixjs-internal/http";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sanitizeDiagnostic(diagnostic: unknown): unknown {
  if (!isRecord(diagnostic)) {
    return diagnostic;
  }
  const result: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(diagnostic)) {
    if (typeof val === "string") {
      result[key] = redactSecrets(val);
    } else if (isRecord(val)) {
      result[key] = sanitizeDiagnostic(val);
    } else {
      result[key] = val;
    }
  }
  return result;
}

export function createErrorSerializer(): (err: unknown) => Record<string, unknown> {
  const serialize = (err: unknown): Record<string, unknown> => {
    if (!(err instanceof Error)) {
      if (typeof err === "string") {
        return { message: redactSecrets(err), type: "Error" };
      }
      return { message: String(err), type: "Error" };
    }

    const serialized: Record<string, unknown> = {
      message: redactSecrets(err.message),
      type: err.name || "Error",
    };

    if (err.stack !== undefined) {
      serialized["stack"] = redactSecrets(err.stack);
    }

    if ("code" in err && typeof err.code === "string") {
      serialized["code"] = err.code;
    }

    if ("statusCode" in err && typeof err.statusCode === "number") {
      serialized["statusCode"] = err.statusCode;
    }

    if ("title" in err && typeof err.title === "string") {
      serialized["title"] = err.title;
    }

    if ("category" in err && typeof err.category === "string") {
      serialized["category"] = err.category;
    }

    if ("issues" in err && Array.isArray(err.issues)) {
      serialized["issues"] = err.issues;
    }

    if ("connectionName" in err && typeof err.connectionName === "string") {
      serialized["connectionName"] = err.connectionName;
    }

    if ("toDiagnostic" in err && typeof err.toDiagnostic === "function") {
      try {
        const diag = (err.toDiagnostic as () => unknown)();
        serialized["diagnostic"] = sanitizeDiagnostic(diag);
      } catch {
        // Fallback safely if toDiagnostic fails
      }
    }

    if ("context" in err && isRecord(err.context)) {
      serialized["context"] = sanitizeDiagnostic(err.context);
    }

    if (err.cause !== undefined && err.cause !== null) {
      serialized["cause"] = serialize(err.cause);
    }

    return serialized;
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
