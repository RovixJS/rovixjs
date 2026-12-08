import { KeyObject, randomUUID } from "node:crypto";

import {
  AuthConfigurationError,
  type AuthClaims,
  type AuthPrincipal,
  type RevocationStore,
} from "@rovixjs/auth";
import {
  SignJWT,
  decodeProtectedHeader,
  errors as joseErrors,
  jwtVerify,
  type CryptoKey,
  type JWK,
  type JWTPayload,
} from "jose";

import { JwtVerificationError } from "./errors.js";

export const ALLOWED_JWT_ALGORITHMS = Object.freeze([
  "HS256",
  "HS384",
  "HS512",
  "RS256",
  "RS384",
  "RS512",
  "PS256",
  "PS384",
  "PS512",
  "ES256",
  "ES384",
  "ES512",
  "EdDSA",
] as const);

export type JwtAlgorithm = (typeof ALLOWED_JWT_ALGORITHMS)[number];

const ALLOWED_ALGORITHM_SET = new Set<string>(ALLOWED_JWT_ALGORITHMS);
const HMAC_ALGORITHMS = new Set<JwtAlgorithm>(["HS256", "HS384", "HS512"]);
const RSA_ALGORITHMS = new Set<JwtAlgorithm>([
  "RS256",
  "RS384",
  "RS512",
  "PS256",
  "PS384",
  "PS512",
]);
const EC_ALGORITHMS = new Set<JwtAlgorithm>(["ES256", "ES384", "ES512"]);

const MIN_HMAC_SECRET_BYTES: Readonly<Record<"HS256" | "HS384" | "HS512", number>> = {
  HS256: 32,
  HS384: 48,
  HS512: 64,
};

const RESERVED_JWT_CLAIMS = new Set([
  "aud",
  "exp",
  "iat",
  "iss",
  "jti",
  "nbf",
  "sub",
  "roles",
  "permissions",
  "sid",
  "tid",
]);

export type JwtKeyInput = string | Uint8Array | KeyObject | CryptoKey | JWK;

export interface JwtSigningKeyConfig {
  readonly algorithm?: JwtAlgorithm | undefined;
  readonly key: JwtKeyInput;
  readonly kid?: string | undefined;
}

export interface JwtVerificationKeyEntry {
  readonly algorithms?: readonly JwtAlgorithm[] | undefined;
  readonly key: JwtKeyInput;
}

export type JwtKeyResolver = (
  kid: string | undefined,
  algorithm: JwtAlgorithm,
) =>
  | Promise<JwtKeyInput | JwtVerificationKeyEntry | undefined>
  | JwtKeyInput
  | JwtVerificationKeyEntry
  | undefined;

export interface JwtAuthOptions {
  readonly algorithm?: JwtAlgorithm | undefined;
  readonly algorithms?: readonly JwtAlgorithm[] | undefined;
  readonly audience?: string | readonly string[] | undefined;
  readonly clock?: (() => number) | undefined;
  readonly clockTolerance?: number | undefined;
  readonly expiresIn?: string | number | undefined;
  readonly includeJti?: boolean | undefined;
  readonly issuer?: string | undefined;
  readonly keyResolver?: JwtKeyResolver | undefined;
  readonly maxTokenAge?: string | number | undefined;
  readonly maxTokenLength?: number | undefined;
  readonly notBefore?: string | number | undefined;
  readonly privateKey?: JwtKeyInput | undefined;
  readonly publicKey?: JwtKeyInput | undefined;
  readonly revocationStore?: RevocationStore | undefined;
  readonly secret?: string | Uint8Array | undefined;
  readonly signingKey?: JwtSigningKeyConfig | undefined;
  readonly typ?: string | undefined;
  readonly verificationKeys?:
    Readonly<Record<string, JwtKeyInput | JwtVerificationKeyEntry>> | undefined;
}

export interface SignAccessTokenInput<TCustomClaims extends AuthClaims = AuthClaims> {
  readonly audience?: string | readonly string[] | undefined;
  readonly claims?: TCustomClaims | undefined;
  readonly expiresIn?: string | number | undefined;
  readonly issuer?: string | undefined;
  readonly jti?: string | false | undefined;
  readonly kid?: string | undefined;
  readonly notBefore?: string | number | undefined;
  readonly permissions?: readonly string[] | undefined;
  readonly roles?: readonly string[] | undefined;
  readonly sessionId?: string | undefined;
  readonly subject: string;
  readonly tenantId?: string | undefined;
}

