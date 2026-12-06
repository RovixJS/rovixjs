# Password Hashing

## 1. What It Does

`@rovixjs/auth` provides memory-hard password hashing and verification via `PasswordHasherService` and `createPasswordHasher`, supporting **Argon2id** (preferred) and **scrypt**, standardized PHC hash strings, constant-time comparisons, cost-parameter validation, and automatic `needsRehash` detection for transparent parameter upgrades.

## 2. Algorithm Selection & Trade-Offs

| Algorithm            | Runtime Availability                                                                                             | Defaults                                                                   | Trade-Offs                                                                           |
| :------------------- | :--------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------- | :----------------------------------------------------------------------------------- |
| `argon2id` (default) | Native `node:crypto.argon2` on Node `>= 24.7.0`, or optional `@node-rs/argon2` / `argon2` peer on Node `20`/`22` | `memoryCost: 19456` KiB, `timeCost: 2`, `parallelism: 1`, `hashLength: 32` | Best resistance against GPU/ASIC cracking and side-channel attacks                   |
| `scrypt`             | Native `node:crypto.scrypt` on all Node `>= 20.18.0`                                                             | `cost: 32768`, `blockSize: 8`, `parallelism: 1`, `keyLength: 64`           | Zero external dependencies on Node 20/22; higher memory-bandwidth cost per iteration |

> [!IMPORTANT]
> **No Silent Downgrade:** Requesting `algorithm: "argon2id"` (the default) throws `AuthConfigurationError` (`ROVIX_AUTH_ARGON2_UNAVAILABLE`) if no Argon2id backend is present—it never silently downgrades to `scrypt` or a weaker hash.

## 3. Complete Functional & Class Examples

**File:** `src/password-hashing-example.ts`

```ts
import {
  PASSWORD_HASHER_TOKEN,
  PasswordHasherService,
  createAuthFeature,
  createPasswordHasher,
  isNativeArgon2Supported,
} from "@rovixjs/auth";
import { createApp } from "@rovixjs/node";

const algorithm = isNativeArgon2Supported() ? "argon2id" : "scrypt";

// Functional factory
const hasher = createPasswordHasher({
  algorithm,
  allowedVerificationAlgorithms: ["argon2id", "scrypt"],
  ...(algorithm === "scrypt" ? { scrypt: { cost: 16_384, keyLength: 32 } } : {}),
});

const stored = await hasher.hash("MyLongPassphrase#2026");
console.log("Valid:", await hasher.verify("MyLongPassphrase#2026", stored));
console.log("Wrong:", await hasher.verify("WrongPassphrase", stored));
console.log("Needs rehash:", hasher.needsRehash(stored));

// Class-based DI usage
class CredentialService {
  static readonly inject = [PASSWORD_HASHER_TOKEN] as const;
  readonly #hasher: PasswordHasherService;

  constructor(hasher: PasswordHasherService) {
    this.#hasher = hasher;
  }

  async check(password: string, hash: string) {
    return this.#hasher.verify(password, hash);
  }
}

const app = createApp({
  features: [createAuthFeature({ passwordHasher: hasher })],
  observability: false,
  providers: [CredentialService],
  rateLimit: false,
});

await app.initialize();
const creds = app.container?.get(CredentialService);
console.log("DI check:", await creds?.check("MyLongPassphrase#2026", stored));
await app.shutdown();
```

## 4. Migration Strategy & Resource Considerations

- Set `allowedVerificationAlgorithms: ["argon2id", "scrypt"]` when migrating existing users from `scrypt` to `argon2id`. On login, verify the existing hash and check `hasher.needsRehash(user.passwordHash)` to transparently upgrade stored hashes.
- Password hashing intentionally consumes CPU and memory (`19 MiB+` per hash). Enforce rate limiting (`@rovixjs/security`) on `/login` and `/register` and never run password hashing in tight request loops.
