import * as nodeCrypto from "node:crypto";
import { createRequire } from "node:module";

import { AuthConfigurationError } from "./errors.js";

export type PasswordHashAlgorithm = "argon2id" | "scrypt";

export interface Argon2Params {
  readonly hashLength?: number | undefined;
  readonly memoryCost?: number | undefined;
  readonly parallelism?: number | undefined;
  readonly saltLength?: number | undefined;
  readonly timeCost?: number | undefined;
}

export interface ScryptParams {
  readonly blockSize?: number | undefined;
  readonly cost?: number | undefined;
  readonly keyLength?: number | undefined;
  readonly maxmem?: number | undefined;
  readonly parallelism?: number | undefined;
  readonly saltLength?: number | undefined;
}

export interface Argon2Driver {
  hash(
    password: string,
    options: {
      readonly hashLength: number;
      readonly memoryCost: number;
      readonly parallelism: number;
      readonly saltLength: number;
      readonly timeCost: number;
    },
  ): Promise<string>;
  verify(hash: string, password: string): Promise<boolean>;
}

export interface PasswordHasherOptions {
  readonly algorithm?: PasswordHashAlgorithm | undefined;
  readonly allowedVerificationAlgorithms?: readonly PasswordHashAlgorithm[] | undefined;
  readonly argon2?: Argon2Params | undefined;
  readonly argon2Driver?: Argon2Driver | undefined;
  readonly maxPasswordLength?: number | undefined;
  readonly scrypt?: ScryptParams | undefined;
}

export interface ParsedPhcHash {
  readonly algorithm: PasswordHashAlgorithm;
  readonly hash: Buffer;
  readonly params: Readonly<Record<string, number>>;
  readonly salt: Buffer;
  readonly version?: number | undefined;
}

export interface PasswordHasher {
  readonly algorithm: PasswordHashAlgorithm;
  hash(password: string): Promise<string>;
  needsRehash(storedHash: string): boolean;
  verify(password: string, storedHash: string): Promise<boolean>;
}

export const DEFAULT_ARGON2_PARAMS = Object.freeze({
  hashLength: 32,
  memoryCost: 19_456, // 19 MiB (OWASP minimum recommendation for Argon2id)
  parallelism: 1,
  saltLength: 16,
  timeCost: 2,
});

export const DEFAULT_SCRYPT_PARAMS = Object.freeze({
  blockSize: 8,
  cost: 32_768, // 2^15
  keyLength: 64,
  parallelism: 1,
  saltLength: 16,
});

const MIN_ARGON2_MEMORY_COST = 4096;
const MAX_ARGON2_MEMORY_COST = 1_048_576; // 1 GiB upper verification bound
const MIN_ARGON2_TIME_COST = 1;
const MAX_ARGON2_TIME_COST = 64;
const MIN_ARGON2_PARALLELISM = 1;
const MAX_ARGON2_PARALLELISM = 16;
const MIN_HASH_LENGTH = 16;
const MAX_HASH_LENGTH = 128;
const MIN_SALT_LENGTH = 16;
const MAX_SALT_LENGTH = 64;

const MIN_SCRYPT_COST = 16_384; // 2^14
const MAX_SCRYPT_COST = 1_048_576; // 2^20
const MIN_SCRYPT_BLOCK_SIZE = 8;
const MAX_SCRYPT_BLOCK_SIZE = 32;
const MIN_SCRYPT_KEY_LENGTH = 32;
const DEFAULT_MAX_PASSWORD_LENGTH = 4096;

interface ResolvedArgon2Params {
  readonly hashLength: number;
  readonly memoryCost: number;
  readonly parallelism: number;
  readonly saltLength: number;
  readonly timeCost: number;
}

interface ResolvedScryptParams {
  readonly blockSize: number;
  readonly cost: number;
  readonly keyLength: number;
  readonly maxmem: number;
  readonly parallelism: number;
  readonly saltLength: number;
}

function assertPositiveInt(name: string, value: number, min: number, max: number): number {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new AuthConfigurationError(
      "ROVIX_AUTH_INVALID_HASH_CONFIG",
      `Password hashing option "${name}" must be an integer between ${String(min)} and ${String(max)}.`,
    );
  }
  return value;
}