export interface IssuedAccessToken {
  readonly expiresAt: number | undefined;
  readonly issuedAt: number;
  readonly jti: string | undefined;
  readonly token: string;
}

export interface JwtPrincipal<
  TCustomClaims extends AuthClaims = AuthClaims,
> extends AuthPrincipal<TCustomClaims> {
  readonly authMethod: "jwt";
}

export interface VerifiedJwtResult<TCustomClaims extends AuthClaims = AuthClaims> {
  readonly header: Readonly<Record<string, unknown>>;
  readonly payload: JWTPayload & TCustomClaims;
  readonly principal: JwtPrincipal<TCustomClaims>;
}

interface NormalizedKeyEntry {
  readonly algorithms: readonly JwtAlgorithm[] | undefined;
  readonly key: Uint8Array | KeyObject | CryptoKey | JWK;
  readonly kind: "ec" | "okp" | "rsa" | "secret";
}

function isJwk(value: unknown): value is JWK {
  return (
    typeof value === "object" && value !== null && "kty" in value && typeof value.kty === "string"
  );
}

function isCryptoKey(value: unknown): value is CryptoKey {
  return (
    typeof value === "object" &&
    value !== null &&
    "type" in value &&
    "algorithm" in value &&
    typeof (value as CryptoKey).type === "string"
  );
}

function detectKeyKind(rawKey: JwtKeyInput): {
  readonly key: Uint8Array | KeyObject | CryptoKey | JWK;
  readonly kind: "ec" | "okp" | "rsa" | "secret";
  readonly byteLength?: number | undefined;
} {
  if (typeof rawKey === "string") {
    const bytes = new TextEncoder().encode(rawKey);
    return { byteLength: bytes.byteLength, key: bytes, kind: "secret" };
  }
  if (rawKey instanceof Uint8Array) {
    return { byteLength: rawKey.byteLength, key: rawKey, kind: "secret" };
  }
  if (rawKey instanceof KeyObject) {
    if (rawKey.type === "secret") {
      return { byteLength: rawKey.symmetricKeySize, key: rawKey, kind: "secret" };
    }
    const keyType = rawKey.asymmetricKeyType;
    if (keyType === "rsa" || keyType === "rsa-pss") {
      return { key: rawKey, kind: "rsa" };
    }
    if (keyType === "ec") {
      return { key: rawKey, kind: "ec" };
    }
    if (keyType === "ed25519" || keyType === "ed448") {
      return { key: rawKey, kind: "okp" };
    }
    throw new AuthConfigurationError(
      "ROVIX_AUTH_JWT_UNSUPPORTED_KEY",
      `Unsupported asymmetric KeyObject type "${String(keyType)}".`,
    );
  }
  if (isCryptoKey(rawKey)) {
    const algName = (rawKey.algorithm as { name?: string }).name ?? "";
    if (algName === "HMAC") {
      const lengthBits = (rawKey.algorithm as { length?: number }).length;
      return {
        byteLength: lengthBits !== undefined ? Math.floor(lengthBits / 8) : undefined,
        key: rawKey,
        kind: "secret",
      };
    }
    if (algName.startsWith("RSA")) {
      return { key: rawKey, kind: "rsa" };
    }
    if (algName === "ECDSA") {
      return { key: rawKey, kind: "ec" };
    }
    if (algName === "Ed25519" || algName === "Ed448") {
      return { key: rawKey, kind: "okp" };
    }
    throw new AuthConfigurationError(
      "ROVIX_AUTH_JWT_UNSUPPORTED_KEY",
      `Unsupported CryptoKey algorithm "${algName}".`,
    );
  }
  if (isJwk(rawKey)) {
    if (rawKey.kty === "oct") {
      const k = (rawKey as { k?: string }).k;
      const byteLength = typeof k === "string" ? Buffer.from(k, "base64url").byteLength : undefined;
      return { byteLength, key: rawKey, kind: "secret" };
    }
    if (rawKey.kty === "RSA") {
      return { key: rawKey, kind: "rsa" };
    }
    if (rawKey.kty === "EC") {
      return { key: rawKey, kind: "ec" };
    }
    if (rawKey.kty === "OKP") {
      return { key: rawKey, kind: "okp" };
    }
    throw new AuthConfigurationError(
      "ROVIX_AUTH_JWT_UNSUPPORTED_KEY",
      `Unsupported JWK key type "${String(rawKey.kty)}".`,
    );
  }

  throw new AuthConfigurationError("ROVIX_AUTH_JWT_INVALID_KEY", "Invalid JWT key provided.");
}

