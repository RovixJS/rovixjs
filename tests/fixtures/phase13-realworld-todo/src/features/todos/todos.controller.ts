import { getValidatedData, type ValidatedRequestData } from "@rovixjs/http";
import { type NodeHttpRequest, type RouteContext } from "@rovixjs/node";

import {
  type CreateTodoInput,
  type ListTodosQueryInput,
  type TodoIdParamsInput,
  type UpdateTodoInput,
} from "../../schemas/todo.schemas.js";
import { getAuthenticatedUser } from "../../security/auth.js";

import { TodoService } from "./todos.service.js";

export class TodosController {
  static readonly inject = [TodoService] as const;
  readonly #todoService: TodoService;

  constructor(todoService: TodoService) {
    this.#todoService = todoService;
  }

  async list(ctx: RouteContext<NodeHttpRequest>) {
    const user = getAuthenticatedUser(ctx);
    const { query } = getValidatedData<ValidatedRequestData<unknown, ListTodosQueryInput>>(ctx);
    const result = await this.#todoService.list(user.userId, query);
    return ctx.json(result);
  }

  async getById(ctx: RouteContext<NodeHttpRequest>) {
    const user = getAuthenticatedUser(ctx);
    const { params } =
      getValidatedData<ValidatedRequestData<unknown, unknown, TodoIdParamsInput>>(ctx);
    const todo = await this.#todoService.getById(user.userId, params.id);
    return ctx.json(todo);
  }

  async create(ctx: RouteContext<NodeHttpRequest>) {
    const user = getAuthenticatedUser(ctx);
    const { body } = getValidatedData<ValidatedRequestData<CreateTodoInput>>(ctx);
    const created = await this.#todoService.create(user.userId, body);
    return ctx.json(created, 201);
  }

  async update(ctx: RouteContext<NodeHttpRequest>) {
    const user = getAuthenticatedUser(ctx);
    const { body, params } =
      getValidatedData<ValidatedRequestData<UpdateTodoInput, unknown, TodoIdParamsInput>>(ctx);
    const updated = await this.#todoService.update(user.userId, params.id, body);
    return ctx.json(updated);
  }

  async remove(ctx: RouteContext<NodeHttpRequest>) {
    const user = getAuthenticatedUser(ctx);
    const { params } =
      getValidatedData<ValidatedRequestData<unknown, unknown, TodoIdParamsInput>>(ctx);
    await this.#todoService.delete(user.userId, params.id);
    return ctx.empty(204);
  }
}
