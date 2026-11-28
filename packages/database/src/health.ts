import { DatabaseNotFoundError } from "./errors.js";
import { normalizeConnectionName } from "./tokens.js";

import type {
  DatabaseConnection,
  DatabaseHealthCheck,
  DatabaseHealthStatus,
  DatabaseHealthStatusType,
} from "./contracts.js";

export interface AggregateDatabaseHealth {
  readonly connections: readonly DatabaseHealthStatus[];
  readonly healthyConnections: number;
  readonly status: DatabaseHealthStatusType;
  readonly timestamp: number;
  readonly totalConnections: number;
}

export interface DatabaseHealthChecker {
  check(name?: string, signal?: AbortSignal): Promise<DatabaseHealthStatus>;
  checkAll(signal?: AbortSignal): Promise<AggregateDatabaseHealth>;
}

export function createDatabaseHealthCheck(connection: DatabaseConnection): DatabaseHealthCheck {
  return Object.freeze({
    check(signal?: AbortSignal): Promise<DatabaseHealthStatus> {
      return connection.ping(signal);
    },
    name: connection.name,
  });
}

function computeAggregateStatus(
  statuses: readonly DatabaseHealthStatus[],
): DatabaseHealthStatusType {
  if (statuses.length === 0) {
    return "healthy";
  }

  let hasUnhealthy = false;
  let hasDegradedOrUnavailable = false;

  for (const item of statuses) {
    if (item.status === "unhealthy") {
      hasUnhealthy = true;
    } else if (item.status === "unavailable" || item.status === "degraded") {
      hasDegradedOrUnavailable = true;
    }
  }

  if (hasUnhealthy) {
    return "unhealthy";
  }

  if (hasDegradedOrUnavailable) {
    return "degraded";
  }

  return "healthy";
}

export function createDatabaseHealthChecker(
  connections: readonly DatabaseConnection[],
): DatabaseHealthChecker {
  const connectionMap = new Map<string, DatabaseConnection>();

  for (const conn of connections) {
    connectionMap.set(conn.name, conn);
  }

  return Object.freeze({
    async check(name = "default", signal?: AbortSignal): Promise<DatabaseHealthStatus> {
      const normalized = normalizeConnectionName(name);
      const conn = connectionMap.get(normalized);

      if (conn === undefined) {
        throw new DatabaseNotFoundError(normalized);
      }

      return conn.ping(signal);
    },

    async checkAll(signal?: AbortSignal): Promise<AggregateDatabaseHealth> {
      const results: DatabaseHealthStatus[] = await Promise.all(
        connections.map((conn) => conn.ping(signal)),
      );

      const healthyCount = results.filter((r) => r.status === "healthy").length;
      const status = computeAggregateStatus(results);

      return Object.freeze({
        connections: Object.freeze(results),
        healthyConnections: healthyCount,
        status,
        timestamp: Date.now(),
        totalConnections: results.length,
      });
    },
  });
}
