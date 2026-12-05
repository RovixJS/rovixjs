import type { TemplateFile } from "./types.js";

export function generateBaseFiles(): TemplateFile[] {
  const tsconfigContent = JSON.stringify(
    {
      compilerOptions: {
        target: "ES2022",
        module: "NodeNext",
        moduleResolution: "NodeNext",
        strict: true,
        esModuleInterop: true,
        skipLibCheck: true,
        forceConsistentCasingInFileNames: true,
        outDir: "./dist",
        rootDir: "./",
        declaration: true,
        types: ["node"],
      },
      include: ["src/**/*", "tests/**/*"],
    },
    null,
    2,
  );

  const vitestConfigContent = `import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    globals: true,
    include: ["src/**/*.test.ts", "tests/**/*.test.ts"],
    passWithNoTests: true,
  },
});
`;

  const gitignoreContent = `# Dependencies
node_modules/

# Build outputs
dist/
coverage/

# Environment files
.env
.env.local
.env.*.local

# Logs
*.log
npm-debug.log*
yarn-debug.log*
yarn-error.log*
pnpm-debug.log*

# OS / IDE
.DS_Store
Thumbs.db
.idea/
.vscode/
*.suo
*.ntvs*
*.njsproj
`;

  const prettierrcContent = JSON.stringify(
    {
      semi: true,
      singleQuote: false,
      tabWidth: 2,
      trailingComma: "all",
    },
    null,
    2,
  );

  const serverTsContent = `import { createApp } from "./app.js";

async function main(): Promise<void> {
  const app = createApp();
  await app.start();

  const host = app.address?.host ?? "127.0.0.1";
  const port = app.address?.port ?? 3000;
  console.log(\`Server listening at http://\${host}:\${port}\`);
}

main().catch((err: unknown) => {
  console.error("Fatal startup error:", err);
  process.exit(1);
});
`;

  return [
    { path: "tsconfig.json", content: tsconfigContent + "\n" },
    { path: "vitest.config.ts", content: vitestConfigContent },
    { path: ".gitignore", content: gitignoreContent },
    { path: ".prettierrc", content: prettierrcContent + "\n" },
    { path: "src/server.ts", content: serverTsContent },
  ];
}
