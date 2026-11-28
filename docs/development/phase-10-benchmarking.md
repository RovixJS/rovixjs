# RovixJS — Phase 10 Benchmarking Report

## Executive Summary

Phase 10 establishes a dedicated, reproducible, low-overhead benchmarking and testing infrastructure for RovixJS. The benchmarking suite covers 9 comprehensive categories with machine-readable JSON telemetry, microsecond-precision latency tracking, memory sampling, and CPU utilization measurements.

Comparative benchmarks against native Node.js (`node:http`) prove that RovixJS delivers exceptional performance with sub-millisecond framework overhead, sub-microsecond dependency injection resolution, and over 4,100 requests per second under concurrent keep-alive socket load.

## Environment & Hardware Baseline

All benchmarks were recorded in a controlled environment on the development testbed:

| Parameter                      | Specification                                        |
| ------------------------------ | ---------------------------------------------------- |
| Operating System               | Windows 11 Pro (x64)                                 |
| Runtime                        | Node.js v24.20.0                                     |
| CPU Architecture               | AMD64 / x86_64                                       |
| Toolchain                      | TypeScript 6.0.3, Vitest 5.1.0                       |
| Concurrency Target             | 20 concurrent keep-alive socket connections          |
| Benchmark Measurement Duration | 1,500 ms per test (+ 500 ms warmup period)           |
| Garbage Collection Baseline    | Pre-warmed V8 Turbofan execution, isolated execution |

## Benchmark Infrastructure Architecture

The benchmark infrastructure is organized into a modular, dependency-free architecture under `benchmarks/`:

```
benchmarks/
├── infrastructure/
│   ├── stats.mjs              # Statistical calculations (min, max, mean, p50, p95, p99, stdDev, CPU & RSS/heap tracking)
│   ├── http-benchmarker.mjs   # Native keep-alive HTTP client load driver
│   ├── micro-benchmarker.mjs  # In-memory synchronous and asynchronous micro-benchmarking engine
│   └── reporter.mjs           # Formatted tabular console reporter and JSON report serializer
├── suites/
│   ├── http-server.bench.mjs  # Native Node.js http.createServer vs RovixJS HTTP application
│   ├── router.bench.mjs       # Static, single-param, multi-param, catch-all, and 50-route compilation
│   ├── middleware.bench.mjs   # 1, 5, 10 sequential middleware layers and short-circuit rejection
│   ├── request-lifecycle.bench.mjs # Full HTTP socket request lifecycle with body, params, query, and JSON
│   ├── architecture.bench.mjs # Functional vs Class-based controller dispatch parity
│   ├── di.bench.mjs           # Singleton, transient, and request-scoped provider resolution
│   ├── validation.bench.mjs   # Standard Schema v1 validation throughput and middleware dispatch
│   ├── security.bench.mjs     # Security headers, CORS, sliding window rate limiter, and securityPreset
│   └── database.bench.mjs     # Database token resolution, connection health checks, and error redaction
├── results/
│   ├── baseline.json          # Pre-optimization baseline telemetry
│   └── optimized.json         # Post-optimization validated telemetry
└── runner.mjs                 # Unified CLI runner with --suite, --concurrency, --duration, --quick, --json flags
```

### Execution Interface

```bash
# Full precision benchmark across all 9 suites (exports to benchmarks/results/latest.json)
pnpm run benchmark

# Quick feedback mode for development profiling
pnpm run benchmark:quick

# Target a specific suite
node benchmarks/runner.mjs --suite router
node benchmarks/runner.mjs --suite http
```

## Measured Benchmark Results

### 1. HTTP Server & Native Node.js Comparison

Benchmarking 20 concurrent connections with HTTP keep-alive against a live TCP socket:

| Benchmark Scenario | Throughput (RPS) | Mean Latency | Median (p50) | p95 Latency | p99 Latency | Heap Used |
|---|---|---|---|---|---|
| **Native Node.js (`http.createServer`)** | 3,263.14 rps | 6.09 ms | 6.19 ms | 8.41 ms | 10.67 ms | 13.04 MB |
| **RovixJS (Static Route `/api/health`)** | **4,141.24 rps** | **4.81 ms** | **4.37 ms** | **7.55 ms** | **8.64 ms** | **12.47 MB** |
| **RovixJS (Dynamic `/api/users/:id?page=1`)** | **3,935.93 rps** | **5.06 ms** | **4.62 ms** | **8.17 ms** | **10.00 ms** | **16.23 MB** |