function isPowerOfTwo(value: number): boolean {
  return value > 0 && (value & (value - 1)) === 0;
}

function resolveArgon2Params(input: Argon2Params = {}): ResolvedArgon2Params {
  return Object.freeze({
    hashLength: assertPositiveInt(
      "argon2.hashLength",
      input.hashLength ?? DEFAULT_ARGON2_PARAMS.hashLength,
      MIN_HASH_LENGTH,
      MAX_HASH_LENGTH,
    ),
    memoryCost: assertPositiveInt(
      "argon2.memoryCost",
      input.memoryCost ?? DEFAULT_ARGON2_PARAMS.memoryCost,
      MIN_ARGON2_MEMORY_COST,
      MAX_ARGON2_MEMORY_COST,
    ),
    parallelism: assertPositiveInt(
      "argon2.parallelism",
      input.parallelism ?? DEFAULT_ARGON2_PARAMS.parallelism,
      MIN_ARGON2_PARALLELISM,
      MAX_ARGON2_PARALLELISM,
    ),
    saltLength: assertPositiveInt(
      "argon2.saltLength",
      input.saltLength ?? DEFAULT_ARGON2_PARAMS.saltLength,
      MIN_SALT_LENGTH,
      MAX_SALT_LENGTH,
    ),
    timeCost: assertPositiveInt(
      "argon2.timeCost",
      input.timeCost ?? DEFAULT_ARGON2_PARAMS.timeCost,
      MIN_ARGON2_TIME_COST,
      MAX_ARGON2_TIME_COST,
    ),
  });
}

function resolveScryptParams(input: ScryptParams = {}): ResolvedScryptParams {
  const cost = assertPositiveInt(
    "scrypt.cost",
    input.cost ?? DEFAULT_SCRYPT_PARAMS.cost,
    MIN_SCRYPT_COST,
    MAX_SCRYPT_COST,
  );
  if (!isPowerOfTwo(cost)) {
    throw new AuthConfigurationError(
      "ROVIX_AUTH_INVALID_HASH_CONFIG",
      'Password hashing option "scrypt.cost" must be a power of 2.',
    );
  }
  const blockSize = assertPositiveInt(
    "scrypt.blockSize",
    input.blockSize ?? DEFAULT_SCRYPT_PARAMS.blockSize,
    MIN_SCRYPT_BLOCK_SIZE,
    MAX_SCRYPT_BLOCK_SIZE,
  );
  const parallelism = assertPositiveInt(
    "scrypt.parallelism",
    input.parallelism ?? DEFAULT_SCRYPT_PARAMS.parallelism,
    1,
    16,
  );
  const keyLength = assertPositiveInt(
    "scrypt.keyLength",
    input.keyLength ?? DEFAULT_SCRYPT_PARAMS.keyLength,
    MIN_SCRYPT_KEY_LENGTH,
    MAX_HASH_LENGTH,
  );
  const saltLength = assertPositiveInt(
    "scrypt.saltLength",
    input.saltLength ?? DEFAULT_SCRYPT_PARAMS.saltLength,
    MIN_SALT_LENGTH,
    MAX_SALT_LENGTH,
  );

  // OpenSSL requires maxmem > 128 * N * r * p
  const minRequiredMaxmem = 128 * cost * blockSize * parallelism + 1024 * 1024;
  const maxmem = input.maxmem ?? Math.max(64 * 1024 * 1024, minRequiredMaxmem);
  if (!Number.isInteger(maxmem) || maxmem < minRequiredMaxmem) {
    throw new AuthConfigurationError(
      "ROVIX_AUTH_INVALID_HASH_CONFIG",
      `Password hashing option "scrypt.maxmem" must be at least ${String(minRequiredMaxmem)} bytes for the configured cost.`,
    );
  }

  return Object.freeze({ blockSize, cost, keyLength, maxmem, parallelism, saltLength });
}

function toUnpaddedBase64(buf: Buffer): string {
  return buf.toString("base64").replace(/=+$/g, "");
}

function fromUnpaddedBase64(str: string): Buffer | undefined {
  if (str.length === 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(str)) {
    return undefined;
  }
  return Buffer.from(str, "base64");
}

