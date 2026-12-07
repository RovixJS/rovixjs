import { createToken } from "@rovixjs/core";

import type { WebSocketAdapter, WebSocketBroker } from "./contracts.js";
import type { WebSocketGateway } from "./gateway.js";
import type { JobWebSocketBridge } from "./jobs-bridge.js";

export const WEBSOCKET_GATEWAY_TOKEN = createToken<WebSocketGateway>("rovix.websocket.gateway");
export const WEBSOCKET_ADAPTER_TOKEN = createToken<WebSocketAdapter>("rovix.websocket.adapter");
export const WEBSOCKET_BROKER_TOKEN = createToken<WebSocketBroker>("rovix.websocket.broker");
export const JOB_WEBSOCKET_BRIDGE_TOKEN = createToken<JobWebSocketBridge>(
  "rovix.websocket.jobsBridge",
);
