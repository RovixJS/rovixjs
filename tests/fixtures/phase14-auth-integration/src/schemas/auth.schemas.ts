import type { ValidationIssue, ValidationSchema } from "@rovixjs/validation";

export interface RegisterPayload {
  readonly email: string;
  readonly name: string;
  readonly password: string;
}

export interface LoginPayload {
  readonly email: string;
  readonly password: string;
}

export interface RefreshPayload {
  readonly refreshToken: string;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export const registerBodySchema: ValidationSchema<unknown, RegisterPayload> = {
  validate(value) {
    const issues: ValidationIssue[] = [];
    if (!isPlainRecord(value)) {
      return { issues: [{ message: "Body must be a JSON object." }], success: false };
    }
    const email = typeof value["email"] === "string" ? value["email"].trim().toLowerCase() : "";
    const name = typeof value["name"] === "string" ? value["name"].trim() : "";
    const password = typeof value["password"] === "string" ? value["password"] : "";

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      issues.push({ message: "Valid email address is required.", path: ["email"] });
    }
    if (name.length < 2 || name.length > 100) {
      issues.push({ message: "Name must be between 2 and 100 characters.", path: ["name"] });
    }
    if (password.length < 10 || password.length > 128) {
      issues.push({
        message: "Password must be between 10 and 128 characters.",
        path: ["password"],
      });
    }

    if (issues.length > 0) {
      return { issues, success: false };
    }
    return { data: { email, name, password }, success: true };
  },
};

export const loginBodySchema: ValidationSchema<unknown, LoginPayload> = {
  validate(value) {
    const issues: ValidationIssue[] = [];
    if (!isPlainRecord(value)) {
      return { issues: [{ message: "Body must be a JSON object." }], success: false };
    }
    const email = typeof value["email"] === "string" ? value["email"].trim().toLowerCase() : "";
    const password = typeof value["password"] === "string" ? value["password"] : "";
    if (email.length === 0) {
      issues.push({ message: "Email is required.", path: ["email"] });
    }
    if (password.length === 0) {
      issues.push({ message: "Password is required.", path: ["password"] });
    }
    if (issues.length > 0) {
      return { issues, success: false };
    }
    return { data: { email, password }, success: true };
  },
};

export const refreshBodySchema: ValidationSchema<unknown, RefreshPayload> = {
  validate(value) {
    if (
      !isPlainRecord(value) ||
      typeof value["refreshToken"] !== "string" ||
      value["refreshToken"].trim().length === 0
    ) {
      return {
        issues: [{ message: "refreshToken is required.", path: ["refreshToken"] }],
        success: false,
      };
    }
    return { data: { refreshToken: value["refreshToken"].trim() }, success: true };
  },
};
