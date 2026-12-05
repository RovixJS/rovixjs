import type { ProjectPlan } from "../types.js";

export interface TemplateFile {
  readonly path: string;
  readonly content: string;
}

export type TemplateGenerator = (plan: ProjectPlan) => TemplateFile[];
