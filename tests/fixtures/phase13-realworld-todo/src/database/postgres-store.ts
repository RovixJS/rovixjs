import { randomUUID } from "node:crypto";

import type { SortDirection, TodoPriority, TodoSortField } from "../schemas/todo.schemas.js";
import type { DrizzleDatabaseLike } from "@rovixjs/db-drizzle";
import type { PrismaClientLike } from "@rovixjs/db-prisma";

export interface UserRecord {
  readonly createdAt: string;
  readonly email: string;
  readonly id: string;
  readonly name: string;
  readonly passwordHash: string;
  readonly role: "admin" | "user";
  readonly updatedAt: string;
}

export interface TodoRecord {
  readonly completed: boolean;
  readonly createdAt: string;
  readonly description: string | null;
  readonly dueDate: string | null;
  readonly id: string;
  readonly priority: TodoPriority;
  readonly title: string;
  readonly updatedAt: string;
  readonly userId: string;
}

export interface TodoQueryFilter {
  readonly completed?: boolean | undefined;
  readonly limit: number;
  readonly offset: number;
  readonly priority?: TodoPriority | undefined;
  readonly search?: string | undefined;
  readonly sortBy: TodoSortField;
  readonly sortOrder: SortDirection;
  readonly userId: string;
}

export interface PostgresPoolOptions {
  readonly connectionString: string;
  readonly failOnConnect?: boolean | undefined;
  readonly failOnPing?: boolean | undefined;
  readonly failSqlWithCredentials?: boolean | undefined;
}

/**
 * Isolated PostgreSQL-semantics data store and Drizzle/Prisma-compatible client
 * for deterministic integration testing without requiring a live PostgreSQL daemon.
 * In production, swap `createPostgresDrizzleDescriptor` for `drizzle(new Pool(...))`
 * from `drizzle-orm/node-postgres` and `pg`.
 */
export class InMemoryPostgresStore {
  readonly users = new Map<string, UserRecord>();
  readonly usersByEmail = new Map<string, string>();
  readonly todos = new Map<string, TodoRecord>();

  snapshot(): {
    users: Map<string, UserRecord>;
    usersByEmail: Map<string, string>;
    todos: Map<string, TodoRecord>;
  } {
    return {
      todos: new Map(this.todos),
      users: new Map(this.users),
      usersByEmail: new Map(this.usersByEmail),
    };
  }

  restore(snap: {
    users: Map<string, UserRecord>;
    usersByEmail: Map<string, string>;
    todos: Map<string, TodoRecord>;
  }): void {
    this.users.clear();
    for (const [k, v] of snap.users) this.users.set(k, v);
    this.usersByEmail.clear();
    for (const [k, v] of snap.usersByEmail) this.usersByEmail.set(k, v);
    this.todos.clear();
    for (const [k, v] of snap.todos) this.todos.set(k, v);
  }
}

export class PostgresDrizzleClient implements DrizzleDatabaseLike {
  readonly #store: InMemoryPostgresStore;
  readonly #options: PostgresPoolOptions;
  #closed = false;
  #pingCount = 0;

  constructor(store: InMemoryPostgresStore, options: PostgresPoolOptions) {
    this.#store = store;
    this.#options = options;
  }

  get isClosed(): boolean {
    return this.#closed;
  }

  get pingCount(): number {
    return this.#pingCount;
  }

