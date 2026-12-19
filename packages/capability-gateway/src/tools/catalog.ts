import { z } from "zod";
import {
  LogsListServicesInputSchema,
  LogsQueryInputSchema,
  LogsStatsInputSchema,
  RegionMetricsInputSchema,
} from "./sample-tools.js";

export interface GatewayToolDefinition {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly inputSchema: Record<string, unknown>;
}

function toJsonSchema(schema: z.ZodType): Record<string, unknown> {
  return z.toJSONSchema(schema);
}

export const GATEWAY_TOOL_CATALOG: readonly GatewayToolDefinition[] = [
  {
    name: "sample_logs_list_services",
    title: "List Log Services",
    description:
      "List available services, total record count, and earliest/latest UTC timestamps in the sample telemetry dataset.",
    inputSchema: toJsonSchema(LogsListServicesInputSchema),
  },
  {
    name: "sample_logs_stats",
    title: "Aggregate Log Statistics",
    description:
      "Aggregate log counts and average latency grouped by service, level, error_code, or region within a <=72h window. Prefer this pushdown aggregation before fetching raw rows.",
    inputSchema: toJsonSchema(LogsStatsInputSchema),
  },
  {
    name: "sample_logs_query",
    title: "Query Raw Log Entries",
    description:
      "Fetch bounded log lines filtered by time window, service, level, error_code, or substring with cursor pagination.",
    inputSchema: toJsonSchema(LogsQueryInputSchema),
  },
  {
    name: "sample_region_metrics",
    title: "Read Regional Business Metrics",
    description:
      "Return regional active store counts, hourly revenue USD, and SLA error-rate targets for joining against service telemetry.",
    inputSchema: toJsonSchema(RegionMetricsInputSchema),
  },
];