function assertAlgorithmAllowed(alg: unknown): JwtAlgorithm {
  if (typeof alg !== "string" || !ALLOWED_ALGORITHM_SET.has(alg)) {
    throw new AuthConfigurationError(
      "ROVIX_AUTH_JWT_INVALID_ALGORITHM",
      `Unsupported or disallowed JWT algorithm "${String(alg)}".`,
    );
  }
  return alg as JwtAlgorithm;
}

function isKeyCompatibleWithAlgorithm(
  kind: "ec" | "okp" | "rsa" | "secret",
  alg: JwtAlgorithm,
): boolean {
  if (HMAC_ALGORITHMS.has(alg)) {
    return kind === "secret";
  }
  if (RSA_ALGORITHMS.has(alg)) {
    return kind === "rsa";
  }
  if (EC_ALGORITHMS.has(alg)) {
    return kind === "ec";
  }
  if (alg === "EdDSA") {
    return kind === "okp";
  }
  return false;
}

function validateKeyStrengthAndCompatibility(
  rawKey: JwtKeyInput,
  algorithms: readonly JwtAlgorithm[],
): NormalizedKeyEntry {
  const detected = detectKeyKind(rawKey);
  for (const alg of algorithms) {
    if (!isKeyCompatibleWithAlgorithm(detected.kind, alg)) {
      throw new AuthConfigurationError(
        "ROVIX_AUTH_JWT_KEY_ALG_MISMATCH",
        `Key of type "${detected.kind}" cannot be used with JWT algorithm "${alg}".`,
      );
    }
    if (detected.kind === "secret" && detected.byteLength !== undefined) {
      const minBytes = MIN_HMAC_SECRET_BYTES[alg as "HS256" | "HS384" | "HS512"];
      if (detected.byteLength < minBytes) {
        throw new AuthConfigurationError(
          "ROVIX_AUTH_JWT_WEAK_SECRET",
          `Symmetric secret for "${alg}" must be at least ${String(minBytes)} bytes long (received ${String(detected.byteLength)} bytes).`,
        );
      }
    }
  }
  return {
    algorithms,
    key: detected.key,
    kind: detected.kind,
  };
}

function normalizeVerificationEntry(
  entry: JwtKeyInput | JwtVerificationKeyEntry,
  fallbackAlgorithms: readonly JwtAlgorithm[],
): NormalizedKeyEntry {
  const isWrapped = typeof entry === "object" && "key" in entry && !("kty" in entry);
  const rawKey = isWrapped ? entry.key : entry;
  const algs = isWrapped && entry.algorithms !== undefined ? entry.algorithms : fallbackAlgorithms;
  if (algs.length === 0) {
    throw new AuthConfigurationError(
      "ROVIX_AUTH_JWT_INVALID_ALGORITHM",
      "At least one allowed JWT algorithm must be specified.",
    );
  }
  const validatedAlgs = algs.map(assertAlgorithmAllowed);
  return validateKeyStrengthAndCompatibility(rawKey, validatedAlgs);
}

const DURATION_REGEX =
  /^(-?\d+(?:\.\d+)?)\s*(s|sec|secs|second|seconds|m|min|mins|minute|minutes|h|hr|hrs|hour|hours|d|day|days|w|week|weeks|y|yr|yrs|year|years)?$/i;

