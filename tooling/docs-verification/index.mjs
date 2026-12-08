import { execFile, spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { promisify } from "node:util";

import ts from "typescript";

const execFileAsync = promisify(execFile);

/**
 * Active documentation files governed by the Phase 11 documentation standard.
 * @param {string} workspaceRoot
 * @returns {string[]}
 */
export function getActiveDocumentationFiles(workspaceRoot) {
  const files = ["README.md", "docs/README.md"];

  if (existsSync(join(workspaceRoot, "docs/VERSIONING.md"))) {
    files.push("docs/VERSIONING.md");
  }

  const guidesDir = join(workspaceRoot, "docs/guides");
  if (existsSync(guidesDir)) {
    for (const entry of readdirSync(guidesDir).sort()) {
      if (entry.endsWith(".md")) {
        files.push(`docs/guides/${entry}`);
      }
    }
  }

  for (const archDoc of [
    "docs/architecture/cli.md",
    "docs/architecture/body-parsing.md",
    "docs/architecture/observability.md",
  ]) {
    if (existsSync(join(workspaceRoot, archDoc))) {
      files.push(archDoc);
    }
  }

  for (const websiteDoc of [
    "docs/website/WEBSITE_API_CONTRACT.md",
    "docs/website/WEBSITE_INTEGRATION_GUIDE.md",
  ]) {
    if (existsSync(join(workspaceRoot, websiteDoc))) {
      files.push(websiteDoc);
    }
  }

  const packagesDir = join(workspaceRoot, "packages");
  if (existsSync(packagesDir)) {
    for (const pkg of readdirSync(packagesDir).sort()) {
      const readmeRel = `packages/${pkg}/README.md`;
      if (existsSync(join(workspaceRoot, readmeRel))) {
        files.push(readmeRel);
      }
    }
  }

  return files;
}

/**
 * Extract all fenced code blocks from active documentation files with line mapping.
 * @param {string} workspaceRoot
 */
export function discoverDocumentationCodeBlocks(workspaceRoot) {
  const docFiles = getActiveDocumentationFiles(workspaceRoot);
  const blocks = [];

  for (const file of docFiles) {
    const absPath = join(workspaceRoot, file);
    const lines = readFileSync(absPath, "utf8").split(/\r?\n/);
    let inFence = false;
    let fenceChar = "";
    let fenceLen = 0;
    let lang = "";
    let startLine = 0;
    let buffer = [];
    let heading = "";
    let fileHint = "";
    let indexInFile = 0;

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i] ?? "";
      if (!inFence) {
        const headingMatch = line.match(/^(#{1,6})\s+(.+)$/);
        if (headingMatch?.[2] !== undefined) {
          heading = headingMatch[2].trim();
        }
        const fileMatch = line.match(/\*\*File:\*\*\s*`([^`]+)`/);
        if (fileMatch?.[1] !== undefined) {
          fileHint = fileMatch[1].trim();
        }
        const openMatch = line.match(/^(\s*)(`{3,}|~{3,})(.*)$/);
        if (openMatch?.[2] !== undefined) {
          inFence = true;
          fenceChar = openMatch[2][0] ?? "`";
          fenceLen = openMatch[2].length;
          lang = (openMatch[3] ?? "").trim().split(/\s+/)[0] ?? "";
          startLine = i + 1;
          buffer = [];
        }
      } else {
        const closeMatch = line.match(/^(\s*)(`{3,}|~{3,})(.*)$/);
        if (
          closeMatch?.[2] !== undefined &&
          closeMatch[2][0] === fenceChar &&
          closeMatch[2].length >= fenceLen &&
          (closeMatch[3] ?? "").trim() === ""
        ) {
          inFence = false;
          indexInFile += 1;
          blocks.push({
            id: `${file}#${String(indexInFile)}`,
            file,
            indexInFile,
            startLine,
            endLine: i + 1,
            lang,
            heading,
            fileHint,
            code: buffer.join("\n"),
          });
          fileHint = "";
        } else {
          buffer.push(line);
        }
      }
    }
  }

  return { docFiles, blocks };
}

/**
 * GitHub-style heading slug generator matching Markdown TOC anchor rules.
 * @param {string} rawHeading
 * @returns {string}
 */
