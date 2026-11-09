# Performance Architecture

Status: Phase 01 proposal  
Related requirements: PERF-001 through PERF-010

## Performance philosophy

Performance means predictable latency and resource use under realistic load, not one minimal requests-per-second number. Correctness and security constraints stay enabled in representative benchmarks. Optimizations require profiles and regression evidence.

## Request-path budget

The framework should aim for:

- one minimal request context;
- one route match over precompiled structures;
- no filesystem access, route sorting, provider graph traversal, or schema compilation;
- compiled middleware chain;
- cached singleton resolution and cheap request-scope cache;
- one parse per input category;
- lazy optional facilities;
- streaming/backpressure for large bodies/responses;
- no mandatory telemetry context or deep cloning.

Numeric budgets remain PENDING until the initial HTTP adapter and benchmark host are approved.

## Startup path

Startup is allowed to do work that removes request-time work:

- validate/merge configuration;
- normalize feature/provider graphs;
- load/validate manifest;
- compile route matcher and middleware;
- compile schemas/serializers where adapters support it;
- initialize resources in dependency order;
- verify adapter capabilities.

Startup time and peak memory are measured. Precomputation must not become an excuse for unbounded manifest or code-generation size.

## Allocation and object shape

Hot objects use stable shapes and avoid repeated spreads, deep merges, bound functions, wrapper errors, and transient arrays. Attacker-controlled key maps avoid normal prototypes. Pools are introduced only with evidence because object pooling can retain memory, complicate concurrency, and perform worse than modern garbage collection.

The API should not force every optional feature to attach fields to every request. Lazy slots or namespaced state preserve predictable shapes while avoiding needless work.

## Dependency injection

The container compiles resolution at startup. Singleton retrieval is a direct cache lookup or generated resolver. Request scope uses a compact per-request cache only when a route needs it. No runtime reflection or constructor parameter inspection occurs per request.

## Routing

Routing benchmarks cover:

- all-static and mixed routes;
- static versus dynamic/catch-all priority;
- shallow/deep paths;
- small and very large tables;
- method mismatch/404;
- encoded/malformed input;
- parameter extraction;
- memory per route and manifest load time.

Comparisons must use equivalent semantics and enabled security validation.

## Event-loop protection

Handlers and adapters use non-blocking I/O. CPU-heavy parsing, image/crypto/compression tasks, and user computations are candidates for Worker Threads when measurement justifies transfer overhead.

Event-loop delay is monitored. The framework can provide diagnostics for synchronous hooks/handlers exceeding thresholds in development, but cannot automatically make arbitrary synchronous user code non-blocking.

Queues, concurrency limits, timeouts, cancellation, streaming backpressure, and bounded pools prevent slow dependencies from consuming unbounded process resources.

## Worker Threads

Workers are optional and isolated in packages/node/workers. A worker pool must define:

- serialization/transfer behavior and payload limits;
- queue bounds and overload response;
- task timeout/cancellation;
- error propagation and worker replacement;
- shutdown drain/cancel policy;
- observability and context metadata;
- no assumption that closures/providers can be transparently transferred.

Small tasks remain on the event loop because worker messaging can cost more than the task.

## Multi-process scaling

Multiple processes improve CPU utilization and fault isolation but multiply connection pools and memory. Deployment guidance calculates per-worker database/cache pool budgets. Shared correctness state cannot live only in memory.

The framework may support process coordination, but an external orchestrator/load balancer is the production norm. Sticky connections are an adapter/deployment concern for WebSockets or in-memory sessions and should be avoided by externalizing state.

## Memory

Measure RSS, heap used, external memory, retained objects, GC duration/frequency, and memory growth under soak. Scenarios include startup, idle, steady request load, errors, aborted uploads/streams, route reload in development, and repeated test app create/close.

Leak checks focus on:

- request contexts retained by promises/listeners;
- request-scoped providers not disposed;
- unremoved signal/event listeners;
- logger/telemetry buffers;
- timers/schedulers;
- worker messages/transfers;
- aborted streams/uploads;
- adapter connection pools;
- development manifest/module reload.

## Observability overhead

Metrics/tracing are optional. Benchmarks compare disabled, metrics-only, sampled trace, and full trace modes. Cardinality is bounded; raw paths/IDs are not metric labels. Context propagation strategy is chosen with correctness and measured overhead, not assumptions.

AsyncLocalStorage is not mandatory in the baseline request path. Observability packages may opt in, and application code may choose it.

## Production artifact

Ordinary framework packages remain unbundled unless measured otherwise. Production manifests eliminate discovery. Source maps support diagnostics without public exposure. Minification, bundling, and externalization are benchmarked for startup, memory, stack quality, and compatibility before being recommended.

## Benchmark suite

| Layer | Examples | Primary measures |
| --- | --- | --- |
| Micro | matcher, DI lookup, middleware dispatch, serializer | ns/op or ops/s, allocation |
| Lifecycle | app create/start/stop, manifest load | time, peak heap |
| HTTP minimal | static/JSON/params/404 | throughput, p50/p95/p99, CPU, RSS |
| HTTP realistic | validation, logs, auth, DB mock/real | tail latency, errors, resource use |
| Streaming | uploads/downloads/abort/backpressure | throughput, memory ceiling, cleanup |
| Scale | routes/features/providers count | growth curve, startup, memory |
| Soak | sustained mixed traffic | leak/GC/latency drift |
| Overload | bounded concurrency/slow dependency | rejection behavior, recovery |

## Reproducibility protocol

Record source commit, dirty state, Node/OS/kernel/CPU/memory, power mode, tool versions, build flags, adapter versions, scenario, concurrency, duration, warmup, samples, and raw results. Benchmark built artifacts. Pin dependencies and close unrelated load. Use multiple runs and report variance/confidence, not only the best number.

Ordinary shared CI can detect major mistakes but should not gate small regressions. A stable dedicated runner and statistically defined threshold are needed for fine-grained gates.

## Profiling

Use Node CPU profiles, heap snapshots, allocation profiles, event-loop delay, GC tracing when needed, and OS/container metrics. Profiles should identify a suspected bottleneck before code is specialized. Every optimization retains correctness/contract tests and a benchmark demonstrating value.

## Performance gates

Before public release, establish:

- acceptable framework overhead over the selected engine;
- p95/p99 latency and throughput targets for defined hardware/scenarios;
- idle and per-connection/request memory envelopes;
- startup/manifest load goals;
- maximum statistically significant regression by risk tier;
- package install/artifact size budgets where relevant.

These values are PENDING because invented numbers would not be meaningful.
