import type {
  CounterValueSnapshot,
  HistogramValueSnapshot,
  MetricAttributes,
  MetricSnapshot,
} from "./contracts.js";
import type { MetricsRegistry } from "./metrics.js";
import type { HttpResponse } from "@rovixjs-internal/http";

function sanitizeMetricName(name: string): string {
  return name.replace(/[^a-zA-Z0-9_:]/g, "_");
}

function sanitizeLabelName(name: string): string {
  const sanitized = name.replace(/[^a-zA-Z0-9_]/g, "_");
  return /^[0-9]/.test(sanitized) ? `_${sanitized}` : sanitized;
}

function escapeLabelValue(value: string | number | boolean): string {
  return String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n");
}

function formatLabelPairs(
  attributes: MetricAttributes,
  extraLabels?: Record<string, string>,
): string {
  const pairs: string[] = [];

  for (const [key, value] of Object.entries(attributes)) {
    pairs.push(`${sanitizeLabelName(key)}="${escapeLabelValue(value)}"`);
  }

  if (extraLabels !== undefined) {
    for (const [key, value] of Object.entries(extraLabels)) {
      pairs.push(`${sanitizeLabelName(key)}="${escapeLabelValue(value)}"`);
    }
  }

  return pairs.length === 0 ? "" : `{${pairs.join(",")}}`;
}

/**
 * Formats metrics in the standard Prometheus text exposition format (version 0.0.4).
 */
export function formatPrometheus(
  registryOrSnapshots: MetricsRegistry | readonly MetricSnapshot[],
): string {
  const snapshots =
    "getMetrics" in registryOrSnapshots ? registryOrSnapshots.getMetrics() : registryOrSnapshots;

  const lines: string[] = [];

  for (const snapshot of snapshots) {
    const metricName = sanitizeMetricName(snapshot.name);

    if (snapshot.description !== undefined && snapshot.description.length > 0) {
      lines.push(`# HELP ${metricName} ${snapshot.description.replace(/\n/g, " ")}`);
    }
    lines.push(`# TYPE ${metricName} ${snapshot.type}`);

    if (snapshot.type === "counter" || snapshot.type === "gauge") {
      for (const val of snapshot.values as readonly CounterValueSnapshot[]) {
        const labels = formatLabelPairs(val.attributes);
        lines.push(`${metricName}${labels} ${String(val.value)}`);
      }
    } else {
      for (const val of snapshot.values as readonly HistogramValueSnapshot[]) {
        // Render buckets
        for (const bucket of val.buckets) {
          const labels = formatLabelPairs(val.attributes, { le: String(bucket.boundary) });
          lines.push(`${metricName}_bucket${labels} ${String(bucket.count)}`);
        }
        // +Inf bucket equals total count
        const infLabels = formatLabelPairs(val.attributes, { le: "+Inf" });
        lines.push(`${metricName}_bucket${infLabels} ${String(val.count)}`);

        // Sum and count
        const baseLabels = formatLabelPairs(val.attributes);
        lines.push(`${metricName}_sum${baseLabels} ${String(val.sum)}`);
        lines.push(`${metricName}_count${baseLabels} ${String(val.count)}`);
      }
    }
  }

  return lines.length === 0 ? "" : `${lines.join("\n")}\n`;
}

/**
 * Creates an HTTP route handler that exposes metrics in Prometheus text format.
 */
export function createPrometheusMetricsHandler(registry: MetricsRegistry): () => HttpResponse {
  return () => {
    const text = formatPrometheus(registry);
    return Object.freeze({
      body: text,
      headers: Object.freeze({
        "content-type": "text/plain; version=0.0.4; charset=utf-8",
      }),
      statusCode: 200,
    });
  };
}
