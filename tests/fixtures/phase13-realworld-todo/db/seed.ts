import { resolveTodoConfig } from "../src/config.js";
import { InMemoryPostgresStore, PostgresDrizzleClient } from "../src/database/postgres-store.js";
import { AuthService } from "../src/security/auth.js";

export async function seedTodoDatabase(store: InMemoryPostgresStore = new InMemoryPostgresStore()) {
  const { config } = resolveTodoConfig(process.env);
  const db = new PostgresDrizzleClient(store, { connectionString: config.databaseUrl });
  const auth = new AuthService(config);

  const demoUser = await db.insertUser({
    email: "alice@example.com",
    name: "Alice Demo",
    passwordHash: auth.hashPassword("Password123!"),
  });

  const todo1 = await db.insertTodo({
    description: "Run db migrations and verify health readiness probe",
    dueDate: "2026-12-10",
    priority: "high",
    title: "Verify PostgreSQL deployment",
    userId: demoUser.id,
  });

  const todo2 = await db.insertTodo({
    description: "Review security headers and rate limit thresholds",
    priority: "medium",
    title: "Audit API hardening",
    userId: demoUser.id,
  });

  await db.close();

  return {
    store,
    todos: [todo1, todo2],
    user: demoUser,
  };
}

if (import.meta.url === `file://${process.argv[1] ?? ""}`) {
  seedTodoDatabase()
    .then((result) => {
      console.log(`Seeded user ${result.user.email} with ${String(result.todos.length)} todos.`);
    })
    .catch((err: unknown) => {
      console.error("Seed failed:", err);
      process.exitCode = 1;
    });
}
