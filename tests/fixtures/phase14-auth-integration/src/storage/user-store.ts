import { randomUUID } from "node:crypto";

import { createToken } from "@rovixjs/core";

export interface UserRecord {
  readonly createdAt: string;
  readonly email: string;
  readonly id: string;
  readonly name: string;
  readonly passwordHash: string;
  readonly permissions: readonly string[];
  readonly roles: readonly string[];
}

export interface CreateUserInput {
  readonly email: string;
  readonly name: string;
  readonly passwordHash: string;
  readonly permissions?: readonly string[] | undefined;
  readonly roles?: readonly string[] | undefined;
}

/**
 * Database-independent user repository contract.
 * Implement with Drizzle, Prisma, Mongoose, or raw SQL in production.
 */
export interface UserRepository {
  create(input: CreateUserInput): Promise<UserRecord>;
  findByEmail(email: string): Promise<UserRecord | undefined>;
  findById(id: string): Promise<UserRecord | undefined>;
  listAll(): Promise<readonly UserRecord[]>;
  updatePasswordHash(id: string, passwordHash: string): Promise<void>;
}

export const USER_REPOSITORY_TOKEN = createToken<UserRepository>("UserRepository");

/**
 * In-memory UserRepository strictly for isolated testing and local demo fixtures.
 * Not for production use.
 */
export class InMemoryUserRepository implements UserRepository {
  readonly #byId = new Map<string, UserRecord>();
  readonly #idByEmail = new Map<string, string>();

  create(input: CreateUserInput): Promise<UserRecord> {
    const normalizedEmail = input.email.trim().toLowerCase();
    const id = randomUUID();
    const record: UserRecord = Object.freeze({
      createdAt: new Date().toISOString(),
      email: normalizedEmail,
      id,
      name: input.name.trim(),
      passwordHash: input.passwordHash,
      permissions: Object.freeze([...(input.permissions ?? [])]),
      roles: Object.freeze([...(input.roles ?? ["member"])]),
    });
    this.#byId.set(id, record);
    this.#idByEmail.set(normalizedEmail, id);
    return Promise.resolve(record);
  }

  findByEmail(email: string): Promise<UserRecord | undefined> {
    const id = this.#idByEmail.get(email.trim().toLowerCase());
    return Promise.resolve(id !== undefined ? this.#byId.get(id) : undefined);
  }

  findById(id: string): Promise<UserRecord | undefined> {
    return Promise.resolve(this.#byId.get(id));
  }

  listAll(): Promise<readonly UserRecord[]> {
    return Promise.resolve(Object.freeze([...this.#byId.values()]));
  }

  updatePasswordHash(id: string, passwordHash: string): Promise<void> {
    const existing = this.#byId.get(id);
    if (existing !== undefined) {
      this.#byId.set(id, Object.freeze({ ...existing, passwordHash }));
    }
    return Promise.resolve();
  }
}
