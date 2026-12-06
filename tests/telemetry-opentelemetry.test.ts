import { AsyncLocalStorage } from "node:async_hooks";

import { ROOT_CONTEXT, context, trace, metrics } from "@opentelemetry/api";
import { SimpleSpanProcessor, Tracer } from "@rovixjs/observability";
import {
  OTEL_TELEMETRY_TOKEN,
  OtelSpanBridgeExporter,
  OtelTelemetryManager,
  createOtelTelemetry,
  createOtelTelemetryFeature,
  loadOtelApi,
  openTelemetry,
  type OtelAttributes,
  type OtelMeterProviderLike,
  type OtelSpanLike,
  type OtelTracerProviderLike,
} from "@rovixjs/telemetry-opentelemetry";
import { withTestApplication } from "@rovixjs/testing";
import { describe, expect, it, vi } from "vitest";

function createFakeOtelProviders() {
  const startedSpans: Array<{
    attributes: Record<string, unknown>;
    ended: boolean;
    exceptions: unknown[];
    name: string;
    status?: { code: number; message?: string | undefined };
  }> = [];
  const metricRecords: Array<{ kind: string; name: string; value: number; attributes?: unknown }> =
    [];

  const tracerProvider: OtelTracerProviderLike = {
    getTracer: () => ({
      startActiveSpan: (name, options, fn) => {
        const record = {
          attributes: { ...(options.attributes ?? {}) },
          ended: false,
          exceptions: [] as unknown[],
          name,
        };
        startedSpans.push(record);
        const span: OtelSpanLike = {
          end: () => {
            record.ended = true;
          },
          recordException: (ex) => {
            record.exceptions.push(ex);
          },
          setAttribute: (k, v) => {
            record.attributes[k] = v;
          },
          setStatus: (s) => {
            record.status = s;
          },
          spanContext: () => ({
            spanId: "1111222233334444",
            traceFlags: 1,
            traceId: "aaaabbbbccccddddeeeeffff11112222",
          }),
          updateName: (nextName) => {
            record.name = nextName;
          },
        };
        return fn(span);
      },
      startSpan: (name, options) => {
        const record = {
          attributes: { ...(options?.attributes ?? {}) },
          ended: false,
          exceptions: [] as unknown[],
          name,
        };
        startedSpans.push(record);
        return {
          end: () => {
            record.ended = true;
          },
          recordException: (ex) => {
            record.exceptions.push(ex);
          },
          setAttribute: (k, v) => {
            record.attributes[k] = v;
          },
          setStatus: (s) => {
            record.status = s;
          },
          spanContext: () => ({
            spanId: "1111222233334444",
            traceFlags: 1,
            traceId: "aaaabbbbccccddddeeeeffff11112222",
          }),
          updateName: (nextName) => {
            record.name = nextName;
          },
        };
      },
    }),
  };

  const meterProvider: OtelMeterProviderLike = {
    getMeter: () => ({
      createCounter: (name) => ({
        add: (value: number, attributes?: OtelAttributes) => {
          metricRecords.push({ attributes, kind: "counter", name, value });
        },
      }),
      createHistogram: (name) => ({
        record: (value: number, attributes?: OtelAttributes) => {
          metricRecords.push({ attributes, kind: "histogram", name, value });
        },
      }),
      createUpDownCounter: (name) => ({
        add: (value: number, attributes?: OtelAttributes) => {
          metricRecords.push({ attributes, kind: "upDownCounter", name, value });
        },
      }),
    }),
  };

  return { meterProvider, metricRecords, startedSpans, tracerProvider };
}

