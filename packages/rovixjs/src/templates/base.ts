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

  const serverTsContent = `import { loadConfiguration } from "./config.js";
import { createApp } from "./app.js";

async function main(): Promise<void> {
  const config = loadConfiguration();
  const app = createApp(config);

  const shutdown = async (signal: string): Promise<void> => {
    console.log(\`Received \${signal}. Shutting down application...\`);
    await app.shutdown();
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));

  // initialize() registers HTTP server into Core lifecycle and calls server.listen()
  await app.initialize();
  console.log(\`Server listening at http://\${config.host}:\${config.port}\`);
}

main().catch((err: unknown) => {
  console.error("Fatal startup error:", err);
  process.exit(1);
});
`;

  const configTsContent = `export interface AppConfig {
  readonly host: string;
  readonly port: number;
  readonly corsOrigin: string;
  readonly environment: string;
  readonly isDevelopment: boolean;
  readonly databaseUrl?: string;
  readonly mongoUri?: string;
}

export function loadConfiguration(): AppConfig {
  const port = Number(process.env.PORT ?? "3000");
  const host = process.env.HOST ?? "127.0.0.1";
  const corsOrigin = process.env.CORS_ORIGIN ?? "http://localhost:3000";
  const environment = process.env.NODE_ENV ?? "development";
  const isDevelopment = environment === "development";

  return Object.freeze({
    corsOrigin,
    databaseUrl: process.env.DATABASE_URL,
    environment,
    host,
    isDevelopment,
    mongoUri: process.env.MONGODB_URI,
    port: Number.isNaN(port) ? 3000 : port,
  });
}
`;

  return [
    { path: "tsconfig.json", content: tsconfigContent + "\n" },
    { path: "vitest.config.ts", content: vitestConfigContent },
    { path: ".gitignore", content: gitignoreContent },
    { path: ".prettierrc", content: prettierrcContent + "\n" },
    { path: "src/server.ts", content: serverTsContent },
    { path: "src/config.ts", content: configTsContent },
  ];
}
