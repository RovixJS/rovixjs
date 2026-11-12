# @rovixjs/cli (`rovix`)

Official developer tooling, code generators, and project diagnostics CLI for **RovixJS**, a performance-first, lightweight, production-oriented Node.js backend framework.

`@rovixjs/cli` provides the `rovix` command-line executable for rapid code generation (controllers, services, repositories, middleware, guards, validators, and features) and comprehensive project health diagnostics (`doctor`), preserving RovixJS's function-first, feature-oriented architecture with full hybrid functional and class-based DX parity.

---

## 1. Installation

Install `@rovixjs/cli` as a development dependency in your RovixJS application:

```bash
# pnpm
pnpm add -D @rovixjs/cli

# npm
npm install --save-dev @rovixjs/cli

# yarn
yarn add -D @rovixjs/cli
```

---

## 2. Invocation Conventions

In accordance with ADR-032, global installation is not required. Invoke `rovix` using standard local package-manager workflows:

```bash
# pnpm
pnpm exec rovix <command> [options]

# npm
npm exec -- rovix <command> [options]

# yarn
yarn rovix <command> [options]
```

Or use the convenience script generated in `package.json`:

```bash
pnpm generate -- <command> [options]
npm run generate -- <command> [options]
```

---

## 3. Code Generators (`rovix generate`)

`rovix generate` scaffolds boilerplate-free, strictly-typed TypeScript files following canonical RovixJS contracts without decorators or runtime reflection.

Alias: `rovix g <type> <name>`

### 3.1 Controllers

Scaffolds a route controller with standard request/response handling.

```bash
# Class-based controller (default)
rovix generate controller users

# Functional route registration
rovix generate controller users --style functional
```

### 3.2 Services

Scaffolds a business logic service decoupled from HTTP concerns.

```bash
# Class-based service with constructor injection
rovix generate service users --style class

# Functional service
rovix generate service users --style functional
```

### 3.3 Repositories

Scaffolds a data access repository cleanly separated from HTTP and ORM facades.

```bash
# Class-based repository
rovix generate repository users --style class

# Functional repository
rovix generate repository users --style functional
```

### 3.4 Middleware

Scaffolds transport-neutral HTTP middleware adhering to `@rovixjs/http` contracts.

```bash
# Functional middleware (recommended)
rovix generate middleware request-logger --style functional

# Class-based middleware
rovix generate middleware request-logger --style class
```

### 3.5 Guards

Scaffolds authorization and authentication guards emitting typed `HttpError` instances (`UnauthorizedError`, `ForbiddenError`).

```bash
# Functional guard
rovix generate guard auth --style functional

# Class-based guard
rovix generate guard auth --style class
```

### 3.6 Validators

Scaffolds input validation schemas compatible with `@rovixjs/validation` and Standard Schema v1 (`~standard`).

```bash
# Functional validator function
rovix generate validator create-user --style functional

# Class-based ValidationSchema
rovix generate validator create-user --style class
```

### 3.7 Features

Scaffolds a complete domain feature directory (`src/features/<name>/`) with `defineFeature` and route registration.

```bash
rovix generate feature users
```

### 3.8 Generator Options

- `--style, -s <functional|class>`: Select generation style.
- `--directory, -d <path>`: Specify custom target directory (default: `src/features/<name>` or specific subfolder).
- `--overwrite`: Overwrite destination file if it already exists (aborts safely by default).
- `--dry-run`: Preview file generation without modifying disk.
- `--package-scope <@rovixjs|@rovixjs-internal>`: Explicit package scope override (auto-detected from project dependencies).

---

## 4. Project Diagnostics (`rovix doctor`)

`rovix doctor` inspects an existing RovixJS project and reports actionable health diagnostics without modifying any files.

```bash
rovix doctor
```

### Inspection Checks

1. **Project Detection:** Validates `package.json`, project root, and RovixJS dependencies.
2. **Dependency Consistency:** Detects required core packages, package-scope mismatches (`@rovixjs` vs `@rovixjs-internal`), and database adapter completeness (Prisma, Drizzle, Mongoose).
3. **Configuration:** Validates `tsconfig.json` module resolution, strict mode, and environment configuration without leaking credentials or secrets.
4. **Project Structure:** Checks for standard application entry points (`src/server.ts`, `src/app.ts`, `src/features/`).
5. **Runtime Environment:** Checks Node.js version compatibility (>= 18.3.0), active package manager, and TypeScript availability.

### Output Categories

- `PASS`: Healthy and compliant configuration.
- `INFO`: Informational context and environment details.
- `WARN`: Sub-optimal or optional configuration recommendations.
- `ERROR`: Critical issues requiring developer action before execution.

---

## 5. Security & Safety

- **Read-Only Diagnostics:** `rovix doctor` never mutates configuration or executes network calls.
- **Secret Redaction:** `rovix doctor` sanitizes and redacts credentials, database URLs, and API tokens.
- **Path Traversal Protection:** All generators reject path traversal sequences (`..`), null bytes (`\0`), and Windows reserved device names (`CON`, `PRN`, `AUX`, `NUL`, `COM1-9`, `LPT1-9`).
- **No Accidental Overwrite:** File generation aborts immediately if target files already exist, unless `--overwrite` is explicitly specified.
- **Zero Runtime Dependencies:** Built entirely with Node.js built-ins for ultra-fast startup and zero supply-chain risk.
