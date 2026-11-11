import type { HttpRequest } from "@rovixjs-internal/http";

export type ProxyTrustConfig = boolean | number | readonly string[] | ((ip: string) => boolean);

export interface ProxyTrustOptions {
  readonly trustProxy?: ProxyTrustConfig | undefined;
}

function normalizeIpAddress(ip: string): string {
  let cleaned = ip.trim();
  if (cleaned.startsWith("::ffff:")) {
    cleaned = cleaned.slice(7);
  }
  const colonIdx = cleaned.indexOf(":");
  const dotIdx = cleaned.indexOf(".");
  if (colonIdx !== -1 && dotIdx !== -1 && colonIdx > dotIdx) {
    cleaned = cleaned.slice(0, colonIdx);
  }
  return cleaned;
}

function parseIpv4(ip: string): number[] | undefined {
  const parts = normalizeIpAddress(ip).split(".");
  if (parts.length !== 4) {
    return undefined;
  }
  const nums: number[] = [];
  for (const part of parts) {
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) {
      return undefined;
    }
    nums.push(n);
  }
  return nums;
}

function isIpv4InCidr(ip: string, cidr: string): boolean {
  const [rangeIp, prefixStr] = cidr.split("/");
  if (rangeIp === undefined || prefixStr === undefined) {
    return false;
  }
  const prefix = Number(prefixStr);
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > 32) {
    return false;
  }

  const ipBytes = parseIpv4(ip);
  const rangeBytes = parseIpv4(rangeIp);
  if (ipBytes === undefined || rangeBytes === undefined) {
    return false;
  }

  const [b0, b1, b2, b3] = ipBytes;
  const [r0, r1, r2, r3] = rangeBytes;
  if (
    b0 === undefined ||
    b1 === undefined ||
    b2 === undefined ||
    b3 === undefined ||
    r0 === undefined ||
    r1 === undefined ||
    r2 === undefined ||
    r3 === undefined
  ) {
    return false;
  }

  const ipInt = (b0 << 24) | (b1 << 16) | (b2 << 8) | b3;
  const rangeInt = (r0 << 24) | (r1 << 16) | (r2 << 8) | r3;
  const mask = prefix === 0 ? 0 : ~0 << (32 - prefix);

  return (ipInt & mask) === (rangeInt & mask);
}

function compileIpMatcher(pattern: string): (ip: string) => boolean {
  if (pattern.includes("/")) {
    return (ip: string) => isIpv4InCidr(ip, pattern);
  }
  const normalizedPattern = normalizeIpAddress(pattern);
  return (ip: string) => {
    const normalizedIp = normalizeIpAddress(ip);
    return (
      normalizedIp === normalizedPattern ||
      (normalizedPattern === "127.0.0.1" && (ip === "::1" || normalizedIp === "127.0.0.1"))
    );
  };
}

export function compileProxyTrust(config: ProxyTrustConfig = false): (ip: string) => boolean {
  if (typeof config === "boolean") {
    return () => config;
  }
  if (typeof config === "function") {
    return config;
  }
  if (typeof config === "number") {
    return () => true; // Handled specially in hop counter
  }
  if (Array.isArray(config)) {
    const matchers = config.map(compileIpMatcher);
    return (ip: string) => matchers.some((m) => m(ip));
  }
  return () => false;
}

function getSocketRemoteIp(request: HttpRequest): string {
  if ("raw" in request && typeof (request as { raw: unknown }).raw === "object") {
    const raw = (request as { raw: { socket?: { remoteAddress?: string } } | null }).raw;
    if (raw !== null && raw.socket?.remoteAddress !== undefined) {
      return raw.socket.remoteAddress;
    }
  }
  return "127.0.0.1";
}

export function resolveClientIp(
  request: HttpRequest,
  trustConfig: ProxyTrustConfig = false,
): string {
  const socketIp = getSocketRemoteIp(request);

  if (trustConfig === false) {
    return socketIp;
  }

  const forwardedFor = request.headers["x-forwarded-for"];
  if (typeof forwardedFor !== "string" || forwardedFor.trim().length === 0) {
    return socketIp;
  }

  const hops = forwardedFor
    .split(",")
    .map((s) => normalizeIpAddress(s))
    .filter((s) => s.length > 0);

  if (hops.length === 0) {
    return normalizeIpAddress(socketIp);
  }

  if (trustConfig === true) {
    return hops[0] ?? normalizeIpAddress(socketIp);
  }

  if (typeof trustConfig === "number") {
    const maxHops = Math.max(1, trustConfig);
    const targetIdx = Math.max(0, hops.length - maxHops);
    return hops[targetIdx] ?? normalizeIpAddress(socketIp);
  }

  const isTrusted = compileProxyTrust(trustConfig);
  if (!isTrusted(socketIp)) {
    return normalizeIpAddress(socketIp);
  }

  for (let idx = hops.length - 1; idx >= 0; idx -= 1) {
    const currentIp = hops[idx];
    if (currentIp !== undefined && !isTrusted(currentIp)) {
      return currentIp;
    }
  }

  return hops[0] ?? normalizeIpAddress(socketIp);
}

export function resolveClientProtocol(
  request: HttpRequest,
  trustConfig: ProxyTrustConfig = false,
): "http" | "https" {
  if (trustConfig !== false) {
    const forwardedProto = request.headers["x-forwarded-proto"];
    if (typeof forwardedProto === "string") {
      const proto = forwardedProto.split(",")[0]?.trim().toLowerCase();
      if (proto === "https" || proto === "http") {
        return proto;
      }
    }
  }

  if ("raw" in request && typeof (request as { raw: unknown }).raw === "object") {
    const raw = (request as { raw: { socket?: { encrypted?: boolean } } | null }).raw;
    if (raw !== null && raw.socket?.encrypted === true) {
      return "https";
    }
  }

  return "http";
}