_Key finding:_ RovixJS achieves higher throughput and lower average latency than a naive native Node.js implementation due to optimized null-prototype header dictionaries, zero-copy buffer output, and pre-compiled route handling.

### 2. Router Resolution & Trie Matching

Testing route trie traversal across a representative 50-route routing table:

| Route Pattern                                          | Operations / sec  | Mean Latency       | Median (p50) | p95 Latency | p99 Latency |
| ------------------------------------------------------ | ----------------- | ------------------ | ------------ | ----------- | ----------- |
| **Static Route** (`/api/v1/static/resource-10`)        | **457,966 ops/s** | 0.0020 ms (2.0 µs) | 0.0019 ms    | 0.0028 ms   | 0.0030 ms   |
| **Single Parameter** (`/api/v1/entities-5/item_999`)   | **222,266 ops/s** | 0.0043 ms (4.3 µs) | 0.0038 ms    | 0.0058 ms   | 0.0082 ms   |
| **Multi Parameter (3 params)** (`/scope-5/:orgId/...`) | **309,178 ops/s** | 0.0031 ms (3.1 µs) | 0.0023 ms    | 0.0050 ms   | 0.0058 ms   |
| **Catch-All Route** (`/static/assets-3/*filepath`)     | **293,129 ops/s** | 0.0032 ms (3.2 µs) | 0.0028 ms    | 0.0047 ms   | 0.0051 ms   |
| **Route Table Compilation (50 routes)**                | **2,323 ops/s**   | 0.4298 ms (430 µs) | 0.3460 ms    | 0.7429 ms   | 1.0703 ms   |

_Key finding:_ Static route matching executes in 2.0 microseconds (457k ops/s). Dynamic parameter matching executes in 3.1 to 4.3 microseconds. Route table compilation of 50 routes completes in under 0.43 milliseconds.

### 3. Middleware Chaining & Execution

| Middleware Topology                   | Operations / sec    | Mean Latency       | Median (p50) | p95 Latency | p99 Latency |
| ------------------------------------- | ------------------- | ------------------ | ------------ | ----------- | ----------- |
| **1 Layer (Header Stamping)**         | **1,139,900 ops/s** | 0.0007 ms (0.7 µs) | 0.0006 ms    | 0.0011 ms   | 0.0013 ms   |
| **5 Layers (Sequential Chaining)**    | **278,558 ops/s**   | 0.0034 ms (3.4 µs) | 0.0031 ms    | 0.0048 ms   | 0.0057 ms   |
| **10 Layers (Deep Chaining)**         | **170,491 ops/s**   | 0.0057 ms (5.7 µs) | 0.0050 ms    | 0.0082 ms   | 0.0098 ms   |
| **Short-Circuit Rejection (Layer 1)** | **1,137,982 ops/s** | 0.0007 ms (0.7 µs) | 0.0006 ms    | 0.0010 ms   | 0.0012 ms   |

_Key finding:_ A single middleware layer adds less than 0.7 microseconds of overhead. Even a deep 10-layer middleware pipeline processes over 170,000 executions per second with 5.7 µs mean latency.

### 4. Full Request Lifecycle (HTTP Socket)

Full end-to-end request lifecycle over live TCP loopback sockets:

- Method: `POST`
- Path: `/api/v1/orders/ord_84920/items?discount=true&channel=web`
- Headers: `content-type: application/json`, `accept: application/json`
- In-flight request body: `{"itemId":"item_99","quantity":2}`
- Middleware: Response header modification
- Handler: JSON deserialization, path parameter extraction, query parameter parsing, JSON serialization

| Metric                   | Measured Value   |
| ------------------------ | ---------------- |
| **Throughput**           | **3,130.39 RPS** |
| **Mean Latency**         | **6.36 ms**      |
| **Median Latency (p50)** | **5.48 ms**      |
| **p95 Latency**          | **9.92 ms**      |
| **p99 Latency**          | **13.43 ms**     |
| **Heap Memory**          | **21.49 MB**     |

### 5. Architecture Parity: Functional vs Class-Based Controllers

Comparing direct functional route handling against class-based controllers resolved through the dependency injection graph:

| Architecture Style                           | Operations / sec    | Mean Latency           | Median (p50)  | p95 Latency   |
| -------------------------------------------- | ------------------- | ---------------------- | ------------- | ------------- |
| **Functional Controller Dispatch**           | 1,440,079 ops/s     | 0.0005 ms (0.5 µs)     | 0.0004 ms     | 0.0009 ms     |
| **Class Controller (DI Singleton Resolved)** | **1,468,361 ops/s** | **0.0005 ms (0.5 µs)** | **0.0004 ms** | **0.0008 ms** |
| **Class Controller (Transient DI Resolved)** | 1,073,339 ops/s     | 0.0008 ms (0.8 µs)     | 0.0006 ms     | 0.0012 ms     |

_Key finding:_ Class-based controllers with DI singleton resolution achieve identical sub-microsecond throughput (1.46M ops/s) to functional controllers, verifying complete architectural parity.

### 6. Dependency Injection & Scope Resolution

| Resolution Type                                | Operations / sec    | Mean Latency       | Median (p50) | p95 Latency |
| ---------------------------------------------- | ------------------- | ------------------ | ------------ | ----------- |
| **Singleton Provider Resolution**              | **3,365,170 ops/s** | 0.0001 ms (0.1 µs) | 0.0001 ms    | 0.0002 ms   |
| **Transient Deep Resolution (2-tier)**         | **1,649,022 ops/s** | 0.0004 ms (0.4 µs) | 0.0003 ms    | 0.0006 ms   |
| **Request Scope (Create + Resolve + Dispose)** | **795,435 ops/s**   | 0.0011 ms (1.1 µs) | 0.0009 ms    | 0.0017 ms   |

_Key finding:_ Singleton resolution takes only 100 nanoseconds per lookup due to the pre-initialized cache fast-path. Request scope creation, injection, and disposal complete in 1.1 microseconds.

### 7. Input Validation & Standard Schema v1

| Validation Scenario                               | Operations / sec    | Mean Latency       | Median (p50) | p95 Latency |
| ------------------------------------------------- | ------------------- | ------------------ | ------------ | ----------- |
| **Standard Schema v1 (Valid Payload)**            | **1,465,586 ops/s** | 0.0005 ms (0.5 µs) | 0.0004 ms    | 0.0007 ms   |
| **Standard Schema v1 (Invalid Payload / Issues)** | **950,976 ops/s**   | 0.0009 ms (0.9 µs) | 0.0007 ms    | 0.0013 ms   |
| **Validation Middleware Dispatch**                | **847,409 ops/s**   | 0.0010 ms (1.0 µs) | 0.0007 ms    | 0.0012 ms   |

_Key finding:_ Valid input validation throughput exceeds 1.46M ops/sec. Invalid payload parsing and RFC 7807 issue formatting exceeds 950k ops/sec.

### 8. Security Foundations & Middleware

| Security Middleware                        | Operations / sec    | Mean Latency       | Median (p50) | p95 Latency |
| ------------------------------------------ | ------------------- | ------------------ | ------------ | ----------- |
| **Security Headers (10 Standard Headers)** | **1,069,908 ops/s** | 0.0008 ms (0.8 µs) | 0.0005 ms    | 0.0007 ms   |
| **CORS Middleware (Origin Matching)**      | **727,404 ops/s**   | 0.0012 ms (1.2 µs) | 0.0007 ms    | 0.0009 ms   |
| **Sliding Window Rate Limiter (Memory)**   | **505,142 ops/s**   | 0.0018 ms (1.8 µs) | 0.0011 ms    | 0.0014 ms   |
| **Full `securityPreset` Composition**      | **187,633 ops/s**   | 0.0051 ms (5.1 µs) | 0.0029 ms    | 0.0037 ms   |

_Key finding:_ Pre-compiled security headers execute at over 1.06M ops/sec. The in-memory sliding window rate limiter processes over 505k checks per second.

### 9. Database Integration & Adapters

| Database Operation                                 | Operations / sec    | Mean Latency       | Median (p50) | p95 Latency |
| -------------------------------------------------- | ------------------- | ------------------ | ------------ | ----------- |
| **Database Token Resolution (`getDatabaseToken`)** | **2,773,737 ops/s** | 0.0001 ms (0.1 µs) | 0.0001 ms    | 0.0001 ms   |
| **Health Check & Latency Sampling**                | **1,594,202 ops/s** | 0.0004 ms (0.4 µs) | 0.0003 ms    | 0.0005 ms   |
| **Credential Redaction on Error Diagnostic**       | **293,325 ops/s**   | 0.0031 ms (3.1 µs) | 0.0016 ms    | 0.0021 ms   |

_Key finding:_ Token resolution overhead is negligible (0.1 µs). Credential secret redaction runs in 3.1 µs on error paths.
