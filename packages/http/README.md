# HTTP contracts

`@rovixjs-internal/http` contains the engine-neutral Phase 04 HTTP foundation. The workspace name is private and is not a proposed npm name or compatibility promise.

## Responsibilities

- typed request, response, handler, and adapter contracts;
- transport-neutral asynchronous middleware composition and guarded continuation;
- immutable host/port configuration with loopback-safe defaults;
- adapter lifecycle states and listen/close coordination contracts;
- stable HTTP configuration, state, startup, shutdown, and response errors.

The package has no runtime dependencies and no Node.js HTTP imports. Route matching lives in the router package; body parsing, authentication, response streaming, and public error-exposure policy remain outside this foundation.

## Configuration

The default address is `127.0.0.1:3000`. Port `0` is supported so tests and embedded applications can ask the operating system for an available port.

```ts
import { resolveHttpServerConfiguration } from "@rovixjs-internal/http";

const configuration = resolveHttpServerConfiguration({
  host: "127.0.0.1",
  port: 0,
});
```

`HttpRequest.body` is an `AsyncIterable<Uint8Array>` and `HttpRequest.signal` reports client aborts. This package deliberately does not consume or buffer request bodies.

## Adapter contract

An adapter starts with `listen()`, reports its resolved address, and closes with `close(signal?)`. Compatible duplicate calls share the same in-flight operation. Implementations reject invalid transitions with stable HTTP errors and must honor the close signal cooperatively.

## Middleware composition

`composeMiddleware()` compiles an ordered middleware array around one terminal handler. Middleware may await `next()` for reverse-order unwind or return a response without continuing. Thrown errors propagate to outer middleware and then the adapter error boundary. Repeated or late continuation rejects with `MiddlewareContinuationError`.