function runNativeArgon2(
  password: string,
  salt: Buffer,
  params: {
    readonly memoryCost: number;
    readonly parallelism: number;
    readonly tagLength: number;
    readonly timeCost: number;
  },
): Promise<Buffer> {
  return new Promise((resolvePromise, rejectPromise) => {
    nodeCrypto.argon2(
      "argon2id",
      {
        memory: params.memoryCost,
        message: Buffer.from(password, "utf8"),
        nonce: salt,
        parallelism: params.parallelism,
        passes: params.timeCost,
        tagLength: params.tagLength,
      },
      (err, derivedKey) => {
        if (err !== null) {
          rejectPromise(err);
          return;
        }
        resolvePromise(derivedKey);
      },
    );
  });
}

function runNativeScrypt(
  password: string,
  salt: Buffer,
  params: {
    readonly blockSize: number;
    readonly cost: number;
    readonly keyLength: number;
    readonly maxmem: number;
    readonly parallelism: number;
  },
): Promise<Buffer> {
  return new Promise((resolvePromise, rejectPromise) => {
    nodeCrypto.scrypt(
      Buffer.from(password, "utf8"),
      salt,
      params.keyLength,
      {
        N: params.cost,
        maxmem: params.maxmem,
        p: params.parallelism,
        r: params.blockSize,
      },
      (err, derivedKey) => {
        if (err !== null) {
          rejectPromise(err);
          return;
        }
        resolvePromise(derivedKey);
      },
    );
  });
}

export function isNativeArgon2Supported(): boolean {
  return typeof (nodeCrypto as { argon2?: unknown }).argon2 === "function";
}

function detectOptionalArgon2Peer(): "argon2" | "@node-rs/argon2" | undefined {
  const req = createRequire(import.meta.url);
  for (const pkg of ["@node-rs/argon2", "argon2"] as const) {
    try {
      req.resolve(pkg);
      return pkg;
    } catch {
      // Optional peer not installed
    }
  }
  return undefined;
}

function createNativeArgon2Driver(): Argon2Driver {
  return {
    async hash(password, opts) {
      const salt = nodeCrypto.randomBytes(opts.saltLength);
      const derived = await runNativeArgon2(password, salt, {
        memoryCost: opts.memoryCost,
        parallelism: opts.parallelism,
        tagLength: opts.hashLength,
        timeCost: opts.timeCost,
      });
      return `$argon2id$v=19$m=${String(opts.memoryCost)},t=${String(opts.timeCost)},p=${String(opts.parallelism)}$${toUnpaddedBase64(salt)}$${toUnpaddedBase64(derived)}`;
    },
    async verify(storedHash, password) {
      const parsed = parsePhcHash(storedHash);
      if (parsed === undefined || parsed.algorithm !== "argon2id") {
        return false;
      }
      if (parsed.version !== undefined && parsed.version !== 19) {
        return false;
      }
      const m = parsed.params["m"];
      const t = parsed.params["t"];
      const p = parsed.params["p"];
      if (
        m === undefined ||
        t === undefined ||
        p === undefined ||
        m < 8 ||
        m > MAX_ARGON2_MEMORY_COST ||
        t < 1 ||
        t > MAX_ARGON2_TIME_COST ||
        p < 1 ||
        p > MAX_ARGON2_PARALLELISM ||
        parsed.salt.byteLength < 8 ||
        parsed.hash.byteLength < MIN_HASH_LENGTH ||
        parsed.hash.byteLength > MAX_HASH_LENGTH
      ) {
        return false;
      }
      const derived = await runNativeArgon2(password, parsed.salt, {
        memoryCost: m,
        parallelism: p,
        tagLength: parsed.hash.byteLength,
        timeCost: t,
      });
      if (derived.byteLength !== parsed.hash.byteLength) {
        return false;
      }
      return nodeCrypto.timingSafeEqual(derived, parsed.hash);
    },
  };
}

function dynamicImportPeer(specifier: string): Promise<unknown> {
  return import(specifier);
}

