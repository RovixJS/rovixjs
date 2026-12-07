import {
  defineFeature,
  defineProvider,
  type ApplicationContainer,
  type Container,
  type FeatureDefinition,
  type ProviderToken,
} from "@rovixjs/core";
import { HTTP_SERVER_ADAPTER_TOKEN } from "@rovixjs/http";

import { MemoryWebSocketBroker } from "./broker.js";
import { WebSocketGateway } from "./gateway.js";
import { createJobWebSocketBridge, type JobWebSocketBridgeOptions } from "./jobs-bridge.js";
import { createNodeWebSocketAdapter } from "./node-adapter.js";
import {
  JOB_WEBSOCKET_BRIDGE_TOKEN,
  WEBSOCKET_ADAPTER_TOKEN,
  WEBSOCKET_BROKER_TOKEN,
  WEBSOCKET_GATEWAY_TOKEN,
} from "./tokens.js";

import type {
  AnyWebSocketHandler,
  WebSocketGatewayOptions,
  WebSocketRouteEntry,
} from "./contracts.js";

export interface WebSocketFeatureOptions extends Omit<WebSocketGatewayOptions, "container"> {
  readonly autoAttach?: boolean | undefined;
  readonly global?: boolean | undefined;
  readonly handlers?: readonly (AnyWebSocketHandler & { readonly path: string })[] | undefined;
  readonly jobBridge?: boolean | JobWebSocketBridgeOptions | undefined;
  readonly server?: unknown;
}

/**
 * Registers a {@link WebSocketGateway}, {@link WebSocketAdapter}, {@link WebSocketBroker},
 * and optional {@link JobWebSocketBridge} into a RovixJS application with automatic
 * Node HTTP server upgrade attachment and bounded graceful shutdown.
 */
export function createWebSocketFeature(options: WebSocketFeatureOptions = {}): FeatureDefinition {
  const adapter =
    options.adapter ??
    createNodeWebSocketAdapter({
      backpressurePolicy: options.backpressurePolicy,
      maxBufferedBytes: options.maxBufferedBytes,
      maxPayloadBytes: options.maxPayloadBytes,
    });
  const broker = options.broker ?? new MemoryWebSocketBroker();

  const routeEntries: WebSocketRouteEntry[] = [...(options.routes ?? [])];
  if (options.handlers !== undefined) {
    for (const h of options.handlers) {
      routeEntries.push({ handler: h, path: h.path });
    }
  }

  let boundContainer: Container | undefined;
  const gateway = new WebSocketGateway({
    ...options,
    adapter,
    broker,
    container: {
      createRequestScope: () => {
        if (boundContainer === undefined) {
          throw new Error("Application container is not initialized.");
        }
        if ("createRequestScope" in boundContainer) {
          return (boundContainer as ApplicationContainer).createRequestScope();
        }
        const activeContainer = boundContainer;
        return {
          dispose: async () => {},
          get: <T>(token: ProviderToken<T>) => activeContainer.get<T>(token),
          has: (token: ProviderToken) => activeContainer.has(token),
        };
      },
      get: (token) => {
        if (boundContainer === undefined) {
          throw new Error("Application container is not initialized.");
        }
        return boundContainer.get(token);
      },
      has: (token) => (boundContainer !== undefined ? boundContainer.has(token) : false),
    },
    routes: routeEntries,
  });

  const jobBridge =
    options.jobBridge !== undefined && options.jobBridge !== false
      ? createJobWebSocketBridge(
          gateway,
          typeof options.jobBridge === "object" ? options.jobBridge : undefined,
        )
      : undefined;

  const providers = [
    defineProvider({
      provide: WEBSOCKET_GATEWAY_TOKEN,
      scope: "singleton",
      useValue: gateway,
    }),
    defineProvider({
      provide: WebSocketGateway,
      scope: "singleton",
      useValue: gateway,
    }),
    defineProvider({
      provide: WEBSOCKET_ADAPTER_TOKEN,
      scope: "singleton",
      useValue: adapter,
    }),
    defineProvider({
      provide: WEBSOCKET_BROKER_TOKEN,
      scope: "singleton",
      useValue: broker,
    }),
    ...(jobBridge !== undefined
      ? [
          defineProvider({
            provide: JOB_WEBSOCKET_BRIDGE_TOKEN,
            scope: "singleton",
            useValue: jobBridge,
          }),
        ]
      : []),
  ];

  const exportsList = [
    WEBSOCKET_GATEWAY_TOKEN,
    WebSocketGateway,
    WEBSOCKET_ADAPTER_TOKEN,
    WEBSOCKET_BROKER_TOKEN,
    ...(jobBridge !== undefined ? [JOB_WEBSOCKET_BRIDGE_TOKEN] : []),
  ];

  return defineFeature({
    dispose: async (_container, signal) => {
      await gateway.close(1001, "Server shutting down", signal);
    },
    exports: exportsList,
    global: options.global ?? true,
    initialize: (container) => {
      boundContainer = container;
      const shouldAttach = options.autoAttach ?? true;
      if (!shouldAttach) {
        return;
      }
      if (options.server !== undefined) {
        gateway.attach(options.server);
      } else if (container.has(HTTP_SERVER_ADAPTER_TOKEN)) {
        const server = container.get(HTTP_SERVER_ADAPTER_TOKEN);
        gateway.attach(server);
      }
    },
    name: options.name ?? "websocket",
    providers,
  });
}
