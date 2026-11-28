import { request as sendNodeRequest, type IncomingHttpHeaders } from "node:http";

import { afterEach, describe, expect, it } from "vitest";

import {
  createApplication,
  parseMediaType,
  sanitizeFilename,
  validateMultipartBoundary,
  type HandlerContext,
  type json,
  type NodeHttpApplication,
} from "../packages/node/src/index.js";
import { createValidationMiddleware, getValidatedData } from "../packages/validation/src/index.js";

interface HttpResponseInfo {
  readonly body: string;
  readonly headers: IncomingHttpHeaders;
  readonly statusCode: number;
}

const openApps: NodeHttpApplication[] = [];

function getPort(app: NodeHttpApplication): number {
  return app.address?.port ?? 0;
}

afterEach(async () => {
  while (openApps.length > 0) {
    const app = openApps.pop();
    if (app && app.state !== "stopped") {
      try {
        await app.close();
      } catch {
        // cleanup errors ignored
      }
    }
  }
});

async function sendRequest(
  port: number,
  path: string,
  options: {
    readonly body?: string | Buffer | Uint8Array;
    readonly chunks?: readonly (string | Buffer)[];
    readonly chunkDelayMs?: number;
    readonly headers?: Record<string, string>;
    readonly method?: string;
  } = {},
): Promise<HttpResponseInfo> {
  return new Promise<HttpResponseInfo>((resolve, reject) => {
    const req = sendNodeRequest(
      {
        agent: false,
        headers: options.headers ?? {},
        host: "127.0.0.1",
        method: options.method ?? "GET",
        path,
        port,
      },
      (res) => {
        const chunks: Uint8Array[] = [];
        res.on("data", (chunk: Uint8Array) => chunks.push(chunk));
        res.once("end", () => {
          resolve({
            body: Buffer.concat(chunks).toString("utf8"),
            headers: res.headers,
            statusCode: res.statusCode ?? 500,
          });
        });
      },
    );

    req.on("error", reject);

    if (options.chunks !== undefined) {
      (async () => {
        for (const chunk of options.chunks ?? []) {
          req.write(chunk);
          if (options.chunkDelayMs !== undefined && options.chunkDelayMs > 0) {
            await new Promise((r) => setTimeout(r, options.chunkDelayMs));
          }
        }
        req.end();
      })().catch(reject);
    } else {
      if (options.body !== undefined) {
        req.write(options.body);
      }
      req.end();
    }
  });
}

