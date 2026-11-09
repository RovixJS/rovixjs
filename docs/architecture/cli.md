# CLI and Project Generator

Status: Phase 01 proposal  
Related requirements: CLI-001 through CLI-009, CODEGEN-001 through CODEGEN-004, DB-004

## Product goal

The official CLI turns a set of explicit choices into a working RovixJS application. A generated project must install, validate configuration, run tests, start in development, build, run the built artifact, and execute the selected database workflow. It is not a directory of placeholder files.

The CLI remains independent from core runtime internals. It consumes published package metadata, versioned templates/schemas, and stable commands.

## Commands

Initial command families proposed for Phase 09:

- create: interactive or reproducible non-interactive project creation;
- add: add a feature/integration to an existing recognized project;
- generate: routes, features, tests, schemas, and adapters;
- inspect: routes, features, providers, configuration schema, versions;
- build/dev/test: thin orchestration or guidance around project scripts;
- doctor: environment, package, manifest, config, and compatibility diagnostics;
- migrate/upgrade: explicit versioned code/config migrations.

Only create is required for the first usable generator. Other commands must not be promised until their behavior is implemented and tested.

## Architecture

The CLI has separable stages:

1. Input: prompts, flags, or versioned JSON project plan.
2. Validation: names, destination, runtime/package manager availability, option compatibility.
3. Planning: exact files, packages, scripts, environment keys, commands, migrations, and verification.
4. Rendering: versioned templates and structured edits into a staging directory.
5. Dependency step: selected package-manager install unless skipped.
6. Integration setup: ORM configuration/migration artifacts and package-specific initialization.
7. Verification: format, typecheck/build, targeted tests, and entry-point/config check.
8. Commit: move the validated staging result into the approved destination.
9. Handoff: print exact next commands, setup requirements, and documentation links.

This plan is serializable so dry-run, tests, VS Code, and automation can inspect the intended effects.

## Interaction model

Prompts show recommended defaults and consequences without hiding choices. The same model supports flags and a JSON plan; interactive mode is not the only supported path.

Required selections:

- project/directory name;
- TypeScript or JavaScript;
- package manager or no-install output;
- database: none, Prisma option, or Drizzle option, followed by supported driver;
- optional features;
- configuration/environment profile;
- test and deployment starter where choices exist.

Default answers remain PENDING. They should be chosen from maintained, tested combinations rather than popularity alone.

## Transactional filesystem behavior

Generation never silently merges into a non-empty destination. Supported outcomes are:

- new directory;
- current empty directory;
- explicit add/generate operation against a recognized project;
- dry-run plan without writing.

Create renders into a sibling/temporary staging location. It verifies paths remain inside that staging root, prevents traversal/symlink escapes, and atomically moves or copies the verified result into place. Failure preserves useful diagnostics and, when safe, a recoverable staging path. Cleanup is explicit.

Structured modifications parse formats where reliable. Marker-based text insertion is a fallback with exact uniqueness checks. User files are never overwritten without a diff/confirmation or force flag appropriate to the operation.

## Template model

Templates are functional compositions, not one giant matrix of copied directories. A base project combines selected language, database, features, and deployment fragments through a conflict-checked plan.

Each template module declares:

- compatible CLI/framework range;
- files and structured edits;
- runtime/dev/peer dependencies;
- scripts and environment variables;
- conflicts/requirements;
- post-render validation;
- documentation and next steps.

Template rendering is deterministic from the plan and CLI version. Generated headers are used sparingly because user-facing source should feel owned by the application.

## Generated application baseline

A no-database project includes:

- package metadata with explicit module type and supported runtime;
- source entry point that creates and starts an application;
- one functional health/example route and test, unless a minimal-empty option is deliberately selected;
- readable framework configuration;
- environment example and ignore rules;
- development, typecheck, build, start, test, lint, and format scripts;
- centralized error/logging/security defaults appropriate to selected features;
- README with exact commands and structure;
- deployment and graceful-shutdown basics.

JavaScript output uses the same runtime API. It cannot be a downgraded, untyped afterthought; JSDoc and editor checking are added where they improve DX.

## Database generation

Selecting a database is complete only when the output contains:

1. exact ORM and driver dependencies;
2. the official RovixJS ORM adapter;
3. ORM schema/config files;
4. validated application configuration;
5. environment template with safe placeholder URL/components;
6. connection provider registration and lifecycle cleanup;
7. a minimal model/schema and working query example appropriate to the ORM;
8. migration generate/apply scripts and tooling;
9. test strategy/configuration;
10. setup instructions for local service or external connection;
11. production migration warning/guidance;
12. verification that the generated project builds.

Prisma and Drizzle have different concepts. RovixJS should not hide them behind a fake universal query layer. Shared behavior is limited to application lifecycle/configuration/health contracts.

Driver/database choices and exact migration commands are version-sensitive and will be implemented/tested in Phase 08/09, not invented in Phase 01.

## Feature selection

Optional selections form a compatibility graph. For example:

- session auth requires cookies and a session store;
- distributed rate limiting requires a store adapter;
- WebSocket support requires a compatible HTTP adapter;
- OpenAPI benefits from route schemas;
- jobs/scheduling may require a queue or documented local-only mode;
- observability offers zero/low-overhead disabled defaults.

The planner resolves required fragments and explains additions. It rejects unsupported combinations before writing.

## Package installation

The CLI detects but does not silently change the package manager. It invokes commands without a shell where possible, forwards output safely, and redacts secrets. A no-install option always exists and prints the exact command.

Install failure does not pretend success. The handoff includes the failed command, exit status, next recovery step, and whether generated source is usable.

The CLI does not globally install RovixJS or modify user shell configuration.

## Environment files

The generator writes an environment example/template only. A local environment file may be created with non-secret local defaults if explicitly requested and ignored by version control. It never embeds production credentials, shared tokens, or predictable auth secrets.

Every variable has description, required/optional status, safe example shape, and owning feature. Configuration validation produces a useful startup error for missing required values.

## Verification

Every supported project-plan combination is not necessarily tested exhaustively if the cross-product is huge. Pairwise matrices plus high-risk full paths cover:

- TypeScript and JavaScript;
- no DB, each ORM, and each officially supported driver;
- minimal and recommended feature profiles;
- supported package managers;
- supported Node/OS matrix;
- install and no-install;
- development start, test, build, production start, and migration command.

Generated projects are packed/installed as external consumers where possible so the monorepo cannot hide missing package metadata.

## Diagnostics

CLI diagnostics have stable codes and structured JSON mode. They include action, path/package/option, safe underlying error, recovery instruction, and debug-log location. Secrets and environment values are redacted.

The doctor command checks runtime version, package-manager version, package compatibility, manifest freshness, configuration schema, adapter capabilities, native dependency prerequisites, and known mixed-version conditions.

## CLI/extension contract

The VS Code extension calls the CLI using a versioned machine-readable plan/diagnostic protocol. It does not reimplement template composition. Human output may evolve; JSON protocol changes are versioned and compatibility-tested.

## Upgrade strategy

Generators create current projects; they do not permanently own user source. Upgrades use explicit codemods/migrations with dry-run, backups/diffs, idempotence, and version preconditions. A changelog links breaking changes to migration commands and manual steps.

## Security

The CLI treats template inputs, paths, package names, registry output, child-process arguments, and downloaded metadata as untrusted. It prevents command injection and path escape, verifies template provenance/version, avoids executing arbitrary project hooks without disclosure, and never logs registry or environment secrets.

## Non-goals

The CLI is not a proprietary package manager, deployment control plane, database GUI, or requirement that applications be generated. All framework APIs remain usable manually.