function createPeerArgon2Driver(pkg: "@node-rs/argon2" | "argon2"): Argon2Driver {
  return {
    async hash(password, opts) {
      if (pkg === "@node-rs/argon2") {
        const mod = (await dynamicImportPeer(pkg)) as {
          hash(
            pw: string,
            options?: {
              algorithm?: number;
              memoryCost?: number;
              outputLen?: number;
              parallelism?: number;
              timeCost?: number;
            },
          ): Promise<string>;
        };
        // Algorithm.Argon2id === 2 in @node-rs/argon2
        return mod.hash(password, {
          algorithm: 2,
          memoryCost: opts.memoryCost,
          outputLen: opts.hashLength,
          parallelism: opts.parallelism,
          timeCost: opts.timeCost,
        });
      }

      const mod = (await dynamicImportPeer(pkg)) as {
        argon2id: number;
        hash(
          pw: string,
          options?: {
            hashLength?: number;
            memoryCost?: number;
            parallelism?: number;
            saltLength?: number;
            timeCost?: number;
            type?: number;
          },
        ): Promise<string>;
      };
      return mod.hash(password, {
        hashLength: opts.hashLength,
        memoryCost: opts.memoryCost,
        parallelism: opts.parallelism,
        saltLength: opts.saltLength,
        timeCost: opts.timeCost,
        type: mod.argon2id,
      });
    },
    async verify(storedHash, password) {
      if (pkg === "@node-rs/argon2") {
        const mod = (await dynamicImportPeer(pkg)) as {
          verify(hash: string, pw: string): Promise<boolean>;
        };
        return mod.verify(storedHash, password);
      }

      const mod = (await dynamicImportPeer(pkg)) as {
        verify(hash: string, pw: string): Promise<boolean>;
      };
      return mod.verify(storedHash, password);
    },
  };
}

function resolveArgon2Driver(explicitDriver?: Argon2Driver): Argon2Driver | undefined {
  if (explicitDriver !== undefined) {
    return explicitDriver;
  }
  if (isNativeArgon2Supported()) {
    return createNativeArgon2Driver();
  }
  const peer = detectOptionalArgon2Peer();
  if (peer !== undefined) {
    return createPeerArgon2Driver(peer);
  }
  return undefined;
}

/**
 * Parse a PHC-formatted `$argon2id$...` or `$scrypt$...` password hash string.
 * Returns `undefined` for malformed or unsupported hash strings.
 */
export function parsePhcHash(storedHash: string): ParsedPhcHash | undefined {
  if (typeof storedHash !== "string" || !storedHash.startsWith("$")) {
    return undefined;
  }

  const parts = storedHash.split("$");
  // Format: "" | alg | (v=19)? | params | salt | hash
  if (parts.length !== 5 && parts.length !== 6) {
    return undefined;
  }

  const algRaw = parts[1];
  if (algRaw !== "argon2id" && algRaw !== "scrypt") {
    return undefined;
  }

  let version: number | undefined;
  let paramSegment: string | undefined;
  let saltSegment: string | undefined;
  let hashSegment: string | undefined;

  if (parts.length === 6) {
    const versionSegment = parts[2];
    if (versionSegment === undefined || !versionSegment.startsWith("v=")) {
      return undefined;
    }
    const parsedVersion = Number(versionSegment.slice(2));
    if (!Number.isInteger(parsedVersion) || parsedVersion <= 0) {
      return undefined;
    }
    version = parsedVersion;
    paramSegment = parts[3];
    saltSegment = parts[4];
    hashSegment = parts[5];
  } else {
    paramSegment = parts[2];
    saltSegment = parts[3];
    hashSegment = parts[4];
  }

  if (paramSegment === undefined || saltSegment === undefined || hashSegment === undefined) {
    return undefined;
  }

  const params = Object.create(null) as Record<string, number>;
  for (const pair of paramSegment.split(",")) {
    const eqIdx = pair.indexOf("=");
    if (eqIdx <= 0) {
      return undefined;
    }
    const k = pair.slice(0, eqIdx);
    const v = Number(pair.slice(eqIdx + 1));
    if (
      k === "__proto__" ||
      k === "constructor" ||
      k === "prototype" ||
      !Number.isInteger(v) ||
      v < 0
    ) {
      return undefined;
    }
    params[k] = v;
  }

  const salt = fromUnpaddedBase64(saltSegment);
  const hash = fromUnpaddedBase64(hashSegment);
  if (salt === undefined || hash === undefined) {
    return undefined;
  }

  return Object.freeze({
    algorithm: algRaw,
    hash,
    params: Object.freeze(params),
    salt,
    ...(version !== undefined ? { version } : {}),
  });
}

