import { createToken, type Token } from "@rovixjs/core";

import type { EventStream } from "./event-stream.js";
import type { JobEventStreamBridge } from "./jobs-bridge.js";

export const EVENT_STREAM_TOKEN: Token<EventStream> = createToken<EventStream>("EventStream");
export const JOB_EVENT_BRIDGE_TOKEN: Token<JobEventStreamBridge> =
  createToken<JobEventStreamBridge>("JobEventStreamBridge");