describe("Phase 07: Request Body & Data Parsing Foundation", () => {
  // ---------------------------------------------------------------------------
  // A. JSON Body Parsing Foundation
  // ---------------------------------------------------------------------------
  describe("A. JSON Body Parsing", () => {
    it("parses valid JSON objects, arrays, numbers, strings, booleans, and null", async () => {
      const app = createApplication();
      openApps.push(app);

      app.post("/test/json", async (ctx) => {
        const data = await ctx.readJson();
        return ctx.json({ received: data, type: typeof data });
      });

      await app.listen(0);
      const port = getPort(app);

      // Object
      const resObj = await sendRequest(port, "/test/json", {
        body: JSON.stringify({ age: 25, name: "Alice" }),
        headers: { "content-type": "application/json" },
        method: "POST",
      });
      expect(resObj.statusCode).toBe(200);
      expect(JSON.parse(resObj.body)).toEqual({
        received: { age: 25, name: "Alice" },
        type: "object",
      });

      // Array
      const resArr = await sendRequest(port, "/test/json", {
        body: JSON.stringify([1, 2, 3, "four"]),
        headers: { "content-type": "application/json" },
        method: "POST",
      });
      expect(resArr.statusCode).toBe(200);
      expect(JSON.parse(resArr.body)).toEqual({
        received: [1, 2, 3, "four"],
        type: "object",
      });

      // Number
      const resNum = await sendRequest(port, "/test/json", {
        body: "123.45",
        headers: { "content-type": "application/json" },
        method: "POST",
      });
      expect(resNum.statusCode).toBe(200);
      expect(JSON.parse(resNum.body)).toEqual({ received: 123.45, type: "number" });

      // Boolean
      const resBool = await sendRequest(port, "/test/json", {
        body: "true",
        headers: { "content-type": "application/json" },
        method: "POST",
      });
      expect(resBool.statusCode).toBe(200);
      expect(JSON.parse(resBool.body)).toEqual({ received: true, type: "boolean" });

      // Null
      const resNull = await sendRequest(port, "/test/json", {
        body: "null",
        headers: { "content-type": "application/json" },
        method: "POST",
      });
      expect(resNull.statusCode).toBe(200);
      expect(JSON.parse(resNull.body)).toEqual({ received: null, type: "object" });
    });

    it("supports structured JSON media types (+json) and case-insensitive headers", async () => {
      const app = createApplication();
      openApps.push(app);

      app.post("/test/structured-json", async (ctx) => {
        const data = await ctx.readJson({ strictMediaType: true });
        return ctx.json({ received: data });
      });

      await app.listen(0);
      const port = getPort(app);

      // application/problem+json
      const res1 = await sendRequest(port, "/test/structured-json", {
        body: JSON.stringify({ detail: "Resource not found", title: "Not Found" }),
        headers: { "content-type": "application/problem+json; charset=utf-8" },
        method: "POST",
      });
      expect(res1.statusCode).toBe(200);
      expect(JSON.parse(res1.body)).toEqual({
        received: { detail: "Resource not found", title: "Not Found" },
      });

      // Uppercase media type: APPLICATION/VND.API+JSON
      const res2 = await sendRequest(port, "/test/structured-json", {
        body: JSON.stringify({ data: { id: "1", type: "articles" } }),
        headers: { "content-type": "APPLICATION/VND.API+JSON" },
        method: "POST",
      });
      expect(res2.statusCode).toBe(200);
      expect(JSON.parse(res2.body)).toEqual({
        received: { data: { id: "1", type: "articles" } },
      });
    });

    it("detects malformed JSON and returns 400 Bad Request with RFC 7807 problem details", async () => {
      const app = createApplication();
      openApps.push(app);

      app.post("/test/malformed", async (ctx) => {
        await ctx.readJson();
        return ctx.json({ ok: true });
      });

      await app.listen(0);
      const port = getPort(app);

      const res = await sendRequest(port, "/test/malformed", {
        body: "{ name: 'unquoted key', invalid }",
        headers: { "content-type": "application/json" },
        method: "POST",
      });

      expect(res.statusCode).toBe(400);
      const problem = JSON.parse(res.body) as Record<string, unknown>;
      expect(problem["status"]).toBe(400);
      expect(problem["code"]).toBe("ROVIX_INVALID_JSON");
      expect(problem["title"]).toBe("Bad Request");
      expect(problem["type"]).toContain("errors/400");
    });

    it("handles empty JSON bodies predictably", async () => {
      const app = createApplication();
      openApps.push(app);

      app.post("/test/empty-strict", async (ctx) => {
        await ctx.readJson({ allowEmpty: false });
        return ctx.json({ ok: true });
      });

      app.post("/test/empty-allowed", async (ctx) => {
        const body = await ctx.readJson({ allowEmpty: true });
        return ctx.json({ body: body ?? "default-fallback" });
      });

      await app.listen(0);
      const port = getPort(app);

      // Strict empty body triggers 400 ROVIX_BODY_EMPTY
      const res1 = await sendRequest(port, "/test/empty-strict", {
        body: "   ",
        headers: { "content-type": "application/json" },
        method: "POST",
      });
      expect(res1.statusCode).toBe(400);
      const problem = JSON.parse(res1.body) as Record<string, unknown>;
      expect(problem["code"]).toBe("ROVIX_BODY_EMPTY");

      // Allowed empty body returns undefined / fallback
      const res2 = await sendRequest(port, "/test/empty-allowed", {
        body: "",
        headers: { "content-type": "application/json" },
        method: "POST",
      });
      expect(res2.statusCode).toBe(200);
      expect(JSON.parse(res2.body)).toEqual({ body: "default-fallback" });
    });

    it("defends against prototype pollution in JSON bodies", async () => {
      const app = createApplication();
      openApps.push(app);

      app.post("/test/pollution", async (ctx) => {
        const data = await ctx.readJson<Record<string, unknown>>();
        return ctx.json({
          hasOwnProto: Object.prototype.hasOwnProperty.call(data, "__proto__"),
          polluted: (Object.prototype as unknown as Record<string, unknown>)["polluted"],
          receivedKeys: Object.keys(data),
        });
      });

      await app.listen(0);
      const port = getPort(app);

      const payload = JSON.stringify({
        __proto__: { polluted: "yes" },
        constructor: { prototype: { admin: true } },
        safe: "value",
      });

      const res = await sendRequest(port, "/test/pollution", {
        body: payload,
        headers: { "content-type": "application/json" },
        method: "POST",
      });

      expect(res.statusCode).toBe(200);
      const data = JSON.parse(res.body) as Record<string, unknown>;
      expect(data["hasOwnProto"]).toBe(false);
      expect(data["polluted"]).toBeUndefined();
      expect(data["receivedKeys"]).toEqual(["safe"]);
      expect((Object.prototype as unknown as Record<string, unknown>)["polluted"]).toBeUndefined();
    });
  });

  // ---------------------------------------------------------------------------
  // B. Text Body Parsing Foundation
  // ---------------------------------------------------------------------------
  describe("B. Text Body Parsing", () => {
    it("parses text bodies with correct UTF-8 and character encodings", async () => {
      const app = createApplication();
      openApps.push(app);

      app.post("/test/text", async (ctx) => {
        const content = await ctx.readText();
        return ctx.json({ length: content.length, text: content });
      });

      await app.listen(0);
      const port = getPort(app);

      const message = "Hello from RovixJS! 🚀 Unicode: café, ñ, 東京";
      const res = await sendRequest(port, "/test/text", {
        body: message,
        headers: { "content-type": "text/plain; charset=utf-8" },
        method: "POST",
      });

      expect(res.statusCode).toBe(200);
      expect(JSON.parse(res.body)).toEqual({
        length: message.length,
        text: message,
      });
    });

    it("handles empty text bodies returning empty string", async () => {
      const app = createApplication();
      openApps.push(app);

      app.post("/test/empty-text", async (ctx) => {
        const content = await ctx.readText();
        return ctx.json({ content, isEmpty: content === "" });
      });

      await app.listen(0);
      const port = getPort(app);

      const res = await sendRequest(port, "/test/empty-text", {
        body: "",
        headers: { "content-type": "text/plain" },
        method: "POST",
      });

      expect(res.statusCode).toBe(200);
      expect(JSON.parse(res.body)).toEqual({ content: "", isEmpty: true });
    });

    it("rejects invalid or unsupported character encodings with 400 Bad Request", async () => {
      const app = createApplication();
      openApps.push(app);

      app.post("/test/encoding", async (ctx) => {
        await ctx.readText();
        return ctx.json({ ok: true });
      });

      await app.listen(0);
      const port = getPort(app);

      const res = await sendRequest(port, "/test/encoding", {
        body: "some text",
        headers: { "content-type": "text/plain; charset=unsupported-encoding-xyz" },
        method: "POST",
      });

      expect(res.statusCode).toBe(400);
      const problem = JSON.parse(res.body) as Record<string, unknown>;
      expect(problem["code"]).toBe("ROVIX_UNSUPPORTED_ENCODING");
    });
  });

  // ---------------------------------------------------------------------------
  // C. URL-Encoded Body Parsing Foundation
  // ---------------------------------------------------------------------------
  describe("C. URL-Encoded Body Parsing", () => {
    it("parses application/x-www-form-urlencoded with space, plus, and unicode decoding", async () => {
      const app = createApplication();
      openApps.push(app);

      app.post("/test/urlencoded", async (ctx) => {
        const form = await ctx.readUrlEncoded();
        return ctx.json({ form });
      });

      await app.listen(0);
      const port = getPort(app);

      const body = "greeting=Hello+World&user=Alice%20Smith&city=Z%C3%BCrich&empty=&flag";
      const res = await sendRequest(port, "/test/urlencoded", {
        body,
        headers: { "content-type": "application/x-www-form-urlencoded" },
        method: "POST",
      });

      expect(res.statusCode).toBe(200);
      expect(JSON.parse(res.body)).toEqual({
        form: {
          city: "Zürich",
          empty: "",
          flag: "",
          greeting: "Hello World",
          user: "Alice Smith",
        },
      });
    });

    it("handles repeated form keys consistently as arrays", async () => {
      const app = createApplication();
      openApps.push(app);

      app.post("/test/repeated", async (ctx) => {
        const form = await ctx.readUrlEncoded();
        return ctx.json({ form });
      });

      await app.listen(0);
      const port = getPort(app);

      const body = "tag=news&tag=sports&tag=tech&category=all";
      const res = await sendRequest(port, "/test/repeated", {
        body,
        headers: { "content-type": "application/x-www-form-urlencoded" },
        method: "POST",
      });

      expect(res.statusCode).toBe(200);
      expect(JSON.parse(res.body)).toEqual({
        form: {
          category: "all",
          tag: ["news", "sports", "tech"],
        },
      });
    });

    it("handles malformed percent-encoding safely with 400 Bad Request", async () => {
      const app = createApplication();
      openApps.push(app);

      app.post("/test/bad-percent", async (ctx) => {
        await ctx.readUrlEncoded();
        return ctx.json({ ok: true });
      });

      await app.listen(0);
      const port = getPort(app);

      const res = await sendRequest(port, "/test/bad-percent", {
        body: "badKey=%ZZ&valid=true",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        method: "POST",
      });

      expect(res.statusCode).toBe(400);
      const problem = JSON.parse(res.body) as Record<string, unknown>;
      expect(problem["code"]).toBe("ROVIX_MALFORMED_URLENCODED");
    });

    it("defends against prototype pollution in URL-encoded bodies", async () => {
      const app = createApplication();
      openApps.push(app);

      app.post("/test/url-pollution", async (ctx) => {
        const form = await ctx.readUrlEncoded();
        return ctx.json({
          constructorKey: (form as Record<string, unknown>)["constructor"],
          hasProto: Object.prototype.hasOwnProperty.call(form, "__proto__"),
          keys: Object.keys(form),
        });
      });

      await app.listen(0);
      const port = getPort(app);

      const body = "__proto__=polluted&constructor=evil&prototype=bad&legit=ok";
      const res = await sendRequest(port, "/test/url-pollution", {
        body,
        headers: { "content-type": "application/x-www-form-urlencoded" },
        method: "POST",
      });

      expect(res.statusCode).toBe(200);
      const data = JSON.parse(res.body) as Record<string, unknown>;
      expect(data["hasProto"]).toBe(false);
      expect(data["constructorKey"]).toBeUndefined();
      expect(data["keys"]).toEqual(["legit"]);
    });
  });

  // ---------------------------------------------------------------------------
  // D. Multipart/Form-Data Foundation
  // ---------------------------------------------------------------------------
  describe("D. Multipart/Form-Data Foundation", () => {
    const boundary = "----RovixBoundaryXYZ789";

    it("validates boundary presence and RFC 2046 boundary format", () => {
      expect(validateMultipartBoundary(boundary)).toBe(boundary);
      expect(validateMultipartBoundary("1234567890-+=()")).toBe("1234567890-+=()");

      // Missing boundary
      expect(() => validateMultipartBoundary(undefined)).toThrow();
      expect(() => validateMultipartBoundary("")).toThrow();

      // Invalid characters or exceeding 70 chars
      expect(() => validateMultipartBoundary("boundary_with_invalid_\x00_null")).toThrow();
      expect(() => validateMultipartBoundary("a".repeat(71))).toThrow();
    });

    it("sanitizes filenames against directory traversal and Windows device attacks", () => {
      expect(sanitizeFilename("../../etc/passwd")).toBe("passwd");
      expect(sanitizeFilename("..\\..\\Windows\\System32\\calc.exe")).toBe("calc.exe");
      expect(sanitizeFilename("safe-file.png")).toBe("safe-file.png");
      expect(sanitizeFilename("   ")).toBe("file");
      expect(sanitizeFilename("...hidden.txt")).toBe("hidden.txt");
    });

    it("extracts text fields, repeated fields, and uploaded files with metadata", async () => {
      const app = createApplication();
      openApps.push(app);

      app.post("/test/multipart", async (ctx) => {
        const data = await ctx.readMultipart();
        return ctx.json({
          fields: data.fields,
          files: data.files.map((f) => ({
            contentType: f.contentType,
            contentUtf8: f.data.toString("utf8"),
            filename: f.filename,
            name: f.name,
            size: f.size,
          })),
        });
      });

      await app.listen(0);
      const port = getPort(app);

      const payload = Buffer.concat([
        Buffer.from(`--${boundary}\r\n`),
        Buffer.from('Content-Disposition: form-data; name="username"\r\n\r\n'),
        Buffer.from("alice_dev\r\n"),
        Buffer.from(`--${boundary}\r\n`),
        Buffer.from('Content-Disposition: form-data; name="tags"\r\n\r\n'),
        Buffer.from("alpha\r\n"),
        Buffer.from(`--${boundary}\r\n`),
        Buffer.from('Content-Disposition: form-data; name="tags"\r\n\r\n'),
        Buffer.from("beta\r\n"),
        Buffer.from(`--${boundary}\r\n`),
        Buffer.from(
          'Content-Disposition: form-data; name="document"; filename="../../docs/readme.txt"\r\n',
        ),
        Buffer.from("Content-Type: text/plain\r\n\r\n"),
        Buffer.from("Hello from uploaded document!\r\n"),
        Buffer.from(`--${boundary}--\r\n`),
      ]);

      const res = await sendRequest(port, "/test/multipart", {
        body: payload,
        headers: { "content-type": `multipart/form-data; boundary=${boundary}` },
        method: "POST",
      });

      expect(res.statusCode).toBe(200);
      const data = JSON.parse(res.body) as Record<string, unknown>;
      expect(data["fields"]).toEqual({
        tags: ["alpha", "beta"],
        username: "alice_dev",
      });

      const files = data["files"] as Array<Record<string, unknown>>;
      expect(files.length).toBe(1);
      const file = files[0];
      expect(file).toBeDefined();
      if (file !== undefined) {
        expect(file["name"]).toBe("document");
        expect(file["filename"]).toBe("readme.txt"); // sanitized directory traversal
        expect(file["contentType"]).toBe("text/plain");
        expect(file["contentUtf8"]).toBe("Hello from uploaded document!");
        expect(file["size"]).toBe(Buffer.from("Hello from uploaded document!").byteLength);
      }
    });

    it("rejects malformed multipart boundaries and truncated payloads with 400 Bad Request", async () => {
      const app = createApplication();
      openApps.push(app);

      app.post("/test/malformed-multipart", async (ctx) => {
        await ctx.readMultipart();
        return ctx.json({ ok: true });
      });

      await app.listen(0);
      const port = getPort(app);

      // Truncated body missing final boundary
      const brokenPayload = Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="field"\r\n\r\nsome content`,
      );

      const res = await sendRequest(port, "/test/malformed-multipart", {
        body: brokenPayload,
        headers: { "content-type": `multipart/form-data; boundary=${boundary}` },
        method: "POST",
      });

      expect(res.statusCode).toBe(400);
      const problem = JSON.parse(res.body) as Record<string, unknown>;
      expect(problem["code"]).toBe("ROVIX_MALFORMED_MULTIPART");
    });

    it("enforces multipart file size limits with 413 Payload Too Large", async () => {
      const app = createApplication();
      openApps.push(app);

      app.post("/test/multipart-limits", async (ctx) => {
        await ctx.readMultipart({ maxFileSize: 50 }); // small 50 bytes limit
        return ctx.json({ ok: true });
      });

      await app.listen(0);
      const port = getPort(app);

      const oversizedFile = "A".repeat(100);
      const payload = Buffer.concat([
        Buffer.from(`--${boundary}\r\n`),
        Buffer.from('Content-Disposition: form-data; name="file"; filename="large.bin"\r\n'),
        Buffer.from("Content-Type: application/octet-stream\r\n\r\n"),
        Buffer.from(`${oversizedFile}\r\n`),
        Buffer.from(`--${boundary}--\r\n`),
      ]);

      const res = await sendRequest(port, "/test/multipart-limits", {
        body: payload,
        headers: { "content-type": `multipart/form-data; boundary=${boundary}` },
        method: "POST",
      });

      expect(res.statusCode).toBe(413);
      const problem = JSON.parse(res.body) as Record<string, unknown>;
      expect(problem["code"]).toBe("ROVIX_BODY_TOO_LARGE");
    });
  });

  // ---------------------------------------------------------------------------
  // E. Request Body Size Limits & Streaming Enforcement
  // ---------------------------------------------------------------------------
  describe("E. Request Body Size Limits", () => {
    it("fails fast with 413 when Content-Length header exceeds configured limit", async () => {
      const app = createApplication();
      openApps.push(app);

      app.post("/test/limit", async (ctx) => {
        await ctx.readJson({ maxBytes: 100 });
        return ctx.json({ ok: true });
      });

      await app.listen(0);
      const port = getPort(app);

      const res = await sendRequest(port, "/test/limit", {
        body: JSON.stringify({ data: "x".repeat(200) }),
        headers: {
          "content-length": "250",
          "content-type": "application/json",
        },
        method: "POST",
      });

      expect(res.statusCode).toBe(413);
      const problem = JSON.parse(res.body) as Record<string, unknown>;
      expect(problem["code"]).toBe("ROVIX_BODY_TOO_LARGE");
    });

    it("enforces limits during stream reading for chunked requests without Content-Length", async () => {
      const app = createApplication();
      openApps.push(app);

      app.post("/test/chunked-limit", async (ctx) => {
        await ctx.readJson({ maxBytes: 80 });
        return ctx.json({ ok: true });
      });

      await app.listen(0);
      const port = getPort(app);

      // Stream chunks that together exceed 80 bytes, without Content-Length
      const chunks = [
        Buffer.from('{"data": "chunk-1", '),
        Buffer.from('"extra": "'),
        Buffer.from("x".repeat(100)),
        Buffer.from('"}'),
      ];

      const res = await sendRequest(port, "/test/chunked-limit", {
        chunks,
        headers: {
          "content-type": "application/json",
          "transfer-encoding": "chunked",
        },
        method: "POST",
      });

      expect(res.statusCode).toBe(413);
      const problem = JSON.parse(res.body) as Record<string, unknown>;
      expect(problem["code"]).toBe("ROVIX_BODY_TOO_LARGE");
    });

    it("protects against deceitful Content-Length (header claims small, body is large)", async () => {
      const app = createApplication();
      openApps.push(app);

      app.post("/test/deceitful-cl", async (ctx) => {
        await ctx.readText({ maxBytes: 100 });
        return ctx.json({ ok: true });
      });

      await app.listen(0);
      const port = getPort(app);

      // Content-Length says 50, but we send 200 bytes chunked
      const chunks = [Buffer.from("hello world ".repeat(20))];

      const res = await sendRequest(port, "/test/deceitful-cl", {
        chunks,
        headers: {
          "content-type": "text/plain",
          "transfer-encoding": "chunked",
        },
        method: "POST",
      });

      expect(res.statusCode).toBe(413);
      const problem = JSON.parse(res.body) as Record<string, unknown>;
      expect(problem["code"]).toBe("ROVIX_BODY_TOO_LARGE");
    });
  });

  // ---------------------------------------------------------------------------
  // F. Content-Type Handling & Media Negotiation
  // ---------------------------------------------------------------------------
  describe("F. Content-Type Handling", () => {
    it("parses media types safely with parameters and whitespace", () => {
      const parsed1 = parseMediaType("application/json; charset=utf-8; boundary=123");
      expect(parsed1?.essence).toBe("application/json");
      expect(parsed1?.parameters["charset"]).toBe("utf-8");
      expect(parsed1?.parameters["boundary"]).toBe("123");

      const parsed2 = parseMediaType('multipart/form-data; boundary="quoted boundary; with semi"');
      expect(parsed2?.essence).toBe("multipart/form-data");
      expect(parsed2?.parameters["boundary"]).toBe("quoted boundary; with semi");

      expect(parseMediaType(undefined)).toBeUndefined();
      expect(parseMediaType("")).toBeUndefined();
      expect(parseMediaType("not-a-media-type")).toBeUndefined();
    });

    it("rejects unsupported media types with 415 Unsupported Media Type", async () => {
      const app = createApplication();
      openApps.push(app);

      app.post("/test/media-type", async (ctx) => {
        await ctx.parseBody();
        return ctx.json({ ok: true });
      });

      await app.listen(0);
      const port = getPort(app);

      const res = await sendRequest(port, "/test/media-type", {
        body: "<xml>test</xml>",
        headers: { "content-type": "application/xml" },
        method: "POST",
      });

      expect(res.statusCode).toBe(415);
      const problem = JSON.parse(res.body) as Record<string, unknown>;
      expect(problem["code"]).toBe("ROVIX_UNSUPPORTED_MEDIA_TYPE");
    });

    it("handles missing Content-Type predictably (415 when body present, undefined when empty)", async () => {
      const app = createApplication();
      openApps.push(app);

      app.post("/test/missing-content-type", async (ctx) => {
        const body = await ctx.parseBody();
        return ctx.json({ received: body ?? null });
      });

      await app.listen(0);
      const port = getPort(app);

      // Body present without Content-Type -> 415
      const resWithBody = await sendRequest(port, "/test/missing-content-type", {
        body: "some raw bytes",
        headers: {},
        method: "POST",
      });
      expect(resWithBody.statusCode).toBe(415);

      // Zero-length request without Content-Type -> 200 with null/undefined
      const resEmpty = await sendRequest(port, "/test/missing-content-type", {
        headers: { "content-length": "0" },
        method: "POST",
      });
      expect(resEmpty.statusCode).toBe(200);
      expect(JSON.parse(resEmpty.body)).toEqual({ received: null });
    });
  });

  // ---------------------------------------------------------------------------
  // G. Streaming, Single-Consumption & Resource Management
  // ---------------------------------------------------------------------------
  describe("G. Streaming, Single-Consumption & Resource Management", () => {
    it("guarantees single consumption and caching across repeated calls to ctx.readJson()", async () => {
      const app = createApplication();
      openApps.push(app);

      app.post("/test/caching", async (ctx) => {
        const first = await ctx.readJson<{ item: string }>();
        const second = await ctx.readJson<{ item: string }>();
        const prop = ctx.body as { item: string };

        return ctx.json({
          areEqual: first === second,
          item: first.item,
          propMatch: prop.item === first.item,
        });
      });

      await app.listen(0);
      const port = getPort(app);

      const res = await sendRequest(port, "/test/caching", {
        body: JSON.stringify({ item: "gadget" }),
        headers: { "content-type": "application/json" },
        method: "POST",
      });

      expect(res.statusCode).toBe(200);
      expect(JSON.parse(res.body)).toEqual({
        areEqual: true,
        item: "gadget",
        propMatch: true,
      });
    });

    it("safely handles concurrent reads on the same context without competing stream readers", async () => {
      const app = createApplication();
      openApps.push(app);

      app.post("/test/concurrent", async (ctx) => {
        // Fire two async reads concurrently
        const [read1, read2] = await Promise.all([
          ctx.readJson<{ count: number }>(),
          ctx.readJson<{ count: number }>(),
        ]);

        return ctx.json({
          count1: read1.count,
          count2: read2.count,
          sameRef: read1 === read2,
        });
      });

      await app.listen(0);
      const port = getPort(app);

      const res = await sendRequest(port, "/test/concurrent", {
        body: JSON.stringify({ count: 99 }),
        headers: { "content-type": "application/json" },
        method: "POST",
      });

      expect(res.statusCode).toBe(200);
      expect(JSON.parse(res.body)).toEqual({
        count1: 99,
        count2: 99,
        sameRef: true,
      });
    });

    it("handles multiple concurrent distinct client requests in complete isolation", async () => {
      const app = createApplication();
      openApps.push(app);

      app.post("/test/isolation", async (ctx) => {
        const data = await ctx.readJson<{ id: number }>();
        return ctx.json({ id: data.id });
      });

      await app.listen(0);
      const port = getPort(app);

      const promises = Array.from({ length: 20 }, async (_, index) => {
        const res = await sendRequest(port, "/test/isolation", {
          body: JSON.stringify({ id: index }),
          headers: { "content-type": "application/json" },
          method: "POST",
        });
        expect(res.statusCode).toBe(200);
        expect(JSON.parse(res.body)).toEqual({ id: index });
      });

      await Promise.all(promises);
    });
  });

  // ---------------------------------------------------------------------------
  // H. Middleware & Application API Integration
  // ---------------------------------------------------------------------------
  describe("H. Application & Controller Integration", () => {
    it("automatically parses bodies when createApplication({ bodyParser: true }) is configured", async () => {
      const app = createApplication({
        bodyParser: true,
      });
      openApps.push(app);

      app.post("/test/auto-body", (ctx) => {
        // Pre-parsed synchronously available on ctx.body
        const body = ctx.body as { message: string };
        return ctx.json({ received: body.message });
      });

      await app.listen(0);
      const port = getPort(app);

      const res = await sendRequest(port, "/test/auto-body", {
        body: JSON.stringify({ message: "Auto parsed!" }),
        headers: { "content-type": "application/json" },
        method: "POST",
      });

      expect(res.statusCode).toBe(200);
      expect(JSON.parse(res.body)).toEqual({ received: "Auto parsed!" });
    });

    it("integrates seamlessly with class controllers and action methods", async () => {
      class ArticleController {
        static readonly prefix = "/articles";
        static readonly routes = {
          "POST /": "create",
          "POST /upload": "upload",
        } as const;

        async create(ctx: HandlerContext): Promise<ReturnType<typeof json>> {
          const body = await ctx.readJson<{ title: string }>();
          return ctx.json({ created: true, title: body.title });
        }

        async upload(ctx: HandlerContext): Promise<ReturnType<typeof json>> {
          const form = await ctx.readUrlEncoded();
          return ctx.json({ status: "received", title: form["title"] });
        }
      }

      const app = createApplication();
      openApps.push(app);
      app.registerController(ArticleController);

      await app.listen(0);
      const port = getPort(app);

      const resJson = await sendRequest(port, "/articles", {
        body: JSON.stringify({ title: "Mastering RovixJS" }),
        headers: { "content-type": "application/json" },
        method: "POST",
      });
      expect(resJson.statusCode).toBe(200);
      expect(JSON.parse(resJson.body)).toEqual({ created: true, title: "Mastering RovixJS" });

      const resForm = await sendRequest(port, "/articles/upload", {
        body: "title=Form+Article&tag=tech",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        method: "POST",
      });
      expect(resForm.statusCode).toBe(200);
      expect(JSON.parse(resForm.body)).toEqual({ status: "received", title: "Form Article" });
    });

    it("integrates seamlessly with createValidationMiddleware without manual getBody callback", async () => {
      const app = createApplication();
      openApps.push(app);

      app.post(
        "/api/validated-user",
        {
          middleware: [
            createValidationMiddleware({
              body: (data) => {
                const rec = data as { email?: unknown; username?: unknown };
                if (typeof rec.username !== "string" || rec.username.length < 3) {
                  throw new Error("Username must be at least 3 characters.");
                }
                if (typeof rec.email !== "string" || !rec.email.includes("@")) {
                  throw new Error("Valid email is required.");
                }
                return { email: rec.email, username: rec.username };
              },
            }),
          ],
        },
        (ctx) => {
          const validated = getValidatedData<{ body: { email: string; username: string } }>(ctx);
          return ctx.json({ user: validated.body });
        },
      );

      await app.listen(0);
      const port = getPort(app);

      // Valid payload
      const okRes = await sendRequest(port, "/api/validated-user", {
        body: JSON.stringify({ email: "bob@rovixjs.dev", username: "bob_ross" }),
        headers: { "content-type": "application/json" },
        method: "POST",
      });
      expect(okRes.statusCode).toBe(200);
      expect(JSON.parse(okRes.body)).toEqual({
        user: { email: "bob@rovixjs.dev", username: "bob_ross" },
      });

      // Invalid payload -> 400 with RFC 7807 issues
      const failRes = await sendRequest(port, "/api/validated-user", {
        body: JSON.stringify({ email: "invalid-email", username: "bo" }),
        headers: { "content-type": "application/json" },
        method: "POST",
      });
      expect(failRes.statusCode).toBe(400);
      const problem = JSON.parse(failRes.body) as Record<string, unknown>;
      expect(problem["code"]).toBe("ROVIX_VALIDATION_ERROR");
      expect(problem["invalidParams"]).toBeDefined();
    });
  });
});
