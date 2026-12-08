import { createApplication } from "@rovixjs/core";
import { UnauthorizedError } from "@rovixjs/http";
import { createApp } from "@rovixjs/node";
import {
  createEventStream,
  createSseHandler,
  createStreamFeature,
  EVENT_STREAM_TOKEN,
  formatSseFrame,
  MemoryEventReplayStore,
  sse,
} from "@rovixjs/stream";
import { createLeakDetector, injectRequest, withTestServer } from "@rovixjs/testing";
import { describe, expect, it } from "vitest";

describe("Phase 16 — @rovixjs/stream Real-Time Server-Sent Events (SSE)", () => {
  it("formats SSE frames safely and prevents header/newline injection", () => {
    const frame = formatSseFrame({
      data: { password: "secret", status: "ok" },
      event: "job.completed\r\ninjected",
      id: "evt_1\nfake",
      retryMs: 2500,
      timestampMs: 1000,
    });

    expect(frame).toContain("id: evt_1fake\n");
    expect(frame).toContain("event: job.completedinjected\n");
    expect(frame).toContain("retry: 2500\n");
    expect(frame).toContain('"password":"[REDACTED]"');
    expect(frame.endsWith("\n\n")).toBe(true);
  });

  it("delivers live SSE events, replays via Last-Event-ID, and cleans up on disconnect", async () => {
    const replayStore = new MemoryEventReplayStore({ maxEvents: 100 });
    const stream = createEventStream({
      heartbeatIntervalMs: 40,
      replayStore,
    });

    const first = stream.publish("job.started", { jobId: "job_1" });
    stream.publish("job.progress", { current: 50, jobId: "job_1", total: 100 });

    const ac = new AbortController();
    const res = sse(stream, { lastEventId: first.id, signal: ac.signal });
    expect(res.statusCode).toBe(200);
    expect(res.headers?.["content-type"]).toBe("text/event-stream; charset=utf-8");
    expect(stream.activeConnections).toBe(1);

    if (res.stream === undefined) {
      throw new Error("Expected SSE stream on response");
    }
    const iterator = res.stream[Symbol.asyncIterator]();

    // First received frame is the replayed event after `first.id`
    const replayed = await iterator.next();
    expect(replayed.done).toBe(false);
    expect(String(replayed.value)).toContain("event: job.progress");
    expect(String(replayed.value)).toContain('"current":50');

    // Wait for keep-alive heartbeat comment
    const heartbeat = await iterator.next();
    expect(heartbeat.done).toBe(false);
    expect(String(heartbeat.value)).toBe(": heartbeat\n\n");

    // Disconnect via AbortSignal cleans up subscriber slot immediately
    ac.abort();
    const ended = await iterator.next();
    expect(ended.done).toBe(true);
    expect(stream.activeConnections).toBe(0);

    await stream.close();
  });

  it("enforces backpressure limits, per-client connection limits, and authorization", async () => {
    const stream = createEventStream({
      backpressurePolicy: "drop-oldest",
      heartbeatIntervalMs: 0,
      maxBufferSize: 2,
      maxConnections: 3,
      maxConnectionsPerKey: 1,
    });

    // Unauthorized request rejected before opening SSE stream
    const app = createApp({ security: false });
    app.get(
      "/events",
      createSseHandler({
        authorize(ctx) {
          const auth = ctx.request.headers["authorization"];
          if (auth === undefined) {
            throw new UnauthorizedError("Missing authorization");
          }
          return auth === "Bearer valid";
        },
        clientKey(ctx) {
          return String(ctx.request.headers["x-client-id"] ?? "anon");
        },
        stream,
      }),
    );

    const unauth = await injectRequest(app, { url: "/events" });
    expect(unauth.statusCode).toBe(401);

    const forbidden = await injectRequest(app, {
      headers: { authorization: "Bearer wrong" },
      url: "/events",
    });
    expect(forbidden.statusCode).toBe(403);

    // Open subscription for client-1
    const sub1 = stream.subscribe({ clientKey: "client-1" });
    const iter1 = sub1[Symbol.asyncIterator]();

    // Publish 4 events with maxBufferSize=2 -> oldest 2 dropped
    stream.publish("tick", { n: 1 });
    stream.publish("tick", { n: 2 });
    stream.publish("tick", { n: 3 });
    stream.publish("tick", { n: 4 });

    expect(stream.getStats().totalDropped).toBe(2);
    expect(String((await iter1.next()).value)).toContain('"n":3');
    expect(String((await iter1.next()).value)).toContain('"n":4');

    // Second connection for same clientKey fails with 429 TooManyRequestsError
    const tooMany = await injectRequest(app, {
      headers: { authorization: "Bearer valid", "x-client-id": "client-1" },
      url: "/events",
    });
    expect(tooMany.statusCode).toBe(429);

    await iter1.return?.();
    expect(stream.activeConnections).toBe(0);
    await stream.close();
    await app.shutdown();
  });

  it("streams real SSE over HTTP sockets via NodeHttpApplication and cleans up on client close", async () => {
    const stream = createEventStream({ heartbeatIntervalMs: 0 });
    const app = createApp({ security: false });
    app.get("/sse", () => sse(stream));

    await withTestServer(app, async ({ baseUrl }) => {
      const controller = new AbortController();
      const response = await fetch(`${baseUrl}/sse`, { signal: controller.signal });
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("text/event-stream; charset=utf-8");

      // Wait briefly for subscription to register on server
      await new Promise((resolve) => setTimeout(resolve, 25));
      expect(stream.activeConnections).toBe(1);

      stream.publish("report.ready", { url: "/reports/1.pdf" });

      if (response.body === null) {
        throw new Error("Expected SSE response body");
      }
      const reader = response.body.getReader() as ReadableStreamDefaultReader<Uint8Array>;
      const chunk = await reader.read();
      const decoded = new TextDecoder().decode(chunk.value);
      expect(decoded).toContain("event: report.ready");
      expect(decoded).toContain("/reports/1.pdf");

      controller.abort();
      await reader.cancel().catch(() => {});
      await new Promise((resolve) => setTimeout(resolve, 40));
      expect(stream.activeConnections).toBe(0);
    });

    await stream.close();
    expect(() => sse(stream)).toThrow();
  });

  it("closes slow subscribers under close-slow policy, enforces maxConnections, and leaks no resources", async () => {
    const detector = createLeakDetector();
    const stream = createEventStream({
      backpressurePolicy: "close-slow",
      heartbeatIntervalMs: 0,
      maxBufferSize: 1,
      maxConnections: 1,
    });

    const app = createApplication({
      configuration: { input: {}, validate: (v) => v },
      features: [createStreamFeature({ stream })],
    });
    await app.initialize();
    expect(app.container.get(EVENT_STREAM_TOKEN)).toBe(stream);

    const sub = stream.subscribe();
    const iter = sub[Symbol.asyncIterator]();

    // Exceed maxConnections=1
    expect(() => stream.subscribe()).toThrow();

    // Overflow maxBufferSize=1 -> triggers close-slow
    stream.publish("evt", { n: 1 });
    stream.publish("evt", { n: 2 });

    const first = await iter.next();
    expect(first.done).toBe(false);
    const second = await iter.next();
    expect(second.done).toBe(true);
    expect(stream.getStats().totalDeliveryFailures).toBe(1);
    expect(stream.activeConnections).toBe(0);

    await app.shutdown();
    expect(stream.closed).toBe(true);
    const leakReport = detector.check();
    expect(leakReport.hasLeaks).toBe(false);
  });
});
