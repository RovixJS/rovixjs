import {
  HttpResponse,
  HttpResponseError,
  appendSetCookie,
  parseCookies,
  parseRequestCookies,
  resolveAuthCookieOptions,
  serializeCookie,
  serializeDeletedCookie,
  withCookie,
  withoutCookie,
} from "@rovixjs/http";
import { createTestRequest } from "@rovixjs/testing";
import { describe, expect, it } from "vitest";

describe("Secure Cookie Utilities (@rovixjs/http)", () => {
  describe("serializeCookie", () => {
    it("serializes a cookie with full security attributes", () => {
      const expires = new Date("2027-01-01T00:00:00.000Z");
      const header = serializeCookie("rvx_session", "abc+123/==", {
        domain: "example.com",
        expires,
        httpOnly: true,
        maxAge: 3600,
        partitioned: true,
        path: "/",
        sameSite: "strict",
        secure: true,
      });

      expect(header).toBe(
        "rvx_session=abc%2B123%2F%3D%3D; Max-Age=3600; Domain=example.com; Path=/; Expires=Fri, 01 Jan 2027 00:00:00 GMT; HttpOnly; Secure; Partitioned; SameSite=Strict",
      );
    });

    it("enforces __Host- and __Secure- prefix invariants", () => {
      expect(() => serializeCookie("__Secure-sid", "val", { path: "/", secure: false })).toThrow(
        HttpResponseError,
      );

      expect(() => serializeCookie("__Host-sid", "val", { path: "/app", secure: true })).toThrow(
        HttpResponseError,
      );

      expect(() =>
        serializeCookie("__Host-sid", "val", { domain: "example.com", path: "/", secure: true }),
      ).toThrow(HttpResponseError);

      const validHost = serializeCookie("__Host-sid", "val", {
        httpOnly: true,
        path: "/",
        sameSite: "lax",
        secure: true,
      });
      expect(validHost).toContain("__Host-sid=val");
    });

    it("rejects cookie injection attempts and invalid names/values/options", () => {
      expect(() => serializeCookie("", "val")).toThrow(HttpResponseError);
      expect(() => serializeCookie("bad;name", "val")).toThrow(HttpResponseError);
      expect(() => serializeCookie("bad name", "val")).toThrow(HttpResponseError);
      expect(() => serializeCookie("__proto__", "val")).toThrow(HttpResponseError);
      expect(() => serializeCookie("constructor", "val")).toThrow(HttpResponseError);
      expect(() => serializeCookie("sid", "val\r\nSet-Cookie: evil=1")).toThrow(HttpResponseError);
      expect(() => serializeCookie("sid", "val\u0000")).toThrow(HttpResponseError);
      expect(() => serializeCookie("sid", "val", { domain: "a.com; Path=/" })).toThrow(
        HttpResponseError,
      );
      expect(() => serializeCookie("sid", "val", { path: "/\n" })).toThrow(HttpResponseError);
      expect(() => serializeCookie("sid", "val", { maxAge: -1 })).toThrow(HttpResponseError);
      expect(() => serializeCookie("sid", "val", { maxAge: 1.5 })).toThrow(HttpResponseError);
      expect(() => serializeCookie("sid", "val", { expires: new Date("invalid") })).toThrow(
        HttpResponseError,
      );
      expect(() => serializeCookie("sid", "val", { sameSite: "none", secure: false })).toThrow(
        HttpResponseError,
      );
      expect(() => serializeCookie("sid", "val", { partitioned: true, secure: false })).toThrow(
        HttpResponseError,
      );
    });
  });

  describe("serializeDeletedCookie", () => {
    it("sets empty value, Max-Age=0, and epoch Expires while preserving scope attributes", () => {
      const deleted = serializeDeletedCookie("rvx_session", {
        domain: "api.example.com",
        httpOnly: true,
        path: "/api",
        sameSite: "lax",
        secure: true,
      });

      expect(deleted).toBe(
        "rvx_session=; Max-Age=0; Domain=api.example.com; Path=/api; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; Secure; SameSite=Lax",
      );
    });
  });

  describe("parseCookies and parseRequestCookies", () => {
    it("parses cookies into a frozen null-prototype record and resists prototype pollution", () => {
      const parsed = parseCookies(
        'sid=abc%20123; quoted="hello"; __proto__=evil; constructor=bad; prototype=nope; bad name=x; sid=second',
      );

      expect(Object.getPrototypeOf(parsed)).toBeNull();
      expect(Object.isFrozen(parsed)).toBe(true);
      expect(parsed["sid"]).toBe("abc 123");
      expect(parsed["quoted"]).toBe("hello");
      expect(Object.hasOwn(parsed, "__proto__")).toBe(false);
      expect(Object.hasOwn(parsed, "constructor")).toBe(false);
      expect(Object.hasOwn(parsed, "prototype")).toBe(false);
    });

    it("parses cookies directly from an HttpRequest or context object", () => {
      const req = createTestRequest({
        headers: { cookie: ["a=1", "b=two%20words"] },
      });

      expect(parseRequestCookies(req)).toEqual({ a: "1", b: "two words" });
      expect(parseRequestCookies({ request: req })).toEqual({ a: "1", b: "two words" });
      expect(parseRequestCookies({})).toEqual({});
    });
  });

  describe("resolveAuthCookieOptions", () => {
    it("enforces secure defaults and blocks insecure cookies in production", () => {
      const defaults = resolveAuthCookieOptions({ environment: "production" });
      expect(defaults).toEqual({
        httpOnly: true,
        path: "/",
        sameSite: "lax",
        secure: true,
      });

      expect(() => resolveAuthCookieOptions({ environment: "production", secure: false })).toThrow(
        HttpResponseError,
      );

      const optedIn = resolveAuthCookieOptions({
        allowInsecureInProduction: true,
        environment: "production",
        secure: false,
      });
      expect(optedIn.secure).toBe(false);

      const dev = resolveAuthCookieOptions({ environment: "development", secure: false });
      expect(dev.secure).toBe(false);
    });
  });

  describe("response cookie helpers", () => {
    it("appends multiple Set-Cookie headers immutably", () => {
      const base = HttpResponse.json({ ok: true });
      const withFirst = withCookie(base, "a", "1", { httpOnly: true, path: "/", secure: true });
      const withSecond = withoutCookie(withFirst, "b", { path: "/", secure: true });
      const withThird = appendSetCookie(withSecond, "c=3; Path=/");

      const header = withThird.headers?.["set-cookie"];
      expect(Array.isArray(header)).toBe(true);
      expect(header).toHaveLength(3);
      expect(base.headers?.["set-cookie"]).toBeUndefined();
    });
  });
});