/**
 * Stateful password hashing service compatible with RovixJS constructor DI.
 * Defaults to Argon2id and never silently downgrades to a weaker algorithm.
 */
export class PasswordHasherService implements PasswordHasher {
  readonly algorithm: PasswordHashAlgorithm;
  readonly #allowedVerificationAlgorithms: ReadonlySet<PasswordHashAlgorithm>;
  readonly #argon2Driver: Argon2Driver | undefined;
  readonly #argon2Params: ResolvedArgon2Params;
  readonly #maxPasswordLength: number;
  readonly #scryptParams: ResolvedScryptParams;

  constructor(options: PasswordHasherOptions = {}) {
    const rawAlgorithm: unknown = options.algorithm ?? "argon2id";
    if (rawAlgorithm !== "argon2id" && rawAlgorithm !== "scrypt") {
      throw new AuthConfigurationError(
        "ROVIX_AUTH_INVALID_HASH_CONFIG",
        `Unsupported password hashing algorithm "${String(rawAlgorithm)}". Expected "argon2id" or "scrypt".`,
      );
    }
    const algorithm: PasswordHashAlgorithm = rawAlgorithm;

    this.algorithm = algorithm;
    this.#argon2Params = resolveArgon2Params(options.argon2);
    this.#scryptParams = resolveScryptParams(options.scrypt);
    this.#maxPasswordLength = assertPositiveInt(
      "maxPasswordLength",
      options.maxPasswordLength ?? DEFAULT_MAX_PASSWORD_LENGTH,
      64,
      16_384,
    );

    const allowed = options.allowedVerificationAlgorithms ?? [algorithm];
    this.#allowedVerificationAlgorithms = new Set(allowed);