describe("@rovixjs/telemetry-opentelemetry", () => {
  it("loads official @opentelemetry/api and records redacted spans + bounded metrics", async () => {
    const api = await loadOtelApi();
    expect(typeof api.trace.getTracer).toBe("function");
    expect(typeof api.metrics.getMeter).toBe("function");

    const { meterProvider, metricRecords, startedSpans, tracerProvider } =
      createFakeOtelProviders();
    const manager = createOtelTelemetry({
      meterProvider,
      serviceName: "otel-demo",
      tracerProvider,
    });

    await withTestApplication(
      {
        middleware: [openTelemetry(manager)],
        routes: (routes) => {
          routes.get("/items/:id", (ctx) => ctx.json({ id: ctx.getParam("id") }));
        },
      },
      async ({ client }) => {
        const res = await client.get("/items/42?token=secret-jwt&page=1", {
          headers: {
            authorization: "Bearer secret-token",
            cookie: "rvx_session=secret",
          },
        });
        expect(res.statusCode).toBe(200);
        expect(res.headers["traceparent"]).toBe(
          "00-aaaabbbbccccddddeeeeffff11112222-1111222233334444-01",
        );
      },
    );

    expect(startedSpans.length).toBe(1);
    expect(startedSpans[0]?.name).toBe("GET /items/:id");
    expect(startedSpans[0]?.ended).toBe(true);
    expect(startedSpans[0]?.attributes["http.route"]).toBe("/items/:id");
    expect(String(startedSpans[0]?.attributes["url.query"])).not.toContain("secret-jwt");
    expect(JSON.stringify(startedSpans[0])).not.toContain("secret-token");
    expect(JSON.stringify(startedSpans[0])).not.toContain("rvx_session");

    const reqCount = metricRecords.find((m) => m.name === "http.server.request.count");
    expect(reqCount?.value).toBe(1);
    expect(reqCount?.attributes).toMatchObject({ "http.route": "/items/:id" });
  });

  it("supports disabled mode with zero span or metric recording", async () => {
    const { meterProvider, metricRecords, startedSpans, tracerProvider } =
      createFakeOtelProviders();
    const manager = createOtelTelemetry({
      enabled: false,
      meterProvider,
      tracerProvider,
    });

    await withTestApplication(
      {
        middleware: [openTelemetry(manager)],
        routes: (routes) => {
          routes.get("/ping", (ctx) => ctx.json({ ok: true }));
        },
      },
      async ({ client }) => {
        const res = await client.get("/ping");
        expect(res.statusCode).toBe(200);
      },
    );

    expect(startedSpans.length).toBe(0);
    expect(metricRecords.length).toBe(0);
  });

  it("avoids duplicate HTTP spans when an upstream OpenTelemetry span is already active", async () => {
    const als = new AsyncLocalStorage<ReturnType<typeof context.active>>();
    context.setGlobalContextManager({
      active: () => als.getStore() ?? ROOT_CONTEXT,
      bind: (_ctx, fn) => fn,
      disable: () => {
        als.disable();
      },
      enable: () => {
        return {} as never;
      },
      with: (ctx, fn, thisArg, ...args) => als.run(ctx, () => fn.apply(thisArg, args)),
    });

    try {
      const api = await loadOtelApi();
      const { meterProvider, startedSpans, tracerProvider } = createFakeOtelProviders();
      const manager = createOtelTelemetry({
        avoidDuplicateHttpSpans: true,
        meterProvider,
        tracerProvider,
      });

      const upstreamRecord = { attributes: {} as Record<string, unknown>, ended: false };
      const upstreamSpan: OtelSpanLike = {
        end: () => {
          upstreamRecord.ended = true;
        },
        recordException: vi.fn(),
        setAttribute: (k, v) => {
          upstreamRecord.attributes[k] = v;
        },
        setStatus: vi.fn(),
        spanContext: () => ({
          spanId: "9999888877776666",
          traceFlags: 1,
          traceId: "12341234123412341234123412341234",
        }),
        updateName: vi.fn(),
      };

      const ctxWithUpstream = api.trace.setSpan(api.context.active(), upstreamSpan);

      await api.context.with(ctxWithUpstream, async () => {
        await withTestApplication(
          {
            middleware: [openTelemetry(manager)],
            routes: (routes) => {
              routes.get("/nested", (ctx) => ctx.json({ ok: true }));
            },
          },
          async ({ client }) => {
            const res = await client.get("/nested");
            expect(res.statusCode).toBe(200);
          },
        );
      });

      expect(startedSpans.length).toBe(0);
      expect(upstreamRecord.attributes["http.route"]).toBe("/nested");
      expect(upstreamRecord.ended).toBe(false);
    } finally {
      context.disable();
    }
  });

  it("bridges RovixJS spans via OtelSpanBridgeExporter and registers DI feature", async () => {
    const api = await loadOtelApi();
    const { startedSpans, tracerProvider } = createFakeOtelProviders();
    const otelTracer = tracerProvider.getTracer("bridge");
    const bridgeExporter = new OtelSpanBridgeExporter(otelTracer, api);

    const rvxTracer = new Tracer("rvx", "1.0.0", {
      processors: [new SimpleSpanProcessor(bridgeExporter)],
    });
    const s = rvxTracer.startSpan("db.query", {
      attributes: { password: "secret", "db.system": "postgresql" },
    });
    s.end();

    expect(startedSpans.length).toBe(1);
    expect(startedSpans[0]?.attributes["password"]).toBe("[REDACTED]");
    expect(startedSpans[0]?.attributes["db.system"]).toBe("postgresql");

    // Verify real @opentelemetry/api default tracer/meter provider compatibility via DI feature
    const otelFeature = createOtelTelemetryFeature({
      serviceName: "di-test",
      tracer: trace.getTracer("di-test") as never,
      meter: metrics.getMeter("di-test"),
    });
    await withTestApplication(
      {
        features: [otelFeature],
        routes: (routes, container) => {
          const resolved = container?.get(OTEL_TELEMETRY_TOKEN);
          expect(resolved).toBeInstanceOf(OtelTelemetryManager);
          expect(container?.get(OtelTelemetryManager)).toBe(resolved);
          routes.get("/di", async (ctx) => {
            const val = await resolved?.withSpan("work", () => "done", { token: "hide-me" });
            return ctx.json({ val });
          });
        },
      },
      async ({ client }) => {
        const res = await client.get("/di");
        expect(res.statusCode).toBe(200);
        expect(res.json()).toEqual({ val: "done" });
      },
    );
  });
});
