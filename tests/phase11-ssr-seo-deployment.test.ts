import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join, normalize, resolve, sep } from "node:path";

import { describe, expect, it } from "vitest";

import { HttpResponse, NotFoundError, createHttpErrorHandler } from "../packages/http/src/index.js";
import { createApplication, type NodeHttpRequest } from "../packages/node/src/index.js";
import { createRouter } from "../packages/router/src/index.js";
import {
  MemoryRateLimitStore,
  rateLimit,
  securityHeaders,
} from "../packages/security/src/index.js";
import {
  assertCleanShutdown,
  assertJsonResponse,
  assertProblemDetails,
  createLeakDetector,
  withTestServer,
} from "../packages/testing/src/index.js";

const workspaceRoot = resolve(import.meta.dirname, "..");

function collectDirectoryBytes(dirPath: string): number {
  let total = 0;
  for (const entry of readdirSync(dirPath)) {
    const abs = join(dirPath, entry);
    const info = statSync(abs);
    if (info.isDirectory()) {
      total += collectDirectoryBytes(abs);
    } else if (info.isFile()) {
      total += info.size;
    }
  }
  return total;
}

describe("Phase 11 Website Compatibility, SSR, SEO, Bundle & Deployment Verification", () => {
  it("supports synchronous SSR, per-request CSP nonces, SEO/AI endpoints, traversal-safe static assets, and dual error boundaries", async () => {
    const leakDetector = createLeakDetector();
    const tempAssets = await mkdtemp(join(tmpdir(), "rovixjs-phase11-ssr-assets-"));
    const rateStore = new MemoryRateLimitStore();

    try {
      const staticRoot = join(tempAssets, "client");
      await mkdir(join(staticRoot, "assets"), { recursive: true });
      await writeFile(join(staticRoot, "assets", "app-deadbeef.js"), "console.log('hydrated');");
      await writeFile(join(tempAssets, "secret.txt"), "INTERNAL_SECRET_DO_NOT_SERVE");

      const mimeTypes: Record<string, string> = {
        ".css": "text/css; charset=utf-8",
        ".js": "application/javascript; charset=utf-8",
        ".svg": "image/svg+xml",
      };

      const docsCatalog = [
        { slug: "getting-started", title: "Getting Started", summary: "First HTTP server." },
        { slug: "testing", title: "Testing", summary: "Isolated harnesses and contract suites." },
      ] as const;

      const ssrRouter = createRouter<NodeHttpRequest>(
        (r) => {
          r.use(
            securityHeaders({
              contentSecurityPolicy: false,
              frameOptions: "DENY",
              xContentTypeOptions: "nosniff",
            }),
          );
          r.use(rateLimit({ maxRequests: 500, store: rateStore, windowMs: 60_000 }));

          r.get("/health/live", (ctx) => ctx.json({ status: "alive" }));
          r.get("/health/ready", (ctx) => ctx.json({ ready: true, status: "ok" }));

          r.get("/robots.txt", () =>
            HttpResponse.text(
              "User-agent: *\nAllow: /\nSitemap: https://rovixjs.com/sitemap.xml\n",
            ),
          );

          r.get("/sitemap.xml", (): HttpResponse => {
            const entries = docsCatalog
              .map((doc) => `  <url><loc>https://rovixjs.com/docs/${doc.slug}</loc></url>`)
              .join("\n");
            return {
              statusCode: 200,
              headers: {
                "cache-control": "public, max-age=86400",
                "content-type": "application/xml; charset=utf-8",
              },
              body: `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries}\n</urlset>\n`,
            };
          });

          r.get("/llms.txt", () =>
            HttpResponse.text(
              [
                "# RovixJS Documentation",
                ...docsCatalog.map((d) => `- [${d.title}](/docs/${d.slug}): ${d.summary}`),
              ].join("\n"),
            ),
          );

          r.get("/llms-full.txt", () =>
            HttpResponse.text(docsCatalog.map((d) => `## ${d.title}\n\n${d.summary}`).join("\n\n")),
          );

          r.get("/api/missing", () => {
            throw new NotFoundError("API resource not found.");
          });

          r.get("/api/crash", () => {
            throw new Error("DB password=supersecret leaked internally");
          });

          r.get("/assets/*path", (ctx) => {
            const reqUrl = new URL(ctx.request.url, "http://localhost");
            const safeRel = normalize(reqUrl.pathname).replace(/^[/\\]+/, "");
            const resolved = resolve(staticRoot, safeRel);
            if (!resolved.startsWith(resolve(staticRoot) + sep)) {
              return HttpResponse.text("Forbidden", 403);
            }
            if (!existsSync(resolved)) {
              return HttpResponse.text("Not Found", 404);
            }
            const ext = extname(resolved).toLowerCase();
            const bytes = readFileSync(resolved);
            return {
              statusCode: 200,
              headers: {
                "cache-control": "public, max-age=31536000, immutable",
                "content-type": mimeTypes[ext] ?? "application/octet-stream",
              },
              body: bytes,
            };
          });

          r.get("/docs/:slug", (ctx) => {
            const slug = ctx.getParam("slug");
            const page = docsCatalog.find((d) => d.slug === slug);
            if (page === undefined) {
              return HttpResponse.html(
                "<!doctype html><html><body><h1>404 Not Found</h1></body></html>",
                404,
              );
            }
            const nonce = randomBytes(16).toString("base64");
            const jsonLd = JSON.stringify({
              "@context": "https://schema.org",
              "@type": "TechArticle",
              headline: page.title,
              url: `https://rovixjs.com/docs/${page.slug}`,
            });
            const html = `<!doctype html><html lang="en"><head><title>${page.title}</title><link rel="canonical" href="https://rovixjs.com/docs/${page.slug}"><script type="application/ld+json" nonce="${nonce}">${jsonLd}</script></head><body><main><h1>${page.title}</h1><p>${page.summary}</p></main></body></html>`;
            return HttpResponse.html(html, {
              headers: {
                "content-security-policy": `default-src 'self'; script-src 'self' 'nonce-${nonce}'; object-src 'none'`,
              },
              statusCode: 200,
            });
          });
        },
        { autoHead: true },
      );

      const prodErrorHandler = createHttpErrorHandler<NodeHttpRequest>({
        environment: "production",
      });

      const app = createApplication({
        handler: async (req) => {
          try {
            return await ssrRouter.handle(req);
          } catch (error) {
            if (req.url.startsWith("/api/")) {
              return prodErrorHandler(error, req);
            }
            return HttpResponse.html(
              "<!doctype html><html><body><h1>500 Error</h1></body></html>",
              500,
            );
          }
        },
        initialize(ctx) {
          ctx.registerResource({
            dispose: () => {
              rateStore.dispose();
            },
            name: "rate-limit-store",
          });
        },
      });

      await withTestServer(app, async ({ client }) => {
        // 1. SSR HTML + unique CSP nonces + JSON-LD + canonical
        const ssr1 = await client.get("/docs/testing");
        const ssr2 = await client.get("/docs/testing");
        expect(ssr1.statusCode).toBe(200);
        expect(ssr1.header("x-frame-options")).toBe("DENY");
        expect(ssr1.header("x-content-type-options")).toBe("nosniff");
        expect(ssr1.text()).toContain(
          '<link rel="canonical" href="https://rovixjs.com/docs/testing">',
        );
        expect(ssr1.text()).toContain('"@type":"TechArticle"');
        expect(ssr1.header("content-security-policy")).not.toBe(
          ssr2.header("content-security-policy"),
        );

        // 2. HEAD auto-stripping on SSR route
        const headRes = await client.head("/docs/testing");
        expect(headRes.statusCode).toBe(200);
        expect(headRes.text()).toBe("");

        // 3. Dual error boundaries (HTML vs RFC 7807 Problem Details + production redaction)
        const html404 = await client.get("/docs/nonexistent");
        expect(html404.statusCode).toBe(404);
        expect(html404.header("content-type")).toContain("text/html");

        const api404 = await client.get("/api/missing");
        assertProblemDetails(api404, { status: 404, title: "Not Found" });

        const api500 = await client.get("/api/crash");
        assertProblemDetails(api500, { status: 500, title: "Internal Server Error" });
        expect(api500.text()).not.toContain("supersecret");

        // 4. Static assets & path traversal protection
        const assetRes = await client.get("/assets/app-deadbeef.js");
        expect(assetRes.statusCode).toBe(200);
        expect(assetRes.header("cache-control")).toContain("immutable");

        const traversalRes = await client.request("GET", "/assets/../secret.txt");
        expect([403, 404]).toContain(traversalRes.statusCode);
        expect(traversalRes.text()).not.toContain("INTERNAL_SECRET");

        // 5. SEO & AI-search endpoints
        const robots = await client.get("/robots.txt");
        expect(robots.statusCode).toBe(200);
        expect(robots.text()).toContain("Sitemap: https://rovixjs.com/sitemap.xml");

        const sitemap = await client.get("/sitemap.xml");
        expect(sitemap.statusCode).toBe(200);
        expect(sitemap.text()).toContain("https://rovixjs.com/docs/testing");

        const llms = await client.get("/llms.txt");
        expect(llms.statusCode).toBe(200);
        expect(llms.text()).toContain("[Testing](/docs/testing)");

        const llmsFull = await client.get("/llms-full.txt");
        expect(llmsFull.statusCode).toBe(200);
        expect(llmsFull.text()).toContain("## Testing");

        // 6. Health probes
        assertJsonResponse(await client.get("/health/live"), 200, { status: "alive" });
        assertJsonResponse(await client.get("/health/ready"), 200, { ready: true, status: "ok" });
      });

      assertCleanShutdown(app);
      leakDetector.assertNoLeaks();
    } finally {
      await rm(tempAssets, { force: true, recursive: true });
    }
  });

  it("verifies lightweight built dist footprints and zero-third-party-runtime-dependency core boundaries", () => {
    const packagesRoot = join(workspaceRoot, "packages");
    const zeroThirdPartyRuntimeDepsPackages = [
      "core",
      "http",
      "router",
      "node",
      "validation",
      "security",
      "websocket",
      "database",
      "observability",
      "auth",
      "auth-session",
      "auth-testing",
      "cache",
      "testing",
      "rovixjs",
      "cli",
    ] as const;

    for (const pkg of zeroThirdPartyRuntimeDepsPackages) {
      const pkgJson = JSON.parse(readFileSync(join(packagesRoot, pkg, "package.json"), "utf8")) as {
        readonly dependencies?: Record<string, string>;
      };
      const thirdPartyDeps = Object.keys(pkgJson.dependencies ?? {}).filter(
        (dep) => !dep.startsWith("@rovixjs/"),
      );
      expect(thirdPartyDeps).toEqual([]);
    }

    // Measure built dist artifact sizes across all 26 packages (including .js + .d.ts + maps)
    const distSizes: Record<string, number> = {};
    for (const pkg of readdirSync(packagesRoot).sort()) {
      const distDir = join(packagesRoot, pkg, "dist");
      expect(existsSync(distDir)).toBe(true);
      const bytes = collectDirectoryBytes(distDir);
      distSizes[pkg] = bytes;
      // Each individual package dist (with source maps & declarations) stays compact (< 750 KB)
      expect(bytes).toBeLessThan(750 * 1024);
    }

    expect(Object.keys(distSizes).length).toBe(26);
  });

  it(
    "packs all 26 packages cleanly for decoupled website consumption via scripts/pack-for-website.mjs",
    { timeout: 60_000 },
    async () => {
      const tempPackDir = await mkdtemp(join(tmpdir(), "rovixjs-website-pack-"));
      try {
        const scriptPath = join(workspaceRoot, "scripts", "pack-for-website.mjs");
        const result = spawnSync(process.execPath, [scriptPath, "--out", tempPackDir], {
          cwd: workspaceRoot,
          encoding: "utf8",
          windowsHide: true,
        });
        expect(result.status).toBe(0);
        const tarballs = readdirSync(tempPackDir).filter((f) => f.endsWith(".tgz"));
        expect(tarballs.length).toBe(26);
        expect(tarballs).toContain("rovixjs-testing-0.1.2.tgz");
        expect(tarballs).toContain("rovixjs-websocket-0.1.2.tgz");
      } finally {
        await rm(tempPackDir, { force: true, recursive: true });
      }
    },
  );
});
