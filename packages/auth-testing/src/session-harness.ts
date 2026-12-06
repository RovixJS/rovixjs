import { InMemoryRevocationStore, type AuthStrategy } from "@rovixjs/auth";
import {
  InMemorySessionStore,
  SessionService,
  createSessionStrategy,
  type ActiveSession,
  type CreateSessionInput,
  type SessionPrincipal,
  type SessionServiceOptions,
} from "@rovixjs/auth-session";
import { createFakeClock, type FakeClock } from "@rovixjs/testing";

export interface TestSessionHarnessOptions<TData = Readonly<Record<string, unknown>>> {
  readonly clock?: FakeClock | undefined;
  readonly cookieName?: string | undefined;
  readonly maxLifetimeMs?: number | undefined;
  readonly sessionOptions?: Partial<Omit<SessionServiceOptions<TData>, "store">> | undefined;
  readonly sliding?: boolean | undefined;
  readonly ttlMs?: number | undefined;
}

export interface TestSessionHarness<TData = Readonly<Record<string, unknown>>> {
  readonly clock: FakeClock;
  readonly revocationStore: InMemoryRevocationStore;
  readonly sessions: SessionService<TData>;
  readonly store: InMemorySessionStore<TData>;
  readonly strategy: AuthStrategy<SessionPrincipal<TData>>;
  advanceClockBy(ms: number): number;
  createAuthenticatedCookie(input: CreateSessionInput<TData>): Promise<{
    readonly cookieHeader: Readonly<{ cookie: string }>;
    readonly session: ActiveSession<TData>;
  }>;
  dispose(): void;
}

/**
 * Deterministic Session + Store + Revocation test harness wired to a {@link FakeClock}.
 * Configures `cookie: { secure: false }` for local HTTP injection tests by default.
 */
export function createTestSessionHarness<TData = Readonly<Record<string, unknown>>>(
  options: TestSessionHarnessOptions<TData> = {},
): TestSessionHarness<TData> {
  const clock = options.clock ?? createFakeClock();
  const revocationStore = new InMemoryRevocationStore({
    cleanupIntervalMs: 0,
    clock: () => clock.now(),
  });
  const store = new InMemorySessionStore<TData>({
    cleanupIntervalMs: 0,
    clock: () => clock.now(),
  });

  const sessions = new SessionService<TData>({
    clock: () => clock.now(),
    cookie: { secure: false },
    cookieName: options.cookieName ?? "rvx_session",
    maxLifetimeMs: options.maxLifetimeMs ?? 7 * 24 * 60 * 60 * 1000,
    revocationStore,
    sliding: options.sliding ?? false,
    store,
    ttlMs: options.ttlMs ?? 60 * 60 * 1000,
    ...options.sessionOptions,
  });

  const strategy = createSessionStrategy(sessions);

  return {
    clock,
    revocationStore,
    sessions,
    store,
    strategy,
    advanceClockBy(ms: number): number {
      return clock.advanceBy(ms);
    },
    async createAuthenticatedCookie(input: CreateSessionInput<TData>) {
      const session = await sessions.createSession(input);
      return {
        cookieHeader: Object.freeze({
          cookie: `${sessions.cookieName}=${encodeURIComponent(session.sessionId)}`,
        }),
        session,
      };
    },
    dispose(): void {
      store.dispose();
      revocationStore.dispose();
    },
  };
}
