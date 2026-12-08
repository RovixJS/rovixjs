import { defineFeature, defineProvider, type FeatureDefinition } from "@rovixjs/core";

import { createEventStream, type EventStream } from "./event-stream.js";
import { createJobEventBridge, type JobEventBridgeOptions } from "./jobs-bridge.js";
import { EVENT_STREAM_TOKEN, JOB_EVENT_BRIDGE_TOKEN } from "./tokens.js";

import type { EventStreamOptions } from "./contracts.js";

export interface StreamFeatureOptions extends EventStreamOptions {
  readonly bridgeOptions?: JobEventBridgeOptions | undefined;
  readonly featureName?: string | undefined;
  readonly global?: boolean | undefined;
  readonly stream?: EventStream | undefined;
}

/**
 * Registers an isolated {@link EventStream} and {@link JobEventStreamBridge}
 * inside a RovixJS application with graceful shutdown disposal.
 */
export function createStreamFeature(options: StreamFeatureOptions = {}): FeatureDefinition {
  const stream = options.stream ?? createEventStream(options);
  const bridge = createJobEventBridge(stream, options.bridgeOptions);

  return defineFeature({
    dispose: async () => {
      await stream.close();
    },
    exports: [EVENT_STREAM_TOKEN, JOB_EVENT_BRIDGE_TOKEN],
    global: options.global ?? true,
    name: options.featureName ?? "stream",
    providers: [
      defineProvider({
        provide: EVENT_STREAM_TOKEN,
        useValue: stream,
      }),
      defineProvider({
        provide: JOB_EVENT_BRIDGE_TOKEN,
        useValue: bridge,
      }),
    ],
  });
}