    this.#argon2Driver = resolveArgon2Driver(options.argon2Driver);
    if (this.algorithm === "argon2id" && this.#argon2Driver === undefined) {
      throw new AuthConfigurationError(
        "ROVIX_AUTH_ARGON2_UNAVAILABLE",
        'Argon2id requires Node.js >= 24.7.0 (native crypto.argon2), an optional "@node-rs/argon2" / "argon2" peer package, or an explicit argon2Driver. RovixJS will not silently downgrade to a weaker algorithm; pass { algorithm: "scrypt" } explicitly if scrypt is intended.',
      );
    }
  }

  async hash(password: string): Promise<string> {
    if (typeof password !== "string" || password.length === 0) {
      throw new AuthConfigurationError(
        "ROVIX_AUTH_INVALID_PASSWORD_INPUT",
        "Password to hash must be a non-empty string.",
      );
    }
    if (Buffer.byteLength(password, "utf8") > this.#maxPasswordLength) {
      throw new AuthConfigurationError(
        "ROVIX_AUTH_PASSWORD_TOO_LONG",
        `Password exceeds maximum length of ${String(this.#maxPasswordLength)} bytes.`,
      );
    }

    if (this.algorithm === "argon2id") {
      if (this.#argon2Driver === undefined) {
        throw new AuthConfigurationError(
          "ROVIX_AUTH_ARGON2_UNAVAILABLE",
          "Argon2id driver is not available.",
        );
      }
      return this.#argon2Driver.hash(password, this.#argon2Params);
    }

    const salt = nodeCrypto.randomBytes(this.#scryptParams.saltLength);
    const derived = await runNativeScrypt(password, salt, this.#scryptParams);
    const log2N = Math.round(Math.log2(this.#scryptParams.cost));
    return `$scrypt$ln=${String(log2N)},r=${String(this.#scryptParams.blockSize)},p=${String(this.#scryptParams.parallelism)}$${toUnpaddedBase64(salt)}$${toUnpaddedBase64(derived)}`;
  }

  async verify(password: string, storedHash: string): Promise<boolean> {
    if (
      typeof password !== "string" ||
      password.length === 0 ||
      Buffer.byteLength(password, "utf8") > this.#maxPasswordLength ||
      typeof storedHash !== "string" ||
      storedHash.length === 0
    ) {
      return false;
    }

    const parsed = parsePhcHash(storedHash);
    if (parsed === undefined) {
      return false;
    }

    if (!this.#allowedVerificationAlgorithms.has(parsed.algorithm)) {
      return false;
    }

    if (parsed.algorithm === "argon2id") {
      if (this.#argon2Driver === undefined) {
        throw new AuthConfigurationError(
          "ROVIX_AUTH_ARGON2_UNAVAILABLE",
          "Cannot verify Argon2id hash because no Argon2id backend is available.",
        );
      }
      try {
        return await this.#argon2Driver.verify(storedHash, password);
      } catch {
        return false;
      }
    }

    const ln = parsed.params["ln"];
    const r = parsed.params["r"];
    const p = parsed.params["p"];
    if (
      ln === undefined ||
      r === undefined ||
      p === undefined ||
      ln < 10 ||
      ln > 20 ||
      r < 1 ||
      r > MAX_SCRYPT_BLOCK_SIZE ||
      p < 1 ||
      p > 16 ||
      parsed.salt.byteLength < 8 ||
      parsed.hash.byteLength < MIN_HASH_LENGTH ||
      parsed.hash.byteLength > MAX_HASH_LENGTH
    ) {
      return false;
    }

    const cost = 2 ** ln;
    const requiredMaxmem = 128 * cost * r * p + 1024 * 1024;
    if (requiredMaxmem > 512 * 1024 * 1024) {
      return false;
    }

    try {
      const derived = await runNativeScrypt(password, parsed.salt, {
        blockSize: r,
        cost,
        keyLength: parsed.hash.byteLength,
        maxmem: Math.max(this.#scryptParams.maxmem, requiredMaxmem),
        parallelism: p,
      });
      if (derived.byteLength !== parsed.hash.byteLength) {
        return false;
      }
      return nodeCrypto.timingSafeEqual(derived, parsed.hash);
    } catch {
      return false;
    }
  }

  needsRehash(storedHash: string): boolean {
    const parsed = parsePhcHash(storedHash);
    if (parsed === undefined) {
      return true;
    }
    if (parsed.algorithm !== this.algorithm) {
      return true;
    }

    if (parsed.algorithm === "argon2id") {
      if (parsed.version !== 19) {
        return true;
      }
      const m = parsed.params["m"] ?? 0;
      const t = parsed.params["t"] ?? 0;
      const p = parsed.params["p"] ?? 0;
      return (
        m < this.#argon2Params.memoryCost ||
        t < this.#argon2Params.timeCost ||
        p < this.#argon2Params.parallelism ||
        parsed.hash.byteLength < this.#argon2Params.hashLength ||
        parsed.salt.byteLength < this.#argon2Params.saltLength
      );
    }

    const ln = parsed.params["ln"] ?? 0;
    const r = parsed.params["r"] ?? 0;
    const p = parsed.params["p"] ?? 0;
    const cost = 2 ** ln;
    return (
      cost < this.#scryptParams.cost ||
      r < this.#scryptParams.blockSize ||
      p < this.#scryptParams.parallelism ||
      parsed.hash.byteLength < this.#scryptParams.keyLength ||
      parsed.salt.byteLength < this.#scryptParams.saltLength
    );
  }
}

/**
 * Create a functional {@link PasswordHasher} instance with validated options.
 */
export function createPasswordHasher(options?: PasswordHasherOptions): PasswordHasher {
  return new PasswordHasherService(options);
}

export async function hashPassword(
  password: string,
  options?: PasswordHasherOptions,
): Promise<string> {
  return createPasswordHasher(options).hash(password);
}

export async function verifyPassword(
  password: string,
  storedHash: string,
  options?: PasswordHasherOptions,
): Promise<boolean> {
  return createPasswordHasher(options).verify(password, storedHash);
}

export function needsPasswordRehash(storedHash: string, options?: PasswordHasherOptions): boolean {
  return createPasswordHasher(options).needsRehash(storedHash);
}
