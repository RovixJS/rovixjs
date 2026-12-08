export type BackpressurePolicy = "drop-oldest" | "drop-newest" | "close-slow";

export interface StreamEvent<TData = unknown> {
  readonly channel?: string | undefined;
  readonly data: TData;
  readonly event: string;
  readonly id: string;
  readonly retryMs?: number | undefined;
  readonly timestampMs: number;
}

export interface PublishEventOptions {
  readonly channel?: string | undefined;
  readonly id?: string | undefined;
  readonly retryMs?: number | undefined;
}

export interface EventStreamReplayStore {
  append(event: StreamEvent): Promise<void> | void;
  close?(): Promise<void> | void;
  getSince(
    lastEventId: string,
    channel?: string,
  ): Promise<readonly StreamEvent[]> | readonly StreamEvent[];
}

export interface StreamTelemetryHooks {
  onConnectionClosed?(channel?: string): void;
  onConnectionOpened?(channel?: string): void;
  onDeliveryFailure?(
    reason: "backpressure_drop" | "slow_client_closed" | "serialization_error",
  ): void;
  onEventPublished?(event: string): void;
}

export interface EventStreamOptions {
  readonly backpressurePolicy?: BackpressurePolicy | undefined;
  readonly clock?: (() => number) | undefined;
  readonly defaultRetryMs?: number | undefined;
  readonly heartbeatIntervalMs?: number | undefined;
  readonly maxBufferSize?: number | undefined;
  readonly maxConnections?: number | undefined;
  readonly maxConnectionsPerKey?: number | undefined;
  readonly name?: string | undefined;
  readonly redactFields?: readonly string[] | undefined;
  readonly replayStore?: EventStreamReplayStore | undefined;
  readonly telemetry?: StreamTelemetryHooks | undefined;
}

export interface SubscribeOptions {
  readonly channel?: string | undefined;
  readonly clientKey?: string | undefined;
  readonly closeWhen?: ((event: StreamEvent) => boolean) | undefined;
  readonly filter?: ((event: StreamEvent) => boolean) | undefined;
  readonly heartbeatIntervalMs?: number | undefined;
  readonly lastEventId?: string | undefined;
  readonly signal?: AbortSignal | undefined;
}

export interface StreamStats {
  readonly activeConnections: number;
  readonly closed: boolean;
  readonly totalDeliveryFailures: number;
  readonly totalDropped: number;
  readonly totalPublished: number;
}

export interface StreamHealthStatus {
  readonly details?: Readonly<Record<string, unknown>> | undefined;
  readonly error?: string | undefined;
  readonly latencyMs: number;
  readonly message?: string | undefined;
  readonly name: string;
  readonly status: "healthy" | "degraded" | "unavailable" | "unhealthy";
  readonly timestamp: number;
}