  #assertOpen(): void {
    if (this.#closed) {
      throw new Error("PostgreSQL connection pool is closed.");
    }
    if (this.#options.failSqlWithCredentials) {
      throw new Error(
        `Query failed against ${this.#options.connectionString}: relation "todos" lock timeout`,
      );
    }
  }

  execute(query?: unknown): Promise<unknown> {
    if (typeof query === "string" && query.trim().length === 0) {
      return Promise.reject(new Error("SQL query cannot be empty."));
    }
    this.#assertOpen();
    if (this.#options.failOnPing) {
      return Promise.reject(
        new Error(`ECONNREFUSED connecting to ${this.#options.connectionString}`),
      );
    }
    this.#pingCount += 1;
    return Promise.resolve([{ "?column?": 1 }]);
  }

  async transaction<T>(fn: (tx: PostgresDrizzleClient) => Promise<T>): Promise<T> {
    this.#assertOpen();
    const snap = this.#store.snapshot();
    try {
      return await fn(this);
    } catch (error) {
      this.#store.restore(snap);
      throw error;
    }
  }

  insertUser(input: {
    readonly email: string;
    readonly name: string;
    readonly passwordHash: string;
    readonly role?: "admin" | "user" | undefined;
  }): Promise<UserRecord> {
    this.#assertOpen();
    const email = input.email.toLowerCase();
    if (this.#store.usersByEmail.has(email)) {
      const err = new Error(
        `duplicate key value violates unique constraint "users_email_key"`,
      ) as Error & {
        code?: string;
      };
      err.code = "23505";
      return Promise.reject(err);
    }

    const now = new Date().toISOString();
    const user: UserRecord = Object.freeze({
      createdAt: now,
      email,
      id: randomUUID(),
      name: input.name,
      passwordHash: input.passwordHash,
      role: input.role ?? "user",
      updatedAt: now,
    });
    this.#store.users.set(user.id, user);
    this.#store.usersByEmail.set(email, user.id);
    return Promise.resolve(user);
  }

  findUserByEmail(email: string): Promise<UserRecord | null> {
    this.#assertOpen();
    const id = this.#store.usersByEmail.get(email.toLowerCase());
    if (id === undefined) return Promise.resolve(null);
    return Promise.resolve(this.#store.users.get(id) ?? null);
  }

  findUserById(id: string): Promise<UserRecord | null> {
    this.#assertOpen();
    return Promise.resolve(this.#store.users.get(id) ?? null);
  }

  insertTodo(input: {
    readonly description?: string | undefined;
    readonly dueDate?: string | undefined;
    readonly priority: TodoPriority;
    readonly title: string;
    readonly userId: string;
  }): Promise<TodoRecord> {
    this.#assertOpen();
    if (!this.#store.users.has(input.userId)) {
      const err = new Error(
        `insert or update on table "todos" violates foreign key constraint`,
      ) as Error & {
        code?: string;
      };
      err.code = "23503";
      return Promise.reject(err);
    }
    const now = new Date().toISOString();
    const todo: TodoRecord = Object.freeze({
      completed: false,
      createdAt: now,
      description: input.description ?? null,
      dueDate: input.dueDate ?? null,
      id: randomUUID(),
      priority: input.priority,
      title: input.title,
      updatedAt: now,
      userId: input.userId,
    });
    this.#store.todos.set(todo.id, todo);
    return Promise.resolve(todo);
  }

  findTodoById(id: string): Promise<TodoRecord | null> {
    this.#assertOpen();
    return Promise.resolve(this.#store.todos.get(id) ?? null);
  }

  queryTodos(
    filter: TodoQueryFilter,
  ): Promise<{ readonly items: readonly TodoRecord[]; readonly total: number }> {
    this.#assertOpen();
    let results = [...this.#store.todos.values()].filter((todo) => todo.userId === filter.userId);

    if (filter.completed !== undefined) {
      results = results.filter((todo) => todo.completed === filter.completed);
    }
    if (filter.priority !== undefined) {
      results = results.filter((todo) => todo.priority === filter.priority);
    }
    if (filter.search !== undefined) {
      const needle = filter.search.toLowerCase();
      results = results.filter(
        (todo) =>
          todo.title.toLowerCase().includes(needle) ||
          (todo.description !== null && todo.description.toLowerCase().includes(needle)),
      );
    }

    const dir = filter.sortOrder === "asc" ? 1 : -1;
    results.sort((a, b) => {
      const left = a[filter.sortBy] ?? "";
      const right = b[filter.sortBy] ?? "";
      return left.localeCompare(right) * dir;
    });

    const total = results.length;
    const items = results.slice(filter.offset, filter.offset + filter.limit);
    return Promise.resolve({ items, total });
  }

  updateTodo(
    id: string,
    patch: {
      readonly completed?: boolean | undefined;
      readonly description?: string | null | undefined;
      readonly dueDate?: string | null | undefined;
      readonly priority?: TodoPriority | undefined;
      readonly title?: string | undefined;
    },
  ): Promise<TodoRecord | null> {
    this.#assertOpen();
    const existing = this.#store.todos.get(id);
    if (existing === undefined) {
      return Promise.resolve(null);
    }
    const updated: TodoRecord = Object.freeze({
      ...existing,
      completed: patch.completed !== undefined ? patch.completed : existing.completed,
      description: patch.description !== undefined ? patch.description : existing.description,
      dueDate: patch.dueDate !== undefined ? patch.dueDate : existing.dueDate,
      priority: patch.priority !== undefined ? patch.priority : existing.priority,
      title: patch.title !== undefined ? patch.title : existing.title,
      updatedAt: new Date().toISOString(),
    });
    this.#store.todos.set(id, updated);
    return Promise.resolve(updated);
  }

  deleteTodo(id: string): Promise<boolean> {
    this.#assertOpen();
    return Promise.resolve(this.#store.todos.delete(id));
  }

  close(): Promise<void> {
    this.#closed = true;
    return Promise.resolve();
  }
}

export class PostgresPrismaClient implements PrismaClientLike {
  readonly #drizzle: PostgresDrizzleClient;
  #connected = false;
  readonly #options: PostgresPoolOptions;

  constructor(store: InMemoryPostgresStore, options: PostgresPoolOptions) {
    this.#drizzle = new PostgresDrizzleClient(store, options);
    this.#options = options;
  }

  get isConnected(): boolean {
    return this.#connected;
  }

  $connect(): Promise<void> {
    if (this.#options.failOnConnect) {
      return Promise.reject(
        new Error(`P1001: Can't reach database server at ${this.#options.connectionString}`),
      );
    }
    this.#connected = true;
    return Promise.resolve();
  }

  $disconnect(): Promise<void> {
    this.#connected = false;
    return this.#drizzle.close();
  }

  $queryRawUnsafe(query: string): Promise<unknown> {
    return this.#drizzle.execute(query);
  }

  $transaction<T>(fn: (tx: PostgresDrizzleClient) => Promise<T>): Promise<T> {
    return this.#drizzle.transaction(fn);
  }

  get db(): PostgresDrizzleClient {
    return this.#drizzle;
  }
}

export function createPostgresDrizzleDescriptor(
  options: PostgresPoolOptions,
  store = new InMemoryPostgresStore(),
) {
  return {
    factory: () => {
      if (options.failOnConnect) {
        throw new Error(`ECONNREFUSED connecting to ${options.connectionString}`);
      }
      const db = new PostgresDrizzleClient(store, options);
      return {
        client: {
          end: () => db.close(),
          query: (sql: string) => db.execute(sql),
        },
        close: () => db.close(),
        db,
      };
    },
    store,
  };
}
