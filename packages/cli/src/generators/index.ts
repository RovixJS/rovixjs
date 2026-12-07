import { generateController } from "./controller.js";
import { generateFeature } from "./feature.js";
import { generateGuard } from "./guard.js";
import { generateJob } from "./job.js";
import { generateMiddleware } from "./middleware.js";
import { generateQueue } from "./queue.js";
import { generateRepository } from "./repository.js";
import { generateRoute } from "./route.js";
import { generateScheduler } from "./scheduler.js";
import { generateService } from "./service.js";
import { generateValidator } from "./validator.js";
import { generateWorker } from "./worker.js";

import type { GenerateOptions, GenerateResult, GeneratorType } from "../types.js";

export {
  generateController,
  generateFeature,
  generateGuard,
  generateJob,
  generateMiddleware,
  generateQueue,
  generateRepository,
  generateRoute,
  generateScheduler,
  generateService,
  generateValidator,
  generateWorker,
};

export const generatorMap: Record<
  GeneratorType,
  (options: GenerateOptions) => Promise<GenerateResult>
> = {
  controller: generateController,
  feature: generateFeature,
  guard: generateGuard,
  job: generateJob,
  middleware: generateMiddleware,
  queue: generateQueue,
  repository: generateRepository,
  route: generateRoute,
  scheduler: generateScheduler,
  service: generateService,
  validator: generateValidator,
  worker: generateWorker,
};

export async function runGenerator(options: GenerateOptions): Promise<GenerateResult> {
  const handler = generatorMap[options.type];
  return handler(options);
}
