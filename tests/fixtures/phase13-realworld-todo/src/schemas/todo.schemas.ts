import { isIsoDateString, type IsoDateString } from "@rovixjs/core";
import { type StandardSchemaV1, type StandardSchemaV1Issue } from "@rovixjs/validation";

export type TodoPriority = "low" | "medium" | "high";
export type TodoSortField = "createdAt" | "updatedAt" | "title" | "dueDate";
export type SortDirection = "asc" | "desc";

export interface RegisterInput {
  readonly email: string;
  readonly name: string;
  readonly password: string;
}

export interface LoginInput {
  readonly email: string;
  readonly password: string;
}

export interface CreateTodoInput {
  readonly description?: string | undefined;
  readonly dueDate?: IsoDateString | undefined;
  readonly priority: TodoPriority;
  readonly title: string;
}

export interface UpdateTodoInput {
  readonly completed?: boolean | undefined;
  readonly description?: string | null | undefined;
  readonly dueDate?: IsoDateString | null | undefined;
  readonly priority?: TodoPriority | undefined;
  readonly title?: string | undefined;
}

export interface ListTodosQueryInput {
  readonly completed?: boolean | undefined;
  readonly limit?: number | undefined;
  readonly page?: number | undefined;
  readonly pageSize?: number | undefined;
  readonly priority?: TodoPriority | undefined;
  readonly search?: string | undefined;
  readonly sortBy: TodoSortField;
  readonly sortOrder: SortDirection;
}

export interface TodoIdParamsInput {
  readonly id: string;
}

