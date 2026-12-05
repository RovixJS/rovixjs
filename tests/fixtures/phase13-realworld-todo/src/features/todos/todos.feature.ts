import { type FeatureDefinition } from "@rovixjs/core";
import { defineController, defineFeature, type NodeHttpRequest } from "@rovixjs/node";

import {
  createTodoSchema,
  listTodosQuerySchema,
  todoIdParamsSchema,
  updateTodoSchema,
} from "../../schemas/todo.schemas.js";
import {
  AUTH_SERVICE_TOKEN,
  createAuthMiddleware,
  getAuthenticatedUser,
} from "../../security/auth.js";

import { TodosController } from "./todos.controller.js";
import { TodoService } from "./todos.service.js";

export function createFunctionalTodosFeature(authFeature: FeatureDefinition): FeatureDefinition {
  return defineFeature({
    dependencies: [authFeature],
    name: "todos-functional",
    providers: [TodoService],
    routes(routes, container) {
      const todoService = container.get(TodoService);
      const authService = container.get(AUTH_SERVICE_TOKEN);
      const requireAuth = createAuthMiddleware(authService);

      routes.group("/api/todos", { middleware: [requireAuth] }, (todoRoutes) => {
        todoRoutes.get("/", { schema: { query: listTodosQuerySchema } }, async (ctx) => {
          const user = getAuthenticatedUser(ctx);
          const result = await todoService.list(user.userId, ctx.validated.query);
          return ctx.json(result);
        });

        todoRoutes.post("/", { schema: { body: createTodoSchema } }, async (ctx) => {
          const user = getAuthenticatedUser(ctx);
          const created = await todoService.create(user.userId, ctx.validated.body);
          return ctx.json(created, 201);
        });

        todoRoutes.get("/:id", { schema: { params: todoIdParamsSchema } }, async (ctx) => {
          const user = getAuthenticatedUser(ctx);
          const todo = await todoService.getById(user.userId, ctx.validated.params.id);
          return ctx.json(todo);
        });

        todoRoutes.put(
          "/:id",
          { schema: { body: updateTodoSchema, params: todoIdParamsSchema } },
          async (ctx) => {
            const user = getAuthenticatedUser(ctx);
            const updated = await todoService.update(
              user.userId,
              ctx.validated.params.id,
              ctx.validated.body,
            );
            return ctx.json(updated);
          },
        );

        todoRoutes.patch(
          "/:id",
          { schema: { body: updateTodoSchema, params: todoIdParamsSchema } },
          async (ctx) => {
            const user = getAuthenticatedUser(ctx);
            const updated = await todoService.update(
              user.userId,
              ctx.validated.params.id,
              ctx.validated.body,
            );
            return ctx.json(updated);
          },
        );

        todoRoutes.delete("/:id", { schema: { params: todoIdParamsSchema } }, async (ctx) => {
          const user = getAuthenticatedUser(ctx);
          await todoService.delete(user.userId, ctx.validated.params.id);
          return ctx.empty(204);
        });
      });
    },
  });
}

export function createClassTodosFeature(authFeature: FeatureDefinition): FeatureDefinition {
  return defineFeature({
    dependencies: [authFeature],
    name: "todos-class",
    providers: [TodoService, TodosController],
    routes(routes, container) {
      const authService = container.get(AUTH_SERVICE_TOKEN);
      const requireAuth = createAuthMiddleware(authService);

      const controllerDef = defineController<NodeHttpRequest, TodosController>({
        controller: TodosController,
        middleware: [requireAuth],
        prefix: "/api/todos",
        routes: {
          "DELETE /:id": {
            action: "remove",
            schema: { params: todoIdParamsSchema },
          },
          "GET /": {
            action: "list",
            schema: { query: listTodosQuerySchema },
          },
          "GET /:id": {
            action: "getById",
            schema: { params: todoIdParamsSchema },
          },
          "PATCH /:id": {
            action: "update",
            schema: { body: updateTodoSchema, params: todoIdParamsSchema },
          },
          "POST /": {
            action: "create",
            schema: { body: createTodoSchema },
          },
          "PUT /:id": {
            action: "update",
            schema: { body: updateTodoSchema, params: todoIdParamsSchema },
          },
        },
      });

      routes.registerController(controllerDef, { container });
    },
  });
}
