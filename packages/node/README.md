# Node.js HTTP integration

`@rovixjs-internal/node` supplies the first Phase 04 HTTP adapter using `node:http`. The workspace name is private and is not a proposed npm name or compatibility promise.

## Server adapter

`createNodeHttpServer()` creates a side-effect-free adapter. A socket opens only when `listen()` is called. Startup is asynchronous, duplicate starts are coalesced, port conflicts preserve their Node.js cause, graceful close stops accepting connections and waits for active responses, and an aborted close signal force-closes remaining HTTP connections.

```ts
import { createNodeHttpServer } from "@rovixjs-internal/node";

const server = createNodeHttpServer({
  host: "127.0.0.1",
  port: 0,
  handler: (request) => ({
    body: `${request.method} ${request.url}`,
    statusCode: 200,
  }),
});

const address = await server.listen();
await server.close();
```

Handlers receive the engine-neutral request fields plus `raw`, the Node.js `IncomingMessage` escape hatch. Handler failures are contained behind a safe 500 response by default. `handleRequestError` may provide a typed response and `onError` may observe failures; observer failures cannot change transport behavior.

## Core lifecycle integration

`createNodeHttpApplication()` composes the adapter with `createApplication()` rather than introducing another application lifecycle.

```ts
import { createNodeHttpApplication } from "@rovixjs-internal/node";

const application = createNodeHttpApplication({
  configuration: {
    input: { service: "example" },
    validate: (value) => value,
  },
  handler: () => ({ body: "ok", statusCode: 200 }),
  http: { host: "127.0.0.1", port: 3000 },
});

await application.initialize();
await application.shutdown();
```

The application becomes `ready` only after the server listens. The server is registered as an owned Core resource, so startup failure rolls it back and shutdown closes it before earlier application resources.

Routing does not require a Node-specific integration API. A compiled router supplies the existing handler contract:

```ts
import { createNodeHttpApplication } from "@rovixjs-internal/node";
import { createRouter } from "@rovixjs-internal/router";

const router = createRouter((routes) => {
  routes.get("/hello/:name", ({ params }) => ({
    body: `Hello ${params["name"] ?? "world"}`,
    statusCode: 200,
  }));
});

const application = createNodeHttpApplication({
  configuration: { input: {}, validate: (value) => value },
  handler: router.handle,
});
```

Process signal handlers, workers, and multi-process coordination remain deferred.
