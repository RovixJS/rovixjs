import { join } from "node:path";

import {
  toCamelCase,
  toKebabCase,
  toPascalCase,
  validateGeneratorName,
  writeGeneratedFiles,
} from "./common.js";

import type { GeneratedFile, GenerateOptions, GenerateResult } from "../types.js";

export async function generateWebSocket(options: GenerateOptions): Promise<GenerateResult> {
  validateGeneratorName(options.name, "WebSocket");

  const kebabName = toKebabCase(options.name);
  const pascalName = toPascalCase(options.name);
  const camelName = toCamelCase(options.name);
  const scope = options.packageScope ?? "@rovixjs";
  const style = options.style ?? "functional";

  let content: string;

  if (style === "functional") {
    content = `import {
  defineWebSocketHandler,
  type WebSocketCloseInfo,
  type WebSocketContext,
  type WebSocketHandlerDefinition,
  type WebSocketMessageContext,
} from "${scope}/websocket";

export const ${camelName}WebSocket: WebSocketHandlerDefinition<string | Uint8Array> =
  defineWebSocketHandler({
    path: "/ws/${kebabName}",
    async onConnect(ctx: WebSocketContext): Promise<void> {
      ctx.join("${kebabName}");
      await ctx.sendJson({ event: "connected", id: ctx.id });
    },
    async onMessage(ctx: WebSocketMessageContext<string | Uint8Array>): Promise<void> {
      await ctx.broadcast("${kebabName}", ctx.raw, { excludeSelf: true });
    },
    onClose(ctx: WebSocketContext, info: WebSocketCloseInfo): void {
      ctx.leave("${kebabName}");
      void info;
    },
  });
`;
  } else {
    content = `import type {
  WebSocketCloseInfo,
  WebSocketContext,
  WebSocketHandlerInstance,
  WebSocketMessageContext,
} from "${scope}/websocket";

export class ${pascalName}WebSocketHandler
  implements WebSocketHandlerInstance<string | Uint8Array>
{
  static readonly path = "/ws/${kebabName}";
  static readonly inject = [] as const;

  async onConnect(ctx: WebSocketContext): Promise<void> {
    ctx.join("${kebabName}");
    await ctx.sendJson({ event: "connected", id: ctx.id });
  }

  async onMessage(ctx: WebSocketMessageContext<string | Uint8Array>): Promise<void> {
    await ctx.broadcast("${kebabName}", ctx.raw, { excludeSelf: true });
  }

  onClose(ctx: WebSocketContext, info: WebSocketCloseInfo): void {
    ctx.leave("${kebabName}");
    void info;
  }
}
`;
  }

  const targetDir = options.directory ? options.directory : join("src", "ws");
  const filePath = join(targetDir, `${kebabName}.ws.ts`);

  const files: GeneratedFile[] = [{ content, path: filePath }];

  return writeGeneratedFiles(options.projectRoot, files, {
    dryRun: options.dryRun,
    overwrite: options.overwrite,
  });
}
