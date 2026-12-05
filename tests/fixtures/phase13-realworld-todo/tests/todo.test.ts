import { withTestServer } from "@rovixjs/testing";
import { describe, expect, it } from "vitest";

import { seedTodoDatabase } from "../db/seed.js";
import { createTodoApp } from "../src/app.js";

describe("Phase 13 Real-World Todo Consumer Fixture", () => {
  it("runs complete user auth + todo CRUD + pagination/filtering/sorting flow", async () => {
    const { store } = await seedTodoDatabase();
    const { app } = createTodoApp({
      environment: "test",
      rateLimit: false,
      store,
      style: "functional",
    });

    await withTestServer(app, async ({ client }) => {
      const registerRes = await client.post("/api/auth/register", {
        json: {
          email: "bob@example.com",
          name: "Bob Builder",
          password: "SecurePassword123!",
        },
      });
      expect(registerRes.statusCode).toBe(201);
      const { token } = registerRes.json<{ token: string }>();

      const createRes = await client.post("/api/todos", {
        headers: { authorization: `Bearer ${token}` },
        json: {
          description: "Ship phase 13",
          dueDate: "2026-12-20",
          priority: "high",
          title: "Complete integration tests",
        },
      });
      expect(createRes.statusCode).toBe(201);
      const created = createRes.json<{ id: string; title: string; completed: boolean }>();
      expect(created.completed).toBe(false);

      const listRes = await client.get("/api/todos", {
        headers: { authorization: `Bearer ${token}` },
        query: { page: 1, pageSize: 5, priority: "high", sortBy: "title", sortOrder: "asc" },
      });
      expect(listRes.statusCode).toBe(200);
      const list = listRes.json<{ items: Array<{ id: string }>; pagination: { total: number } }>();
      expect(list.pagination.total).toBe(1);
      expect(list.items[0]?.id).toBe(created.id);

      const patchRes = await client.patch(`/api/todos/${created.id}`, {
        headers: { authorization: `Bearer ${token}` },
        json: { completed: true },
      });
      expect(patchRes.statusCode).toBe(200);
      expect(patchRes.json<{ completed: boolean }>().completed).toBe(true);

      const delRes = await client.delete(`/api/todos/${created.id}`, {
        headers: { authorization: `Bearer ${token}` },
      });
      expect(delRes.statusCode).toBe(204);
    });
  });
});