function parseDurationToSeconds(value: string | number): number | undefined {
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new AuthConfigurationError(
        "ROVIX_AUTH_JWT_INVALID_CONFIG",
        "JWT duration must be a finite number.",
      );
    }
    return Math.trunc(value);
  }
  const match = DURATION_REGEX.exec(value.trim());
  if (match === null) {
    return undefined;
  }
  const amount = Number(match[1]);
  if (!Number.isFinite(amount)) {
    return undefined;
  }
  const unit = (match[2] ?? "s").toLowerCase();
  const multiplier = unit.startsWith("s")
    ? 1
    : unit.startsWith("m")
      ? 60
      : unit.startsWith("h")
        ? 3_600
        : unit.startsWith("d")
          ? 86_400
          : unit.startsWith("w")
            ? 604_800
            : 31_557_600;
  return Math.trunc(amount * multiplier);
}

function toStringArray(value: unknown): readonly string[] | undefined {
  if (Array.isArray(value)) {
    const items = value.filter((item): item is string => typeof item === "string");
    return Object.freeze(items);
  }
  return undefined;
}

function extractCustomClaims(payload: JWTPayload): AuthClaims {
  const custom = Object.create(null) as Record<string, unknown>;
  for (const [key, val] of Object.entries(payload)) {
    if (
      key === "__proto__" ||
      key === "constructor" ||
      key === "prototype" ||
      RESERVED_JWT_CLAIMS.has(key)
    ) {
      continue;
    }
    custom[key] = val;
  }
  return Object.freeze(custom);
}

function mapJoseVerifyError(cause: unknown): JwtVerificationError {
  if (cause instanceof JwtVerificationError) {
    return cause;
  }
  if (cause instanceof joseErrors.JWTExpired) {
    return new JwtVerificationError("Authentication token has expired.", {
      cause,
      code: "ROVIX_AUTH_JWT_EXPIRED",
    });
  }
  if (cause instanceof joseErrors.JWTClaimValidationFailed) {
    if (cause.claim === "nbf") {
      return new JwtVerificationError("Authentication token is not active yet.", {
        cause,
        code: "ROVIX_AUTH_JWT_NOT_BEFORE",
      });
    }
    if (cause.claim === "iss") {
      return new JwtVerificationError("Authentication token issuer is invalid.", {
        cause,
        code: "ROVIX_AUTH_JWT_INVALID_ISSUER",
      });
    }
    if (cause.claim === "aud") {
      return new JwtVerificationError("Authentication token audience is invalid.", {
        cause,
        code: "ROVIX_AUTH_JWT_INVALID_AUDIENCE",
      });
    }
    return new JwtVerificationError("Authentication token claims failed validation.", {
      cause,
      code: "ROVIX_AUTH_JWT_INVALID_CLAIMS",
    });
  }
  if (cause instanceof joseErrors.JWSSignatureVerificationFailed) {
    return new JwtVerificationError("Authentication token signature is invalid.", {
      cause,
      code: "ROVIX_AUTH_JWT_INVALID_SIGNATURE",
    });
  }
  if (cause instanceof joseErrors.JOSEAlgNotAllowed) {
    return new JwtVerificationError("Authentication token algorithm is not allowed.", {
      cause,
      code: "ROVIX_AUTH_JWT_INVALID_ALGORITHM",
    });
  }
  if (cause instanceof joseErrors.JWSInvalid || cause instanceof joseErrors.JWTInvalid) {
    return new JwtVerificationError("Malformed authentication token.", {
      cause,
      code: "ROVIX_AUTH_JWT_MALFORMED",
    });
  }
  return new JwtVerificationError("Authentication token verification failed.", {
    cause,
    code: "ROVIX_AUTH_JWT_INVALID",
  });
}

/**
 * Class-based JWT authentication service supporting symmetric and asymmetric
 * algorithms, strict algorithm allowlisting, key rotation (`kid`), claim validation,
 * and revocation checks.
 */