function slugifyHeading(rawHeading) {
  return rawHeading
    .trim()
    .toLowerCase()
    .replace(/[`*_~]/g, "")
    .replace(/[^\w\s-]/g, "")
    .replace(/\s/g, "-");
}

/**
 * Validate relative Markdown links, heading anchors, and code fence accessibility tags.
 * @param {string} workspaceRoot
 * @param {string[]} docFiles
 * @param {Array<{id: string, file: string, startLine: number, lang: string}>} blocks
 */
export function validateDocumentationLinksAndAccessibility(workspaceRoot, docFiles, blocks) {
  const errors = [];
  const headingCache = new Map();

  const getHeadings = (absPath) => {
    const cached = headingCache.get(absPath);
    if (cached !== undefined) {
      return cached;
    }
    const text = readFileSync(absPath, "utf8").replace(/```[\s\S]*?```/g, "");
    const set = new Set();
    const counts = new Map();
    for (const line of text.split(/\r?\n/)) {
      const m = line.match(/^#{1,6}\s+(.+)$/);
      if (m?.[1] !== undefined) {
        const base = slugifyHeading(m[1]);
        const count = counts.get(base) ?? 0;
        counts.set(base, count + 1);
        set.add(count === 0 ? base : `${base}-${String(count)}`);
      }
    }
    headingCache.set(absPath, set);
    return set;
  };

  for (const block of blocks) {
    if (block.lang.trim().length === 0) {
      errors.push({
        type: "accessibility-untagged-fence",
        location: `${block.file}:${String(block.startLine)}`,
        message: `Fenced code block ${block.id} is missing a language identifier.`,
      });
    }
  }

  const linkRegex = /\[([^\]]*)\]\(([^)]+)\)/g;
  const genericLinkLabels = new Set(["here", "click here", "link", "this"]);

  let linksChecked = 0;
  for (const file of docFiles) {
    const absFile = join(workspaceRoot, file);
    const stripped = readFileSync(absFile, "utf8").replace(/```[\s\S]*?```/g, "");
    let match;
    while ((match = linkRegex.exec(stripped)) !== null) {
      const label = (match[1] ?? "").trim().toLowerCase();
      const rawTarget = (match[2] ?? "").trim().split(/\s+/)[0] ?? "";
      if (genericLinkLabels.has(label)) {
        errors.push({
          type: "accessibility-non-descriptive-link",
          location: file,
          message: `Non-descriptive link label "${match[1]}" targeting "${rawTarget}".`,
        });
      }
      if (
        rawTarget.length === 0 ||
        rawTarget.startsWith("http://") ||
        rawTarget.startsWith("https://") ||
        rawTarget.startsWith("mailto:")
      ) {
        continue;
      }
      linksChecked += 1;
      if (rawTarget.startsWith("#")) {
        const anchor = rawTarget.slice(1);
        if (!getHeadings(absFile).has(anchor)) {
          errors.push({
            type: "broken-anchor",
            location: file,
            message: `Broken local anchor "${rawTarget}" in ${file}.`,
          });
        }
        continue;
      }
      const [relPath, anchor] = rawTarget.split("#");
      const targetAbs = resolve(dirname(absFile), relPath ?? "");
      if (!existsSync(targetAbs)) {
        errors.push({
          type: "broken-link",
          location: file,
          message: `Broken relative link "${rawTarget}" in ${file}.`,
        });
        continue;
      }
      if (anchor !== undefined && anchor.length > 0 && targetAbs.endsWith(".md")) {
        if (!getHeadings(targetAbs).has(anchor)) {
          errors.push({
            type: "broken-anchor",
            location: file,
            message: `Broken anchor "#${anchor}" in target "${relPath}" referenced from ${file}.`,
          });
        }
      }
    }
  }

  return { linksChecked, errors };
}

/**
 * Resolve a documentation block by stable rule: `{ file, fileHint?, heading?, contains?, lang? }`.
 * @param {Array<any>} blocks
 * @param {{ file: string, fileHint?: string, heading?: string, contains?: string, lang?: string }} matcher
 */
function matchesRule(block, matcher) {
  if (block.file !== matcher.file) {
    return false;
  }
  if (matcher.lang !== undefined && block.lang !== matcher.lang) {
    return false;
  }
  if (matcher.fileHint !== undefined && block.fileHint !== matcher.fileHint) {
    return false;
  }
  if (matcher.heading !== undefined && block.heading !== matcher.heading) {
    return false;
  }
  if (matcher.contains !== undefined && !block.code.includes(matcher.contains)) {
    return false;
  }
  return true;
}

/**
 * Multi-file tutorial projects extracted directly from documentation blocks.
 * Each unit maps stable block matchers -> virtual file paths inside an isolated temp project.
 */
const MULTI_FILE_PROJECTS = [
  {
    id: "guide:getting-started-mini",
    mode: "compile-only",
    reason: "Long-running server entrypoint listening on port 3000 (starts app.listen(3000))",
    files: [
      {
        match: { file: "docs/guides/getting-started.md", fileHint: "src/greeting.routes.ts" },
        path: "src/greeting.routes.ts",
      },
      {
        match: { file: "docs/guides/getting-started.md", fileHint: "src/main.ts" },
        path: "src/main.ts",
      },
    ],
  },
  {
    id: "guide:lifecycle-mini",
    mode: "execute",
    entry: "src/server.ts",
    files: [
      {
        match: {
          file: "docs/guides/application-and-lifecycle.md",
          fileHint: "src/telemetry-worker.ts",
        },
        path: "src/telemetry-worker.ts",
      },
      {
        match: { file: "docs/guides/application-and-lifecycle.md", fileHint: "src/server.ts" },
        path: "src/server.ts",
      },
    ],
  },
  {
    id: "guide:configuration-mini",
    mode: "execute",
    entry: "src/server.ts",
    files: [
      {
        match: { file: "docs/guides/configuration.md", fileHint: "src/server.ts" },
        path: "src/server.ts",
      },
    ],
  },
  {
    id: "guide:di-features-mini",
    mode: "execute",
    entry: "src/main.ts",
    files: [
      {
        match: {
          file: "docs/guides/dependency-injection-and-features.md",
          fileHint: "src/notifications.feature.ts",
        },
        path: "src/notifications.feature.ts",
      },
      {
        match: {
          file: "docs/guides/dependency-injection-and-features.md",
          fileHint: "src/billing.feature.ts",
        },
        path: "src/billing.feature.ts",
      },
      {
        match: {
          file: "docs/guides/dependency-injection-and-features.md",
          fileHint: "src/main.ts",
        },
        path: "src/main.ts",
      },
    ],
  },
  {
    id: "guide:http-errors-mini",
    mode: "execute",
    entry: "src/server.ts",
    files: [
      {
        match: {
          file: "docs/guides/http-and-error-handling.md",
          fileHint: "src/account.errors.ts",
        },
        path: "src/account.errors.ts",
      },
      {
        match: { file: "docs/guides/http-and-error-handling.md", fileHint: "src/server.ts" },
        path: "src/server.ts",
      },
    ],
  },
  {
    id: "guide:routing-middleware-mini",
    mode: "execute",
    entry: "src/server.ts",
    files: [
      {
        match: {
          file: "docs/guides/routing-and-middleware.md",
          fileHint: "src/products.controller.ts",
        },
        path: "src/products.controller.ts",
      },
      {
        match: { file: "docs/guides/routing-and-middleware.md", fileHint: "src/server.ts" },
        path: "src/server.ts",
      },
    ],
  },
  {
    id: "guide:validation-mini",
    mode: "execute",
    entry: "src/server.ts",
    files: [
      {
        match: { file: "docs/guides/validation.md", fileHint: "src/user.schemas.ts" },
        path: "src/user.schemas.ts",
      },
      {
        match: { file: "docs/guides/validation.md", fileHint: "src/server.ts" },
        path: "src/server.ts",
      },
    ],
  },
  {
    id: "guide:database-mini",
    mode: "execute",
    entry: "src/server.ts",
    files: [
      {
        match: { file: "docs/guides/database.md", fileHint: "src/notes.feature.ts" },
        path: "src/notes.feature.ts",
      },
      {
        match: { file: "docs/guides/database.md", fileHint: "src/server.ts" },
        path: "src/server.ts",
      },
    ],
  },
  {
    id: "guide:testing-orders",
    mode: "execute",
    entry: "src/orders.overrides.test.ts",
    files: [
      {
        match: { file: "docs/guides/testing.md", fileHint: "src/orders.service.ts" },
        path: "src/orders.service.ts",
      },
      {
        match: { file: "docs/guides/testing.md", fileHint: "src/orders.unit.test.ts" },
        path: "src/orders.unit.test.ts",
      },
      {
        match: { file: "docs/guides/testing.md", fileHint: "src/orders.overrides.test.ts" },
        path: "src/orders.overrides.test.ts",
      },
    ],
  },
  {
    id: "guide:testing-orders-unit",
    mode: "execute",
    entry: "src/orders.unit.test.ts",
    files: [
      {
        match: { file: "docs/guides/testing.md", fileHint: "src/orders.service.ts" },
        path: "src/orders.service.ts",
      },
      {
        match: { file: "docs/guides/testing.md", fileHint: "src/orders.unit.test.ts" },
        path: "src/orders.unit.test.ts",
      },
    ],
  },
  {
    id: "guide:testing-tasks-mini",
    mode: "execute",
    entry: "tests/tasks.test.ts",
    files: [
      {
        match: { file: "docs/guides/testing.md", fileHint: "src/app.ts" },
        path: "src/app.ts",
      },
      {
        match: { file: "docs/guides/testing.md", fileHint: "tests/tasks.test.ts" },
        path: "tests/tasks.test.ts",
      },
    ],
  },
  {
    id: "guide:deployment-mini",
    mode: "execute",
    entry: "src/verify.ts",
    files: [
      {
        match: { file: "docs/guides/deployment.md", fileHint: "src/main.ts" },
        path: "src/main.ts",
      },
      {
        match: { file: "docs/guides/deployment.md", fileHint: "src/entrypoint.ts" },
        path: "src/entrypoint.ts",
      },
      {
        match: {
          file: "docs/guides/deployment.md",
          heading: "5. Hands-on Practice and Mini Project Verification",
          lang: "ts",
        },
        path: "src/verify.ts",
      },
    ],
  },
  {
    id: "cli:tutorial-1-minimal",
    mode: "compile-only",
    reason: "CLI Tutorial 1 starter files (src/server.ts binds configured PORT until signal)",
    files: [
      {
        match: { file: "docs/architecture/cli.md", heading: "`src/config.ts`", lang: "ts" },
        path: "src/config.ts",
      },
      {
        match: {
          file: "docs/architecture/cli.md",
          heading: "`src/app.ts`",
          contains: "greetingFeature",
        },
        path: "src/app.ts",
      },
      {
        match: { file: "docs/architecture/cli.md", heading: "`src/server.ts`", lang: "ts" },
        path: "src/server.ts",
      },
      {
        match: {
          file: "docs/architecture/cli.md",
          contains: "registerHealthRoutes",
          heading:
            "`src/features/health/health.feature.ts` and `src/features/greeting/greeting.feature.ts`",
        },
        path: "src/features/health/health.feature.ts",
      },
      {
        match: {
          file: "docs/architecture/cli.md",
          contains: "registerGreetingRoutes",
          heading:
            "`src/features/health/health.feature.ts` and `src/features/greeting/greeting.feature.ts`",
        },
        path: "src/features/greeting/greeting.feature.ts",
      },
    ],
  },
  {
    id: "cli:tutorial-2-drizzle",
    mode: "compile-only",
    usesPeerStubs: true,
    reason: "CLI Tutorial 2 Drizzle starter requires optional drizzle-orm and pg peers",
    files: [
      {
        match: { file: "docs/architecture/cli.md", heading: "`src/config.ts`", lang: "ts" },
        path: "src/config.ts",
      },
      {
        match: { file: "docs/architecture/cli.md", heading: "`drizzle.config.ts`", lang: "ts" },
        path: "drizzle.config.ts",
      },
      {
        match: {
          file: "docs/architecture/cli.md",
          heading: "`src/database/schema.ts`",
          lang: "ts",
        },
        path: "src/database/schema.ts",
      },
      {
        match: {
          file: "docs/architecture/cli.md",
          heading: "`src/database/connection.ts`",
          lang: "ts",
        },
        path: "src/database/connection.ts",
      },
      {
        match: {
          file: "docs/architecture/cli.md",
          heading: "`src/features/users/users.service.ts`",
          lang: "ts",
        },
        path: "src/features/users/users.service.ts",
      },
      {
        match: {
          file: "docs/architecture/cli.md",
          heading: "`src/features/users/users.feature.ts`",
          lang: "ts",
        },
        path: "src/features/users/users.feature.ts",
      },
      {
        match: {
          file: "docs/architecture/cli.md",
          heading: "`src/features/health/health.feature.ts`",
          lang: "ts",
        },
        path: "src/features/health/health.feature.ts",
      },
      {
        match: {
          file: "docs/architecture/cli.md",
          heading: "`src/app.ts`",
          contains: "databaseFeature",
        },
        path: "src/app.ts",
      },
    ],
  },
  {
    id: "cli:tutorial-4-users-feature",
    mode: "compile-only",
    reason: "CLI Tutorial 4 full multi-file users feature (compiled against workspace packages)",
    files: [
      {
        match: { file: "docs/architecture/cli.md", heading: "`src/config.ts`", lang: "ts" },
        path: "src/config.ts",
      },
      {
        match: {
          file: "docs/architecture/cli.md",
          contains: "registerHealthRoutes",
          heading:
            "`src/features/health/health.feature.ts` and `src/features/greeting/greeting.feature.ts`",
        },
        path: "src/features/health/health.feature.ts",
      },
      {
        match: {
          file: "docs/architecture/cli.md",
          contains: "registerGreetingRoutes",
          heading:
            "`src/features/health/health.feature.ts` and `src/features/greeting/greeting.feature.ts`",
        },
        path: "src/features/greeting/greeting.feature.ts",
      },
      {
        match: {
          file: "docs/architecture/cli.md",
          heading: "6. `middleware` (Alias: `m`)",
          lang: "ts",
        },
        path: "src/middleware/request-logger.middleware.ts",
      },
      {
        match: { file: "docs/architecture/cli.md", heading: "7. `guard`", lang: "ts" },
        path: "src/guards/auth.guard.ts",
      },
      {
        match: {
          file: "docs/architecture/cli.md",
          heading: "Step 2: Implement Validation (`src/validators/create-user.validator.ts`)",
          lang: "ts",
        },
        path: "src/validators/create-user.validator.ts",
      },
      {
        match: {
          file: "docs/architecture/cli.md",
          heading: "Step 3: Implement the Repository (`src/features/users/users.repository.ts`)",
          lang: "ts",
        },
        path: "src/features/users/users.repository.ts",
      },
      {
        match: {
          file: "docs/architecture/cli.md",
          heading:
            "Step 4: Wire Constructor DI in the Service (`src/features/users/users.service.ts`)",
          lang: "ts",
        },
        path: "src/features/users/users.service.ts",
      },
      {
        match: {
          file: "docs/architecture/cli.md",
          heading: "Step 5: Implement the Controller (`src/features/users/users.controller.ts`)",
          lang: "ts",
        },
        path: "src/features/users/users.controller.ts",
      },
      {
        match: {
          file: "docs/architecture/cli.md",
          heading: "Step 6: Compose the Feature (`src/features/users/users.feature.ts`)",
          lang: "ts",
        },
        path: "src/features/users/users.feature.ts",
      },
      {
        match: {
          file: "docs/architecture/cli.md",
          heading: "Step 7: Mount the Feature and Middleware in `src/app.ts`",
          lang: "ts",
        },
        path: "src/app.ts",
      },
    ],
  },
  {
    id: "website:integration-server",
    mode: "compile-only",
    usesWebsiteModulesStub: true,
    reason:
      "Website integration server and static asset handler verified against real framework APIs",
    files: [
      {
        match: {
          file: "docs/website/WEBSITE_INTEGRATION_GUIDE.md",
          heading: "Complete Server Bootstrap Example (`src/server/main.ts`)",
          lang: "ts",
        },
        path: "src/server/main.ts",
      },
      {
        match: {
          file: "docs/website/WEBSITE_INTEGRATION_GUIDE.md",
          heading: "Static File Handler (`src/server/static.ts`)",
          lang: "ts",
        },
        path: "src/server/static.ts",
      },
    ],
  },
];

/**
 * Long-running or peer-dependent standalone TS/JS blocks verified without spawning indefinite servers.
 */
const COMPILE_ONLY_RULES = [
  {
    match: { file: "README.md", fileHint: "src/server.ts" },
    meta: { reason: "Long-running Quick Start server on port 3000" },
  },
  {
    match: { file: "docs/guides/getting-started.md", fileHint: "src/quick-start.ts" },
    meta: { reason: "Long-running Quick Start server on port 3000" },
  },
  {
    match: { file: "docs/guides/getting-started.md", fileHint: "src/echo-app.ts" },
    meta: { reason: "Long-running echo-app Quick Start server on port 3000" },
  },
  {
    match: { file: "docs/guides/application-and-lifecycle.md", fileHint: "src/signal-shutdown.ts" },
    meta: { reason: "Long-running OS signal shutdown demo waiting on SIGINT/SIGTERM" },
  },
  {
    match: {
      file: "docs/guides/database.md",
      heading: "5.1 Drizzle (`@rovixjs/db-drizzle`)",
    },
    meta: { reason: "External peer example (drizzle-orm + pg)", usesPeerStubs: true },
  },
  {
    match: {
      file: "docs/guides/database.md",
      heading: "5.2 Prisma (`@rovixjs/db-prisma`)",
    },
    meta: { reason: "External peer example (@prisma/client)", usesPeerStubs: true },
  },
  {
    match: {
      file: "docs/guides/database.md",
      heading: "5.3 Mongoose (`@rovixjs/db-mongoose`)",
    },
    meta: { reason: "External peer example (mongoose)", usesPeerStubs: true },
  },
  {
    match: { file: "docs/guides/validation.md", fileHint: "src/schemas/register-zod.example.ts" },
    meta: { reason: "External peer example (zod)", usesPeerStubs: true },
  },
  {
    match: { file: "packages/db-drizzle/README.md", fileHint: "src/drizzle-quickstart.example.ts" },
    meta: { reason: "External peer example (drizzle-orm + pg)", usesPeerStubs: true },
  },
  {
    match: {
      file: "packages/db-mongoose/README.md",
      fileHint: "src/mongoose-quickstart.example.ts",
    },
    meta: { reason: "External peer example (mongoose)", usesPeerStubs: true },
  },
  {
    match: { file: "packages/db-prisma/README.md", fileHint: "src/prisma-quickstart.example.ts" },
    meta: { reason: "External peer example (@prisma/client)", usesPeerStubs: true },
  },
  {
    match: {
      file: "packages/cli/README.md",
      heading: "4.1 Controllers (`controller`, `c`)",
      lang: "ts",
    },
    meta: { reason: "Generated controller using public @rovixjs/* scope", scope: "public" },
  },
  {
    match: { file: "packages/cli/README.md", heading: "4.2 Routes (`route`, `rt`)", lang: "ts" },
    meta: { reason: "Generated route using public @rovixjs/* scope", scope: "public" },
  },
  {
    match: { file: "packages/cli/README.md", heading: "4.8 Features (`feature`, `f`)", lang: "ts" },
    meta: { reason: "Generated feature using public @rovixjs/* scope", scope: "public" },
  },
  {
    match: { file: "packages/rovixjs/README.md", heading: "Programmatic API", lang: "ts" },
    meta: { reason: "Scaffolds ./my-api in cwd; compiled strictly and verified via CLI matrix" },
  },
];

/**
 * Blocks explicitly identified as illustrative fragments (partial snippets or incomplete references).
 */
const EXPLICIT_FRAGMENT_RULES = [
  {
    file: "docs/guides/dependency-injection-and-features.md",
    heading: "Example 2: Replacing Providers with `overrides` in Tests",
    lang: "ts",
  },
  {
    file: "docs/website/WEBSITE_INTEGRATION_GUIDE.md",
    heading: "Framework Packaging Script (`scripts/pack-for-website.mjs`)",
    lang: "js",
  },
];

/**
 * Structural ambient declarations for optional third-party peers (never weakening TS strictness
 * or faking any RovixJS API).
 */
const PEER_AMBIENT_DTS = `
declare module "zod" {
  export interface StandardSchemaResult<T> {
    readonly "~standard": {
      readonly version: 1;
      readonly vendor: string;
      readonly validate: (value: unknown) => { readonly value: T } | { readonly issues: ReadonlyArray<{ readonly message: string; readonly path?: ReadonlyArray<PropertyKey> }> };
    };
  }
  export interface ZodString {
    email(): ZodString;
    min(n: number): ZodString;
  }
  export interface ZodObject<T> extends StandardSchemaResult<T> {
    readonly shape: T;
  }
  export const z: {
    string(): ZodString;
    object<T extends Record<string, unknown>>(shape: T): ZodObject<{ [K in keyof T]: string }>;
  };
  export namespace z {
    export type infer<T extends StandardSchemaResult<unknown>> =
      T extends StandardSchemaResult<infer U> ? U : never;
  }
}

declare module "pg" {
  export class Pool {
    constructor(options: { connectionString?: string | undefined });
    query(sql: string): Promise<{ rows: unknown[]; rowCount: number }>;
    end(): Promise<void>;
  }
}

declare module "drizzle-kit" {
  export function defineConfig(config: Record<string, unknown>): Record<string, unknown>;
}

declare module "drizzle-orm" {
  export function eq(a: unknown, b: unknown): unknown;
  export function sql(strings: TemplateStringsArray, ...values: unknown[]): unknown;
}

declare module "drizzle-orm/pg-core" {
  export function pgTable(name: string, columns: Record<string, unknown>): Record<string, unknown>;
  export function uuid(name: string): { defaultRandom(): { primaryKey(): unknown } };
  export function text(name: string): { notNull(): { unique(): unknown } & Record<string, unknown> };
  export function timestamp(name: string): { defaultNow(): { notNull(): unknown } };
}

declare module "drizzle-orm/node-postgres" {
  export interface NodePgSelectBuilder extends Promise<unknown[]> {
    where(condition: unknown): Promise<unknown[]>;
  }
  export interface NodePgDatabase<TSchema = Record<string, unknown>> {
    readonly _: { readonly schema: TSchema };
    execute(query: unknown): Promise<unknown>;
    select(): { from(table: unknown): NodePgSelectBuilder };
    insert(table: unknown): { values(v: unknown): { returning(): Promise<unknown[]> } };
  }
  export function drizzle<TSchema = Record<string, unknown>>(
    pool: unknown,
    config?: { readonly schema?: TSchema },
  ): NodePgDatabase<TSchema>;
}

declare module "@prisma/client" {
  export class PrismaClient {
    $connect(): Promise<void>;
    $disconnect(): Promise<void>;
    $queryRawUnsafe(query: string): Promise<unknown>;
  }
}

declare module "mongoose" {
  export interface HydratedDocument<T> {
    readonly _id: string;
    readonly doc?: T;
  }
  export interface Model<T> {
    readonly modelName: string;
    readonly [key: string]: unknown;
    find(): { lean(): Promise<T[]> };
  }
  export class Schema<T = unknown> {
    constructor(definition: Record<string, unknown>);
  }
  export interface Connection {
    readonly models: Record<string, Model<unknown>>;
    readonly readyState: number;
    readonly [key: string]: unknown;
    close(): Promise<void>;
    model<T>(name: string, schema?: Schema<T>): Model<T>;
  }
  const mongoose: {
    createConnection(uri: string): Connection;
  };
  export default mongoose;
}
`;

const WEBSITE_STUB_FILES = {
  "src/server/ssr.ts": `import type { HttpResponse } from "@rovixjs/http";
export async function renderPage(url: string): Promise<{ html: string; statusCode: number; response?: HttpResponse }> {
  return { html: \`<!doctype html><html><body>\${url}</body></html>\`, statusCode: 200 };
}
`,
  "src/server/search.ts": `export function handleSearchQuery(q: string): readonly string[] {
  return q ? [q] : [];
}
`,
  "src/server/seo.ts": `export function generateSitemapXml(): string { return "<urlset></urlset>"; }
export function generateRobotsTxt(): string { return "User-agent: *\\nAllow: /\\n"; }
export function generateLlmsTxt(): string { return "# RovixJS\\n"; }
`,
};

/**
 * Determine whether a TS block is an API declaration / type signature reference.
 * @param {{heading: string, fileHint: string, code: string}} block
 * @returns {boolean}
 */
function isApiSignatureBlock(block) {
  if (block.fileHint.length > 0) {
    return false;
  }
  const trimmed = block.code.trim();
  if (/^\s*import\s/m.test(trimmed)) {
    return false;
  }
  return /^(export\s+(async\s+)?(declare\s+)?(function|class|interface|type|const)|initialize\(|shutdown\()/m.test(
    trimmed,
  );
}

/**
 * Classify every discovered block with zero silent skips.
 * @param {Array<any>} blocks
 */
export function classifyAllBlocks(blocks) {
  const projectBlockIds = new Set();
  for (const project of MULTI_FILE_PROJECTS) {
    for (const fileSpec of project.files) {
      const matched = blocks.find((b) => matchesRule(b, fileSpec.match));
      if (matched !== undefined) {
        projectBlockIds.add(matched.id);
      }
    }
  }

  const classified = [];
  for (const block of blocks) {
    const compileOnlyRule = COMPILE_ONLY_RULES.find((r) => matchesRule(block, r.match));
    const fragmentRule = EXPLICIT_FRAGMENT_RULES.find((r) => matchesRule(block, r));

    if (["ts", "typescript"].includes(block.lang)) {
      if (projectBlockIds.has(block.id)) {
        classified.push({
          ...block,
          category: "project-member",
        });
      } else if (compileOnlyRule !== undefined) {
        classified.push({
          ...block,
          category: "compile-only-ts",
          meta: compileOnlyRule.meta,
        });
      } else if (fragmentRule !== undefined) {
        classified.push({ ...block, category: "fragment" });
      } else if (isApiSignatureBlock(block)) {
        classified.push({ ...block, category: "api-signature" });
      } else if (/^\s*import\s/m.test(block.code) || /^\s*export\s/m.test(block.code)) {
        classified.push({ ...block, category: "executable-ts" });
      } else {
        classified.push({ ...block, category: "unclassified" });
      }
    } else if (["js", "javascript"].includes(block.lang)) {
      if (fragmentRule !== undefined) {
        classified.push({ ...block, category: "fragment" });
      } else {
        classified.push({ ...block, category: "executable-js" });
      }
    } else if (["bash", "sh"].includes(block.lang)) {
      classified.push({ ...block, category: "cli-command" });
    } else if (block.lang === "json") {
      classified.push({ ...block, category: "json-config" });
    } else if (["text", "plain", "dotenv", "http", "dockerfile", "tsx"].includes(block.lang)) {
      classified.push({ ...block, category: "non-executable" });
    } else {
      classified.push({ ...block, category: "unclassified" });
    }
  }

  return classified;
}

/**
 * Link workspace packages into an isolated sandbox node_modules directory.
 * Enforces package.json "exports" resolution under NodeNext without copying node_modules.
 * @param {string} workspaceRoot
 * @param {string} sandboxRoot
 * @param {"internal" | "public"} scope
 */
async function setupSandboxNodeModules(workspaceRoot, sandboxRoot, scope) {
  const nmDir = join(sandboxRoot, "node_modules");
  const scopeDir = join(nmDir, scope === "public" ? "@rovixjs" : "@rovixjs-internal");
  await mkdir(scopeDir, { recursive: true });

  const packagesRoot = join(workspaceRoot, "packages");
  for (const pkg of readdirSync(packagesRoot).sort()) {
    const pkgDir = join(packagesRoot, pkg);
    if (pkg === "rovixjs") {
      await symlink(pkgDir, join(nmDir, "rovixjs"), "junction");
    } else {
      await symlink(pkgDir, join(scopeDir, pkg), "junction");
    }
  }

  // Link @types/node and pino from workspace node_modules
  const typesDir = join(nmDir, "@types");
  await mkdir(typesDir, { recursive: true });
  const typesNodeSrc = join(workspaceRoot, "node_modules", "@types", "node");
  if (existsSync(typesNodeSrc)) {
    await symlink(typesNodeSrc, join(typesDir, "node"), "junction");
  }
  const pinoSrc = join(workspaceRoot, "node_modules", "pino");
  if (existsSync(pinoSrc)) {
    await symlink(pinoSrc, join(nmDir, "pino"), "junction");
  }
  const vitestSrc = join(workspaceRoot, "node_modules", "vitest");
  if (existsSync(vitestSrc)) {
    await symlink(vitestSrc, join(nmDir, "vitest"), "junction");
  }
  const joseSrc = join(workspaceRoot, "node_modules", "jose");
  if (existsSync(joseSrc)) {
    await symlink(joseSrc, join(nmDir, "jose"), "junction");
  }
}

/**
 * Cache immutable declaration SourceFiles (lib.*.d.ts, @types/node, built package .d.ts)
 * across compilation units so strict TypeScript verification runs in seconds.
 */
const sharedDtsSourceFileCache = new Map();

/**
 * Compile a TypeScript project in-process using the TypeScript Compiler API with strict
 * tsconfig.base.json settings + NodeNext module resolution.
 * @param {string} projectDir
 * @param {string[]} rootFiles
 * @param {string} outDir
 */
function compileStrictTypeScriptProject(projectDir, rootFiles, outDir) {
  /** @type {ts.CompilerOptions} */
  const options = {
    allowUnreachableCode: false,
    allowUnusedLabels: false,
    erasableSyntaxOnly: true,
    exactOptionalPropertyTypes: true,
    forceConsistentCasingInFileNames: true,
    lib: ["lib.es2022.d.ts"],
    module: ts.ModuleKind.NodeNext,
    moduleDetection: ts.ModuleDetectionKind.Force,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    noEmit: false,
    noFallthroughCasesInSwitch: true,
    noImplicitOverride: true,
    noImplicitReturns: true,
    noPropertyAccessFromIndexSignature: true,
    noUncheckedIndexedAccess: true,
    noUnusedLocals: true,
    noUnusedParameters: true,
    outDir,
    rootDir: projectDir,
    skipLibCheck: true,
    strict: true,
    target: ts.ScriptTarget.ES2022,
    types: ["node"],
    useDefineForClassFields: true,
    useUnknownInCatchVariables: true,
    verbatimModuleSyntax: true,
  };

  const host = ts.createCompilerHost(options);
  const originalGetSourceFile = host.getSourceFile.bind(host);
  host.getSourceFile = (fileName, languageVersionOrOptions, onError, shouldCreateNewSourceFile) => {
    const normalized = fileName.replaceAll("\\", "/");
    const isImmutableDts =
      normalized.endsWith(".d.ts") &&
      (normalized.includes("/typescript/lib/") ||
        normalized.includes("/node_modules/") ||
        normalized.includes("/packages/"));
    if (isImmutableDts && !shouldCreateNewSourceFile) {
      const cached = sharedDtsSourceFileCache.get(normalized);
      if (cached !== undefined) {
        return cached;
      }
      const parsed = originalGetSourceFile(
        fileName,
        languageVersionOrOptions,
        onError,
        shouldCreateNewSourceFile,
      );
      if (parsed !== undefined) {
        sharedDtsSourceFileCache.set(normalized, parsed);
      }
      return parsed;
    }
    return originalGetSourceFile(
      fileName,
      languageVersionOrOptions,
      onError,
      shouldCreateNewSourceFile,
    );
  };
  const program = ts.createProgram(rootFiles, options, host);
  const emitResult = program.emit();
  const diagnostics = ts.getPreEmitDiagnostics(program).concat(emitResult.diagnostics);

  const formatted = diagnostics.map((d) => {
    const msg = ts.flattenDiagnosticMessageText(d.messageText, "\n");
    if (d.file !== undefined && d.start !== undefined) {
      const { line, character } = d.file.getLineAndCharacterOfPosition(d.start);
      return `${d.file.fileName}:${String(line + 1)}:${String(character + 1)} TS${String(d.code)}: ${msg}`;
    }
    return `TS${String(d.code)}: ${msg}`;
  });

  return { ok: diagnostics.length === 0, diagnostics: formatted };
}

/**
 * Run a compiled JS module inside an isolated child process with bounded timeout.
 * @param {string} entryFile
 * @param {string} cwd
 * @param {Record<string, string>} extraEnv
 */
async function executeNodeScript(entryFile, cwd, extraEnv = {}) {
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [entryFile], {
      cwd,
      encoding: "utf8",
      env: {
        ...process.env,
        NODE_ENV: "test",
        ...extraEnv,
      },
      timeout: 15_000,
      windowsHide: true,
    });
    return {
      ok: true,
      exitCode: 0,
      stdout: stdout ?? "",
      stderr: stderr ?? "",
      error: undefined,
    };
  } catch (err) {
    const execErr = /** @type {any} */ (err);
    return {
      ok: false,
      exitCode: typeof execErr.code === "number" ? execErr.code : null,
      stdout: execErr.stdout ?? "",
      stderr: execErr.stderr ?? "",
      error: execErr.message,
    };
  }
}

/**
 * Execute queued script tasks in bounded concurrent batches.
 * @param {Array<{ id: string, entryFile: string, cwd: string }>} tasks
 * @param {number} concurrency
 */
async function runExecutionBatches(tasks, concurrency = 6) {
  const results = [];
  for (let i = 0; i < tasks.length; i += concurrency) {
    const chunk = tasks.slice(i, i + concurrency);
    const settled = await Promise.all(
      chunk.map(async (task) => ({
        id: task.id,
        ...(await executeNodeScript(task.entryFile, task.cwd)),
      })),
    );
    results.push(...settled);
  }
  return results;
}

/**
 * Verify CLI documentation commands and generated code parity against real CLI packages.
 * @param {string} workspaceRoot
 * @param {string} sandboxParent
 * @param {Map<string, any>} blockById
 */
async function verifyCliDocumentation(workspaceRoot, sandboxParent, blockById) {
  const results = [];
  const createBin = join(workspaceRoot, "packages/rovixjs/bin/rovixjs.js");
  const rovixBin = join(workspaceRoot, "packages/cli/bin/rovix.js");
  const tscBin = join(workspaceRoot, "node_modules/typescript/bin/tsc");

  const cliSandbox = join(sandboxParent, "cli-parity");
  await mkdir(cliSandbox, { recursive: true });

  // 1. Verify JSON plan scaffolding from docs/architecture/cli.md#11 (or #12) and packages/rovixjs/README.md
  const planBlocks = [...blockById.values()].filter(
    (b) => b.lang === "json" && b.code.includes('"projectName"') && b.code.includes('"starter"'),
  );
  for (const planBlock of planBlocks) {
    const planObj = JSON.parse(planBlock.code);
    const planFile = join(cliSandbox, `plan-${String(planBlock.indexInFile)}.json`);
    const targetDir = join(cliSandbox, `proj-${String(planBlock.indexInFile)}`);
    await writeFile(
      planFile,
      JSON.stringify({
        ...planObj,
        targetDirectory: targetDir,
        installDependencies: false,
        initializeGit: false,
      }),
    );
    const dryRun = spawnSync(process.execPath, [createBin, "--plan", planFile, "--dry-run"], {
      cwd: cliSandbox,
      encoding: "utf8",
      windowsHide: true,
    });
    results.push({
      id: `cli:plan-dry-run:${planBlock.id}`,
      ok: dryRun.status === 0,
      detail: dryRun.status === 0 ? "dry-run succeeded" : dryRun.stderr || dryRun.stdout,
    });
  }

  // 2. Scaffold a minimal project with --skip-install --skip-git --yes and test rovix generate + doctor
  const appDir = join(cliSandbox, "doc-cli-app");
  const createRes = spawnSync(
    process.execPath,
    [
      createBin,
      "doc-cli-app",
      "--starter",
      "minimal",
      "--package-manager",
      "pnpm",
      "--skip-install",
      "--skip-git",
      "--yes",
    ],
    { cwd: cliSandbox, encoding: "utf8", windowsHide: true },
  );
  results.push({
    id: "cli:create-minimal",
    ok: createRes.status === 0 && existsSync(join(appDir, "src/app.ts")),
    detail:
      createRes.status === 0 ? "minimal starter generated" : createRes.stderr || createRes.stdout,
  });

  if (createRes.status === 0) {
    await setupSandboxNodeModules(workspaceRoot, appDir, "public");

    // Verify all documented generator types in both functional and class styles
    const generatorChecks = [
      ["controller", "users", "class", "src/features/users/users.controller.ts"],
      ["controller", "users", "functional", "src/features/users/users.controller.ts"],
      ["route", "orders", "functional", "src/features/orders/orders.route.ts"],
      ["route", "orders", "class", "src/features/orders/orders.route.ts"],
      ["service", "users", "class", "src/features/users/users.service.ts"],
      ["service", "users", "functional", "src/features/users/users.service.ts"],
      ["repository", "users", "class", "src/features/users/users.repository.ts"],
      ["repository", "users", "functional", "src/features/users/users.repository.ts"],
      ["middleware", "request-logger", "functional", "src/middleware/request-logger.middleware.ts"],
      ["middleware", "request-logger", "class", "src/middleware/request-logger.middleware.ts"],
      ["guard", "auth", "functional", "src/guards/auth.guard.ts"],
      ["guard", "auth", "class", "src/guards/auth.guard.ts"],
      ["validator", "create-user", "functional", "src/validators/create-user.validator.ts"],
      ["validator", "create-user", "class", "src/validators/create-user.validator.ts"],
      ["feature", "billing", "functional", "src/features/billing/billing.feature.ts"],
    ];

    for (const [type, name, style, relFile] of generatorChecks) {
      const gen = spawnSync(
        process.execPath,
        [rovixBin, "generate", type, name, "--style", style, "--cwd", appDir, "--overwrite"],
        { cwd: appDir, encoding: "utf8", windowsHide: true },
      );
      const generatedExists = existsSync(join(appDir, relFile));
      results.push({
        id: `cli:generate:${type}:${style}`,
        ok: gen.status === 0 && generatedExists,
        detail: gen.status === 0 ? relFile : gen.stderr || gen.stdout,
      });
    }

    // Verify generated project compiles under strict tsc --noEmit
    const tscRes = spawnSync(process.execPath, [tscBin, "--noEmit"], {
      cwd: appDir,
      encoding: "utf8",
      windowsHide: true,
    });
    results.push({
      id: "cli:generated-app-tsc",
      ok: tscRes.status === 0,
      detail: tscRes.status === 0 ? "tsc --noEmit passed" : tscRes.stdout + tscRes.stderr,
    });

    // Verify packages/cli/README.md documented output matches actual `rovix generate --package-scope @rovixjs`
    const publicDir = join(cliSandbox, "public-scope-check");
    await mkdir(publicDir, { recursive: true });
    await writeFile(
      join(publicDir, "package.json"),
      JSON.stringify({ name: "public-check", private: true, type: "module" }),
    );
    const parityPairs = [
      {
        blockId: "packages/cli/README.md#5",
        args: [
          "generate",
          "controller",
          "users",
          "--package-scope",
          "@rovixjs",
          "--cwd",
          publicDir,
        ],
        outFile: "src/features/users/users.controller.ts",
      },
      {
        blockId: "packages/cli/README.md#7",
        args: ["generate", "route", "orders", "--package-scope", "@rovixjs", "--cwd", publicDir],
        outFile: "src/features/orders/orders.route.ts",
      },
      {
        blockId: "packages/cli/README.md#14",
        args: ["generate", "feature", "billing", "--package-scope", "@rovixjs", "--cwd", publicDir],
        outFile: "src/features/billing/billing.feature.ts",
      },
    ];
    for (const pair of parityPairs) {
      const gen = spawnSync(process.execPath, [rovixBin, ...pair.args], {
        cwd: publicDir,
        encoding: "utf8",
        windowsHide: true,
      });
      const actual = existsSync(join(publicDir, pair.outFile))
        ? readFileSync(join(publicDir, pair.outFile), "utf8").trim()
        : "";
      const documented = blockById.get(pair.blockId)?.code.trim() ?? "";
      const normalizeFormatting = (src) =>
        src
          .replace(/,\s*\)/g, ")")
          .replace(/\(\s+/g, "(")
          .replace(/\s+\)/g, ")")
          .replace(/\s+/g, " ")
          .trim();
      const matches = normalizeFormatting(actual) === normalizeFormatting(documented);
      results.push({
        id: `cli:readme-parity:${pair.blockId}`,
        ok: gen.status === 0 && matches,
        detail: matches
          ? "exact token parity with generator output"
          : `generated output differs from ${pair.blockId}`,
      });
    }

    // Verify rovix doctor --json runs cleanly
    const doctorRes = spawnSync(process.execPath, [rovixBin, "doctor", "--json", "--cwd", appDir], {
      cwd: appDir,
      encoding: "utf8",
      windowsHide: true,
    });
    let doctorValid;
    try {
      const parsed = JSON.parse(doctorRes.stdout);
      doctorValid = typeof parsed.isHealthy === "boolean" && Array.isArray(parsed.diagnostics);
    } catch {
      doctorValid = false;
    }
    results.push({
      id: "cli:doctor-json",
      ok: doctorRes.status === 0 && doctorValid,
      detail: doctorValid ? "rovix doctor --json valid" : doctorRes.stderr || doctorRes.stdout,
    });
  }

  return results;
}

/**
 * Run complete deterministic documentation verification across rovixjs.
 * @param {{ workspaceRoot?: string }} [options]
 */
export async function verifyDocumentationExamples(options = {}) {
  const workspaceRoot = resolve(options.workspaceRoot ?? process.cwd());
  const { docFiles, blocks } = discoverDocumentationCodeBlocks(workspaceRoot);
  const classified = classifyAllBlocks(blocks);
  const blockById = new Map(classified.map((b) => [b.id, b]));

  const linkCheck = validateDocumentationLinksAndAccessibility(workspaceRoot, docFiles, blocks);

  const unclassified = classified.filter((b) => b.category === "unclassified");
  const jsonResults = [];
  for (const b of classified.filter((x) => x.category === "json-config")) {
    try {
      JSON.parse(b.code);
      jsonResults.push({ id: b.id, ok: true });
    } catch (error) {
      jsonResults.push({
        id: b.id,
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  const syntaxResults = [];
  for (const b of classified.filter(
    (x) => x.category === "api-signature" || x.category === "fragment",
  )) {
    const trimmed = b.code.trim();
    const sourceText = /^(initialize|shutdown)\(/m.test(trimmed)
      ? `interface __MethodSignature {\n${trimmed}\n}`
      : trimmed;
    const ext = b.lang === "js" ? "mjs" : "ts";
    const sf = ts.createSourceFile(`${b.id}.${ext}`, sourceText, ts.ScriptTarget.ES2022, true);
    const parseErrors = sf.parseDiagnostics ?? [];
    syntaxResults.push({
      id: b.id,
      ok: parseErrors.length === 0,
      errors: parseErrors.map((d) => ts.flattenDiagnosticMessageText(d.messageText, "\n")),
    });
  }

  const temporaryRoot = await mkdtemp(join(tmpdir(), "rovixjs-docs-verify-"));
  const expectedParent = resolve(tmpdir()) + sep;
  if (!resolve(temporaryRoot).startsWith(expectedParent)) {
    throw new Error(`Refusing unexpected temp path: ${temporaryRoot}`);
  }

  const compilationResults = [];
  /** @type {Array<{ id: string, entryFile: string, cwd: string }>} */
  const executionQueue = [];
  let executionResults;
  let cliResults;

  try {
    const internalSandbox = join(temporaryRoot, "internal");
    const publicSandbox = join(temporaryRoot, "public");
    await mkdir(internalSandbox, { recursive: true });
    await mkdir(publicSandbox, { recursive: true });
    await writeFile(
      join(internalSandbox, "package.json"),
      JSON.stringify({ name: "docs-verify-internal", private: true, type: "module" }),
    );
    await writeFile(
      join(publicSandbox, "package.json"),
      JSON.stringify({ name: "docs-verify-public", private: true, type: "module" }),
    );
    await setupSandboxNodeModules(workspaceRoot, internalSandbox, "internal");
    await setupSandboxNodeModules(workspaceRoot, publicSandbox, "public");

    // Compile and queue multi-file projects
    for (const project of MULTI_FILE_PROJECTS) {
      const projDir = join(publicSandbox, "projects", project.id.replace(/[:/]/g, "_"));
      const srcFiles = [];
      for (const f of project.files) {
        const block = classified.find((b) => matchesRule(b, f.match));
        if (block === undefined) {
          compilationResults.push({
            id: project.id,
            ok: false,
            diagnostics: [`Missing documentation block for ${f.path} (${JSON.stringify(f.match)})`],
          });
          continue;
        }
        const absFile = join(projDir, f.path);
        await mkdir(dirname(absFile), { recursive: true });
        await writeFile(absFile, block.code, "utf8");
        srcFiles.push(absFile);
      }

      if (project.usesPeerStubs === true) {
        const stubFile = join(projDir, "peer-stubs.d.ts");
        await writeFile(stubFile, PEER_AMBIENT_DTS, "utf8");
        srcFiles.push(stubFile);
      }
      if (project.usesWebsiteModulesStub === true) {
        for (const [relStub, content] of Object.entries(WEBSITE_STUB_FILES)) {
          const absStub = join(projDir, relStub);
          await mkdir(dirname(absStub), { recursive: true });
          await writeFile(absStub, content, "utf8");
          srcFiles.push(absStub);
        }
      }

      const outDir = join(projDir, "dist");
      const compiled = compileStrictTypeScriptProject(projDir, srcFiles, outDir);
      compilationResults.push({ id: project.id, ...compiled });

      if (compiled.ok && project.mode === "execute" && project.entry !== undefined) {
        const jsEntry = join(outDir, project.entry.replace(/\.ts$/, ".js"));
        executionQueue.push({ id: project.id, entryFile: jsEntry, cwd: projDir });
      }
    }

    // Compile and queue standalone TS blocks
    const standaloneBlocks = classified.filter(
      (b) => b.category === "executable-ts" || b.category === "compile-only-ts",
    );
    for (const block of standaloneBlocks) {
      const scope = block.meta?.scope === "internal" ? "internal" : "public";
      const baseSandbox = scope === "public" ? publicSandbox : internalSandbox;
      const unitSlug = block.id.replace(/[/#.:]/g, "_");
      const unitDir = join(baseSandbox, "standalone", unitSlug);
      await mkdir(unitDir, { recursive: true });

      const tsFile = join(unitDir, "example.ts");
      await writeFile(tsFile, block.code, "utf8");
      const rootFiles = [tsFile];

      if (block.meta?.usesPeerStubs === true) {
        const stubFile = join(unitDir, "peer-stubs.d.ts");
        await writeFile(stubFile, PEER_AMBIENT_DTS, "utf8");
        rootFiles.push(stubFile);
      }

      const outDir = join(unitDir, "dist");
      const compiled = compileStrictTypeScriptProject(unitDir, rootFiles, outDir);
      compilationResults.push({ id: block.id, ...compiled });

      if (compiled.ok && block.category === "executable-ts") {
        const jsEntry = join(outDir, "example.js");
        executionQueue.push({ id: block.id, entryFile: jsEntry, cwd: unitDir });
      }
    }

    // Queue standalone JavaScript (.mjs) blocks
    const jsBlocks = classified.filter((b) => b.category === "executable-js");
    for (const block of jsBlocks) {
      const unitSlug = block.id.replace(/[/#.:]/g, "_");
      const unitDir = join(publicSandbox, "js-standalone", unitSlug);
      await mkdir(unitDir, { recursive: true });
      const mjsFile = join(unitDir, "example.mjs");
      await writeFile(mjsFile, block.code, "utf8");
      executionQueue.push({ id: block.id, entryFile: mjsFile, cwd: unitDir });
    }

    executionResults = await runExecutionBatches(executionQueue, 6);

    // CLI parity verification
    cliResults = await verifyCliDocumentation(workspaceRoot, temporaryRoot, blockById);
  } finally {
    await rm(temporaryRoot, { force: true, recursive: true });
  }

  const failedCompilations = compilationResults.filter((r) => !r.ok);
  const failedExecutions = executionResults.filter((r) => !r.ok);
  const failedJson = jsonResults.filter((r) => !r.ok);
  const failedSyntax = syntaxResults.filter((r) => !r.ok);
  const failedCli = cliResults.filter((r) => !r.ok);

  const summary = {
    docFilesCount: docFiles.length,
    totalBlocks: classified.length,
    unclassifiedCount: unclassified.length,
    categoryCounts: classified.reduce((acc, b) => {
      acc[b.category] = (acc[b.category] ?? 0) + 1;
      return acc;
    }, /** @type {Record<string, number>} */ ({})),
    linksChecked: linkCheck.linksChecked,
    linkErrors: linkCheck.errors,
    compilationsTotal: compilationResults.length,
    compilationsPassed: compilationResults.length - failedCompilations.length,
    failedCompilations,
    executionsTotal: executionResults.length,
    executionsPassed: executionResults.length - failedExecutions.length,
    failedExecutions,
    jsonTotal: jsonResults.length,
    failedJson,
    syntaxTotal: syntaxResults.length,
    failedSyntax,
    cliChecksTotal: cliResults.length,
    cliChecksPassed: cliResults.length - failedCli.length,
    failedCli,
    unclassified: unclassified.map((u) => ({
      id: u.id,
      file: u.file,
      startLine: u.startLine,
      lang: u.lang,
    })),
    passed:
      unclassified.length === 0 &&
      linkCheck.errors.length === 0 &&
      failedCompilations.length === 0 &&
      failedExecutions.length === 0 &&
      failedJson.length === 0 &&
      failedSyntax.length === 0 &&
      failedCli.length === 0,
  };

  return summary;
}
