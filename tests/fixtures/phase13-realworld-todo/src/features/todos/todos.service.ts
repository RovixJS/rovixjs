import { getDrizzleToken } from "@rovixjs/db-drizzle";
import {
  ForbiddenError,
  NotFoundError,
  paginate,
  parsePaginationQuery,
  type PaginatedResult,
} from "@rovixjs/http";

import { type PostgresDrizzleClient, type TodoRecord } from "../../database/postgres-store.js";

import type {
  CreateTodoInput,
  ListTodosQueryInput,
  UpdateTodoInput,
} from "../../schemas/todo.schemas.js";

export class TodoService {
  static readonly inject = [getDrizzleToken("default")] as const;
  readonly #db: PostgresDrizzleClient;

  constructor(db: PostgresDrizzleClient) {
    this.#db = db;
  }

  async create(userId: string, input: CreateTodoInput): Promise<TodoRecord> {
    return this.#db.transaction((tx) =>
      tx.insertTodo({
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.dueDate !== undefined ? { dueDate: input.dueDate } : {}),
        priority: input.priority,
        title: input.title,
        userId,
      }),
    );
  }

  async list(userId: string, query: ListTodosQueryInput): Promise<PaginatedResult<TodoRecord>> {
    const pagination = parsePaginationQuery(
      {
        ...(query.limit !== undefined ? { limit: query.limit } : {}),
        ...(query.page !== undefined ? { page: query.page } : {}),
        ...(query.pageSize !== undefined ? { pageSize: query.pageSize } : {}),
      },
      { defaultPageSize: 10, maxPageSize: 50 },
    );

    const { items, total } = await this.#db.queryTodos({
      ...(query.completed !== undefined ? { completed: query.completed } : {}),
      limit: pagination.pageSize,
      offset: pagination.offset,
      ...(query.priority !== undefined ? { priority: query.priority } : {}),
      ...(query.search !== undefined ? { search: query.search } : {}),
      sortBy: query.sortBy,
      sortOrder: query.sortOrder,
      userId,
    });

    return paginate(items, total, pagination);
  }

  async getById(userId: string, todoId: string): Promise<TodoRecord> {
    const todo = await this.#db.findTodoById(todoId);
    if (todo === null) {
      throw new NotFoundError(`Todo "${todoId}" was not found.`, {
        code: "TODO_NOT_FOUND",
      });
    }
    if (todo.userId !== userId) {
      throw new ForbiddenError("You do not have permission to access this todo.", {
        code: "TODO_FORBIDDEN",
      });
    }
    return todo;
  }

  async update(userId: string, todoId: string, input: UpdateTodoInput): Promise<TodoRecord> {
    await this.getById(userId, todoId);
    const updated = await this.#db.updateTodo(todoId, input);
    if (updated === null) {
      throw new NotFoundError(`Todo "${todoId}" was not found.`, {
        code: "TODO_NOT_FOUND",
      });
    }
    return updated;
  }

  async delete(userId: string, todoId: string): Promise<void> {
    await this.getById(userId, todoId);
    const deleted = await this.#db.deleteTodo(todoId);
    if (!deleted) {
      throw new NotFoundError(`Todo "${todoId}" was not found.`, {
        code: "TODO_NOT_FOUND",
      });
    }
  }
}