function makeStandardSchema<TOut>(
  validateFn: (
    input: unknown,
  ) => { readonly value: TOut } | { readonly issues: StandardSchemaV1Issue[] },
): StandardSchemaV1<unknown, TOut> {
  return {
    "~standard": {
      validate: validateFn,
      vendor: "rovix-phase13-schema",
      version: 1,
    },
  };
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const VALID_PRIORITIES = new Set<string>(["low", "medium", "high"]);
const VALID_SORT_FIELDS = new Set<string>(["createdAt", "updatedAt", "title", "dueDate"]);

export const registerSchema = makeStandardSchema<RegisterInput>((raw) => {
  if (!isObjectRecord(raw)) {
    return { issues: [{ message: "Request body must be a JSON object." }] };
  }

  const issues: StandardSchemaV1Issue[] = [];
  const rawEmail = typeof raw["email"] === "string" ? raw["email"].trim().toLowerCase() : "";
  const rawName = typeof raw["name"] === "string" ? raw["name"].trim() : "";
  const rawPassword = typeof raw["password"] === "string" ? raw["password"] : "";

  if (!EMAIL_REGEX.test(rawEmail)) {
    issues.push({ message: "Must be a valid email address.", path: ["email"] });
  }
  if (rawName.length < 2 || rawName.length > 120) {
    issues.push({ message: "Name must be between 2 and 120 characters.", path: ["name"] });
  }
  if (rawPassword.length < 8 || rawPassword.length > 128) {
    issues.push({ message: "Password must be between 8 and 128 characters.", path: ["password"] });
  }

  if (issues.length > 0) {
    return { issues };
  }

  return {
    value: {
      email: rawEmail,
      name: rawName,
      password: rawPassword,
    },
  };
});

export const loginSchema = makeStandardSchema<LoginInput>((raw) => {
  if (!isObjectRecord(raw)) {
    return { issues: [{ message: "Request body must be a JSON object." }] };
  }

  const issues: StandardSchemaV1Issue[] = [];
  const email = typeof raw["email"] === "string" ? raw["email"].trim().toLowerCase() : "";
  const password = typeof raw["password"] === "string" ? raw["password"] : "";

  if (!EMAIL_REGEX.test(email)) {
    issues.push({ message: "Must be a valid email address.", path: ["email"] });
  }
  if (password.length === 0) {
    issues.push({ message: "Password is required.", path: ["password"] });
  }

  if (issues.length > 0) {
    return { issues };
  }

  return { value: { email, password } };
});

export const createTodoSchema = makeStandardSchema<CreateTodoInput>((raw) => {
  if (!isObjectRecord(raw)) {
    return { issues: [{ message: "Request body must be a JSON object." }] };
  }

  const issues: StandardSchemaV1Issue[] = [];
  const title = typeof raw["title"] === "string" ? raw["title"].trim() : "";

  if (title.length < 1 || title.length > 200) {
    issues.push({ message: "Title must be between 1 and 200 characters.", path: ["title"] });
  }

  let description: string | undefined;
  if (raw["description"] !== undefined) {
    if (typeof raw["description"] !== "string" || raw["description"].length > 2000) {
      issues.push({
        message: "Description must be a string up to 2000 characters.",
        path: ["description"],
      });
    } else {
      description = raw["description"].trim();
    }
  }

  let priority: TodoPriority = "medium";
  if (raw["priority"] !== undefined) {
    if (typeof raw["priority"] !== "string" || !VALID_PRIORITIES.has(raw["priority"])) {
      issues.push({
        message: "Priority must be one of: low, medium, high.",
        path: ["priority"],
      });
    } else {
      priority = raw["priority"] as TodoPriority;
    }
  }

  let dueDate: IsoDateString | undefined;
  if (raw["dueDate"] !== undefined) {
    if (typeof raw["dueDate"] !== "string" || !isIsoDateString(raw["dueDate"])) {
      issues.push({
        message: "dueDate must be a valid YYYY-MM-DD calendar date.",
        path: ["dueDate"],
      });
    } else {
      dueDate = raw["dueDate"];
    }
  }

  if (issues.length > 0) {
    return { issues };
  }

  return {
    value: {
      ...(description !== undefined ? { description } : {}),
      ...(dueDate !== undefined ? { dueDate } : {}),
      priority,
      title,
    },
  };
});

export const updateTodoSchema = makeStandardSchema<UpdateTodoInput>((raw) => {
  if (!isObjectRecord(raw)) {
    return { issues: [{ message: "Request body must be a JSON object." }] };
  }

  const issues: StandardSchemaV1Issue[] = [];
  let title: string | undefined;
  let description: string | null | undefined;
  let completed: boolean | undefined;
  let priority: TodoPriority | undefined;
  let dueDate: IsoDateString | null | undefined;

  if (raw["title"] !== undefined) {
    if (
      typeof raw["title"] !== "string" ||
      raw["title"].trim().length < 1 ||
      raw["title"].trim().length > 200
    ) {
      issues.push({ message: "Title must be between 1 and 200 characters.", path: ["title"] });
    } else {
      title = raw["title"].trim();
    }
  }

  if (raw["description"] !== undefined) {
    if (raw["description"] === null) {
      description = null;
    } else if (typeof raw["description"] !== "string" || raw["description"].length > 2000) {
      issues.push({
        message: "Description must be a string up to 2000 characters or null.",
        path: ["description"],
      });
    } else {
      description = raw["description"].trim();
    }
  }

  if (raw["completed"] !== undefined) {
    if (typeof raw["completed"] !== "boolean") {
      issues.push({ message: "completed must be a boolean.", path: ["completed"] });
    } else {
      completed = raw["completed"];
    }
  }

  if (raw["priority"] !== undefined) {
    if (typeof raw["priority"] !== "string" || !VALID_PRIORITIES.has(raw["priority"])) {
      issues.push({
        message: "Priority must be one of: low, medium, high.",
        path: ["priority"],
      });
    } else {
      priority = raw["priority"] as TodoPriority;
    }
  }

  if (raw["dueDate"] !== undefined) {
    if (raw["dueDate"] === null) {
      dueDate = null;
    } else if (typeof raw["dueDate"] !== "string" || !isIsoDateString(raw["dueDate"])) {
      issues.push({
        message: "dueDate must be a valid YYYY-MM-DD calendar date or null.",
        path: ["dueDate"],
      });
    } else {
      dueDate = raw["dueDate"];
    }
  }

  if (
    issues.length === 0 &&
    title === undefined &&
    description === undefined &&
    completed === undefined &&
    priority === undefined &&
    dueDate === undefined
  ) {
    issues.push({ message: "At least one updatable field must be provided." });
  }

  if (issues.length > 0) {
    return { issues };
  }

  return {
    value: {
      ...(completed !== undefined ? { completed } : {}),
      ...(description !== undefined ? { description } : {}),
      ...(dueDate !== undefined ? { dueDate } : {}),
      ...(priority !== undefined ? { priority } : {}),
      ...(title !== undefined ? { title } : {}),
    },
  };
});

export const listTodosQuerySchema = makeStandardSchema<ListTodosQueryInput>((raw) => {
  if (!isObjectRecord(raw)) {
    return { value: { sortBy: "createdAt", sortOrder: "desc" } };
  }

  const issues: StandardSchemaV1Issue[] = [];
  let completed: boolean | undefined;
  let priority: TodoPriority | undefined;
  let search: string | undefined;
  let sortBy: TodoSortField = "createdAt";
  let sortOrder: SortDirection = "desc";

  if (raw["completed"] !== undefined) {
    if (raw["completed"] === "true") {
      completed = true;
    } else if (raw["completed"] === "false") {
      completed = false;
    } else {
      issues.push({ message: "completed must be 'true' or 'false'.", path: ["completed"] });
    }
  }

  if (raw["priority"] !== undefined) {
    if (typeof raw["priority"] !== "string" || !VALID_PRIORITIES.has(raw["priority"])) {
      issues.push({
        message: "priority must be one of: low, medium, high.",
        path: ["priority"],
      });
    } else {
      priority = raw["priority"] as TodoPriority;
    }
  }

  if (typeof raw["search"] === "string" && raw["search"].trim().length > 0) {
    search = raw["search"].trim();
  }

  const parsePositiveQueryInt = (field: string): number | undefined => {
    const rawVal = raw[field];
    if (rawVal === undefined) return undefined;
    if (typeof rawVal !== "string" || !/^\d+$/.test(rawVal) || Number(rawVal) < 1) {
      issues.push({ message: `${field} must be a positive integer.`, path: [field] });
      return undefined;
    }
    return Number(rawVal);
  };

  const page = parsePositiveQueryInt("page");
  const pageSize = parsePositiveQueryInt("pageSize");
  const limit = parsePositiveQueryInt("limit");

  if (raw["sortBy"] !== undefined) {
    if (typeof raw["sortBy"] !== "string" || !VALID_SORT_FIELDS.has(raw["sortBy"])) {
      issues.push({
        message: "sortBy must be one of: createdAt, updatedAt, title, dueDate.",
        path: ["sortBy"],
      });
    } else {
      sortBy = raw["sortBy"] as TodoSortField;
    }
  }

  if (raw["sortOrder"] !== undefined) {
    if (raw["sortOrder"] !== "asc" && raw["sortOrder"] !== "desc") {
      issues.push({
        message: "sortOrder must be 'asc' or 'desc'.",
        path: ["sortOrder"],
      });
    } else {
      sortOrder = raw["sortOrder"];
    }
  }

  if (issues.length > 0) {
    return { issues };
  }

  return {
    value: {
      ...(completed !== undefined ? { completed } : {}),
      ...(limit !== undefined ? { limit } : {}),
      ...(page !== undefined ? { page } : {}),
      ...(pageSize !== undefined ? { pageSize } : {}),
      ...(priority !== undefined ? { priority } : {}),
      ...(search !== undefined ? { search } : {}),
      sortBy,
      sortOrder,
    },
  };
});

export const todoIdParamsSchema = makeStandardSchema<TodoIdParamsInput>((raw) => {
  if (!isObjectRecord(raw) || typeof raw["id"] !== "string" || raw["id"].trim().length === 0) {
    return { issues: [{ message: "Todo id parameter is required.", path: ["id"] }] };
  }
  const id = raw["id"].trim();
  if (!/^[A-Za-z0-9_-]{4,64}$/.test(id)) {
    return { issues: [{ message: "Todo id format is invalid.", path: ["id"] }] };
  }
  return { value: { id } };
});