export class JwtAuthService {
  readonly #allowedAlgorithms: readonly JwtAlgorithm[];
  readonly #allowedAlgorithmSet: ReadonlySet<JwtAlgorithm>;
  readonly #audience: string | string[] | undefined;
  readonly #clock: () => number;
  readonly #clockTolerance: number;
  readonly #defaultVerifyEntry: NormalizedKeyEntry | undefined;
  readonly #expiresIn: string | number;
  readonly #includeJti: boolean;
  readonly #issuer: string | undefined;
  readonly #keyResolver: JwtKeyResolver | undefined;
  readonly #maxTokenAge: string | number | undefined;
  readonly #maxTokenLength: number;
  readonly #notBefore: string | number | undefined;
  readonly #revocationStore: RevocationStore | undefined;
  readonly #signingAlgorithm: JwtAlgorithm | undefined;
  readonly #signingEntry: NormalizedKeyEntry | undefined;
  readonly #signingKid: string | undefined;
  readonly #typ: string;
  readonly #verificationKeys: ReadonlyMap<string, NormalizedKeyEntry>;

  constructor(options: JwtAuthOptions) {
    if (typeof options !== "object" || (options as unknown) === null) {
      throw new AuthConfigurationError(
        "ROVIX_AUTH_JWT_INVALID_CONFIG",
        "JwtAuthService requires configuration options.",
      );
    }

    this.#clock = options.clock ?? Date.now;
    this.#expiresIn = options.expiresIn ?? "15m";
    this.#notBefore = options.notBefore;
    this.#maxTokenAge = options.maxTokenAge;
    this.#includeJti = options.includeJti ?? true;
    this.#issuer = options.issuer;
    this.#audience = Array.isArray(options.audience)
      ? Array.from(options.audience as readonly string[])
      : (options.audience as string | undefined);
    this.#typ = options.typ ?? "JWT";
    this.#revocationStore = options.revocationStore;
    this.#keyResolver = options.keyResolver;
    this.#maxTokenLength = options.maxTokenLength ?? 16_384;

    const clockTolerance = options.clockTolerance ?? 5;
    if (!Number.isFinite(clockTolerance) || clockTolerance < 0 || clockTolerance > 300) {
      throw new AuthConfigurationError(
        "ROVIX_AUTH_JWT_INVALID_CONFIG",
        "JWT clockTolerance must be a finite number between 0 and 300 seconds.",
      );
    }
    this.#clockTolerance = clockTolerance;

    // Resolve signing key & algorithm
    let signingRaw: JwtKeyInput | undefined;
    let signingAlg: JwtAlgorithm | undefined;
    let signingKid: string | undefined;

    if (options.signingKey !== undefined) {
      signingRaw = options.signingKey.key;
      signingAlg = options.signingKey.algorithm ?? options.algorithm;
      signingKid = options.signingKey.kid;
    } else if (options.privateKey !== undefined) {
      signingRaw = options.privateKey;
      signingAlg = options.algorithm;
    } else if (options.secret !== undefined) {
      signingRaw = options.secret;
      signingAlg = options.algorithm ?? "HS256";
    }

    if (signingRaw !== undefined) {
      if (signingAlg === undefined) {
        throw new AuthConfigurationError(
          "ROVIX_AUTH_JWT_INVALID_ALGORITHM",
          "Explicit JWT algorithm is required when using asymmetric signing keys.",
        );
      }
      signingAlg = assertAlgorithmAllowed(signingAlg);
      this.#signingEntry = validateKeyStrengthAndCompatibility(signingRaw, [signingAlg]);
      this.#signingAlgorithm = signingAlg;
      this.#signingKid = signingKid;
    }

    // Resolve explicit verification algorithm allowlist
    let allowedAlgorithms: JwtAlgorithm[];
    if (options.algorithms !== undefined) {
      if (options.algorithms.length === 0) {
        throw new AuthConfigurationError(
          "ROVIX_AUTH_JWT_INVALID_ALGORITHM",
          "JWT verification algorithms allowlist must not be empty.",
        );
      }
      allowedAlgorithms = options.algorithms.map(assertAlgorithmAllowed);
    } else if (signingAlg !== undefined) {
      allowedAlgorithms = [signingAlg];
    } else if (options.algorithm !== undefined) {
      allowedAlgorithms = [assertAlgorithmAllowed(options.algorithm)];
    } else {
      throw new AuthConfigurationError(
        "ROVIX_AUTH_JWT_INVALID_ALGORITHM",
        "JWT verification requires explicit algorithm(s) or a signing key configuration.",
      );
    }

    this.#allowedAlgorithms = Object.freeze([...new Set(allowedAlgorithms)]);
    this.#allowedAlgorithmSet = new Set(this.#allowedAlgorithms);

    // Default verification key (for unkeyed tokens or single-key setups)
    const defaultVerifyRaw =
      options.publicKey ?? (options.secret !== undefined ? options.secret : undefined);
    if (defaultVerifyRaw !== undefined) {
      this.#defaultVerifyEntry = validateKeyStrengthAndCompatibility(
        defaultVerifyRaw,
        this.#allowedAlgorithms,
      );
    }

