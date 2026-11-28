import { BadRequestError } from "@rovixjs-internal/http";

import type { ValidationIssue } from "./contracts.js";

function formatDefaultValidationMessage(issues: readonly ValidationIssue[]): string {
  if (issues.length === 0) {
    return "Validation failed.";
  }
  const first = issues[0];
  if (first === undefined) {
    return "Validation failed.";
  }
  const path =
    first.path !== undefined && first.path.length > 0 ? ` at '${first.path.join(".")}'` : "";
  return `Validation failed${path}: ${first.message}`;
}

export class ValidationError extends BadRequestError {
  readonly issues: readonly ValidationIssue[];

  constructor(issues: readonly ValidationIssue[], message?: string) {
    super(message ?? formatDefaultValidationMessage(issues), {
      code: "ROVIX_VALIDATION_ERROR",
      expose: true,
      title: "Bad Request",
    });
    this.name = new.target.name;
    this.issues = Object.freeze([...issues]);
  }
}
