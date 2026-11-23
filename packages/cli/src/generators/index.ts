import { generateController } from "./controller.js";
import { generateFeature } from "./feature.js";
import { generateGuard } from "./guard.js";
import { generateMiddleware } from "./middleware.js";
import { generateRepository } from "./repository.js";
import { generateRoute } from "./route.js";
import { generateService } from "./service.js";
import { generateValidator } from "./validator.js";

import type { GenerateOptions, GenerateResult, GeneratorType } from "../types.js";

export {
  generateController,
  generateFeature,
  generateGuard,
  generateMiddleware,
  generateRepository,
  generateRoute,
  generateService,
  generateValidator,
};

export const generatorMap: Record<
  GeneratorType,
  (options: GenerateOptions) => Promise<GenerateResult>
> = {
  controller: generateController,
  feature: generateFeature,
  guard: generateGuard,
  middleware: generateMiddleware,
  repository: generateRepository,
  route: generateRoute,
  service: generateService,
  validator: generateValidator,
};

export async function runGenerator(options: GenerateOptions): Promise<GenerateResult> {
  const handler = generatorMap[options.type];
  return handler(options);
}
