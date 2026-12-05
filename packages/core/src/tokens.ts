export const tokenBrand = Symbol.for("rovix.token");

export interface Token<T = unknown> {
  readonly [tokenBrand]: true;
  readonly description: string;
  readonly __type?: T;
  toString(): string;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type ClassConstructor<T = unknown> = new (...arguments_: any[]) => T;

export type ProviderToken<T = unknown> = Token<T> | ClassConstructor<T> | string | symbol;

export function createToken<T>(description: string): Token<T> {
  if (typeof description !== "string" || description.trim().length === 0) {
    throw new TypeError("Token description must be a non-empty string.");
  }

  return Object.freeze({
    [tokenBrand]: true as const,
    description,
    toString(): string {
      return `Token(${description})`;
    },
  });
}

export function isToken(value: unknown): value is Token {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as Record<symbol, unknown>)[tokenBrand] === true
  );
}

export function tokenName(token: ProviderToken): string {
  if (typeof token === "string") {
    return token;
  }

  if (typeof token === "symbol") {
    return token.description === undefined ? "Symbol()" : `Symbol(${token.description})`;
  }

  if (typeof token === "function") {
    return token.name || "<anonymous class>";
  }

  if (isToken(token)) {
    return token.description;
  }

  return String(token);
}