    // Key rotation map by `kid`
    const keyMap = new Map<string, NormalizedKeyEntry>();
    if (options.verificationKeys !== undefined) {
      for (const [kid, entry] of Object.entries(options.verificationKeys)) {
        if (
          kid === "__proto__" ||
          kid === "constructor" ||
          kid === "prototype" ||
          kid.length === 0
        ) {
          throw new AuthConfigurationError(
            "ROVIX_AUTH_JWT_INVALID_KEY",
            `Invalid verification key identifier "${kid}".`,
          );
        }
        keyMap.set(kid, normalizeVerificationEntry(entry, this.#allowedAlgorithms));
      }
    }

    if (
      this.#defaultVerifyEntry === undefined &&
      keyMap.size === 0 &&
      this.#keyResolver === undefined
    ) {
      throw new AuthConfigurationError(
        "ROVIX_AUTH_JWT_MISSING_KEY",
        "JwtAuthService requires at least one verification key (secret, publicKey, verificationKeys, or keyResolver).",
      );
    }

    this.#verificationKeys = keyMap;
  }

  get allowedAlgorithms(): readonly JwtAlgorithm[] {
    return this.#allowedAlgorithms;
  }

  async issueAccessToken<TCustomClaims extends AuthClaims = AuthClaims>(
    input: SignAccessTokenInput<TCustomClaims>,
  ): Promise<IssuedAccessToken> {
    if (this.#signingEntry === undefined || this.#signingAlgorithm === undefined) {
      throw new AuthConfigurationError(
        "ROVIX_AUTH_JWT_SIGNING_DISABLED",
        "JwtAuthService was configured for verification only and has no signing key.",
      );
    }
    if (typeof input.subject !== "string" || input.subject.trim().length === 0) {
      throw new AuthConfigurationError(
        "ROVIX_AUTH_JWT_INVALID_SUBJECT",
        "JWT subject must be a non-empty string.",
      );
    }

    const nowMs = this.#clock();
    const issuedAtSec = Math.floor(nowMs / 1000);
    const jti =
      input.jti === false
        ? undefined
        : typeof input.jti === "string"
          ? input.jti
          : this.#includeJti
            ? randomUUID()
            : undefined;

    const payload: JWTPayload = {
      ...(input.claims ?? {}),
      ...(input.roles !== undefined ? { roles: [...input.roles] } : {}),
      ...(input.permissions !== undefined ? { permissions: [...input.permissions] } : {}),
      ...(input.sessionId !== undefined ? { sid: input.sessionId } : {}),
      ...(input.tenantId !== undefined ? { tid: input.tenantId } : {}),
    };

    const resolvedKid = input.kid ?? this.#signingKid;
    const jwt = new SignJWT(payload)
      .setProtectedHeader(
        resolvedKid !== undefined
          ? { alg: this.#signingAlgorithm, kid: resolvedKid, typ: this.#typ }
          : { alg: this.#signingAlgorithm, typ: this.#typ },
      )
      .setSubject(input.subject)
      .setIssuedAt(issuedAtSec);

    if (jti !== undefined) {
      jwt.setJti(jti);
    }

    const issuer = input.issuer ?? this.#issuer;
    if (issuer !== undefined) {
      jwt.setIssuer(issuer);
    }

    const audience = input.audience ?? this.#audience;
    if (audience !== undefined) {
      jwt.setAudience(
        Array.isArray(audience) ? Array.from(audience as readonly string[]) : (audience as string),
      );
    }

    const expiresIn = input.expiresIn ?? this.#expiresIn;
    const expiresInSec = parseDurationToSeconds(expiresIn);
    let expSec: number | undefined;
    if (expiresInSec !== undefined) {
      expSec = issuedAtSec + expiresInSec;
      jwt.setExpirationTime(expSec);
    } else {
      jwt.setExpirationTime(expiresIn);
    }

    const notBefore = input.notBefore ?? this.#notBefore;
    if (notBefore !== undefined) {
      const notBeforeSec = parseDurationToSeconds(notBefore);
      if (notBeforeSec !== undefined) {
        jwt.setNotBefore(issuedAtSec + notBeforeSec);
      } else {
        jwt.setNotBefore(notBefore);
      }
    }

    const token = await jwt.sign(this.#signingEntry.key);

    return Object.freeze({
      expiresAt: expSec !== undefined ? expSec * 1000 : undefined,
      issuedAt: issuedAtSec * 1000,
      jti,
      token,
    });
  }

  async signAccessToken<TCustomClaims extends AuthClaims = AuthClaims>(
    input: SignAccessTokenInput<TCustomClaims>,
  ): Promise<string> {
    const issued = await this.issueAccessToken(input);
    return issued.token;
  }

  async verifyAccessToken<TCustomClaims extends AuthClaims = AuthClaims>(
    token: string,
  ): Promise<VerifiedJwtResult<TCustomClaims>> {
    if (typeof token !== "string" || token.length === 0 || token.length > this.#maxTokenLength) {
      throw new JwtVerificationError("Malformed authentication token.", {
        code: "ROVIX_AUTH_JWT_MALFORMED",
      });
    }

    let protectedHeader: Record<string, unknown>;
    try {
      protectedHeader = decodeProtectedHeader(token);
    } catch (cause) {
      throw new JwtVerificationError("Malformed authentication token.", {
        cause,
        code: "ROVIX_AUTH_JWT_MALFORMED",
      });
    }

    // Never trust embedded JWK / JKU / X5U headers in untrusted tokens
    if ("jwk" in protectedHeader || "jku" in protectedHeader || "x5u" in protectedHeader) {
      throw new JwtVerificationError(
        "Authentication token contains disallowed header parameters.",
        {
          code: "ROVIX_AUTH_JWT_UNTRUSTED_HEADER",
        },
      );
    }

    const rawAlg = protectedHeader["alg"];
    if (typeof rawAlg !== "string" || !this.#allowedAlgorithmSet.has(rawAlg as JwtAlgorithm)) {
      throw new JwtVerificationError("Authentication token algorithm is not allowed.", {
        code: "ROVIX_AUTH_JWT_INVALID_ALGORITHM",
      });
    }
    const alg = rawAlg as JwtAlgorithm;

    const rawTyp = protectedHeader["typ"];
    if (rawTyp !== undefined && rawTyp !== this.#typ) {
      throw new JwtVerificationError("Authentication token type is invalid.", {
        code: "ROVIX_AUTH_JWT_INVALID_TYP",
      });
    }

    const rawKid = protectedHeader["kid"];
    if (rawKid !== undefined && typeof rawKid !== "string") {
      throw new JwtVerificationError("Malformed authentication token key identifier.", {
        code: "ROVIX_AUTH_JWT_MALFORMED",
      });
    }

    const keyEntry = await this.#resolveVerificationKey(rawKid, alg);
    if (!isKeyCompatibleWithAlgorithm(keyEntry.kind, alg)) {
      throw new JwtVerificationError(
        "Authentication token algorithm is incompatible with verification key.",
        {
          code: "ROVIX_AUTH_JWT_INVALID_ALGORITHM",
        },
      );
    }
    if (keyEntry.algorithms !== undefined && !keyEntry.algorithms.includes(alg)) {
      throw new JwtVerificationError("Authentication token algorithm is not allowed for key.", {
        code: "ROVIX_AUTH_JWT_INVALID_ALGORITHM",
      });
    }

    const nowMs = this.#clock();
    let verifyResult: { payload: JWTPayload; protectedHeader: Record<string, unknown> };
    try {
      verifyResult = await jwtVerify(token, keyEntry.key, {
        algorithms: [alg],
        ...(this.#audience !== undefined ? { audience: this.#audience } : {}),
        clockTolerance: this.#clockTolerance,
        currentDate: new Date(nowMs),
        ...(this.#issuer !== undefined ? { issuer: this.#issuer } : {}),
        ...(this.#maxTokenAge !== undefined ? { maxTokenAge: this.#maxTokenAge } : {}),
        requiredClaims: ["sub"],
      });
    } catch (cause) {
      throw mapJoseVerifyError(cause);
    }

    const payload = verifyResult.payload;
    if (typeof payload.sub !== "string" || payload.sub.length === 0) {
      throw new JwtVerificationError("Authentication token is missing subject claim.", {
        code: "ROVIX_AUTH_JWT_INVALID_CLAIMS",
      });
    }

    const jti = typeof payload.jti === "string" ? payload.jti : undefined;
    const iatMs = typeof payload.iat === "number" ? payload.iat * 1000 : undefined;
    const expMs = typeof payload.exp === "number" ? payload.exp * 1000 : undefined;

    if (this.#revocationStore !== undefined) {
      if (jti !== undefined && (await this.#revocationStore.isTokenRevoked(jti))) {
        throw new JwtVerificationError("Authentication token has been revoked.", {
          code: "ROVIX_AUTH_JWT_REVOKED",
        });
      }
      if (await this.#revocationStore.isUserRevoked(payload.sub, iatMs)) {
        throw new JwtVerificationError("Authentication token has been revoked.", {
          code: "ROVIX_AUTH_JWT_REVOKED",
        });
      }
    }

    const roles = toStringArray(payload["roles"]);
    const permissions = toStringArray(payload["permissions"]);
    const sessionId = typeof payload["sid"] === "string" ? payload["sid"] : undefined;
    const tenantId = typeof payload["tid"] === "string" ? payload["tid"] : undefined;
    const claims = extractCustomClaims(payload) as TCustomClaims;

    const principal: JwtPrincipal<TCustomClaims> = Object.freeze({
      authMethod: "jwt",
      claims,
      ...(expMs !== undefined ? { expiresAt: expMs } : {}),
      ...(iatMs !== undefined ? { issuedAt: iatMs } : {}),
      ...(permissions !== undefined ? { permissions } : {}),
      ...(roles !== undefined ? { roles } : {}),
      ...(sessionId !== undefined ? { sessionId } : {}),
      subject: payload.sub,
      ...(tenantId !== undefined ? { tenantId } : {}),
      ...(jti !== undefined ? { tokenId: jti } : {}),
    });

    return Object.freeze({
      header: Object.freeze({ ...verifyResult.protectedHeader }),
      payload: payload as JWTPayload & TCustomClaims,
      principal,
    });
  }

  async #resolveVerificationKey(
    kid: string | undefined,
    alg: JwtAlgorithm,
  ): Promise<NormalizedKeyEntry> {
    if (kid !== undefined) {
      const mapped = this.#verificationKeys.get(kid);
      if (mapped !== undefined) {
        return mapped;
      }
      if (this.#keyResolver !== undefined) {
        const resolved = await this.#keyResolver(kid, alg);
        if (resolved !== undefined) {
          return normalizeVerificationEntry(resolved, this.#allowedAlgorithms);
        }
      }
      if (this.#signingKid === kid && this.#defaultVerifyEntry !== undefined) {
        return this.#defaultVerifyEntry;
      }
      throw new JwtVerificationError("Unknown authentication token key identifier.", {
        code: "ROVIX_AUTH_JWT_KEY_NOT_FOUND",
      });
    }

    if (this.#defaultVerifyEntry !== undefined) {
      return this.#defaultVerifyEntry;
    }
    if (this.#keyResolver !== undefined) {
      const resolved = await this.#keyResolver(undefined, alg);
      if (resolved !== undefined) {
        return normalizeVerificationEntry(resolved, this.#allowedAlgorithms);
      }
    }
    throw new JwtVerificationError("Authentication token verification key not found.", {
      code: "ROVIX_AUTH_JWT_KEY_NOT_FOUND",
    });
  }
}

/**
 * Functional factory creating a {@link JwtAuthService} instance.
 */
export function createJwtAuth(options: JwtAuthOptions): JwtAuthService {
  return new JwtAuthService(options);
}
