import { z } from "zod";
import { SAMPLE_LOGS, SAMPLE_REGION_METRICS } from "../data/sample-dataset.js";
import { buildErrorEnvelope, buildSuccessEnvelope } from "../policy/envelope.js";
import type { AuthenticatedCaller } from "../policy/guards.js";

const MAX_TIME_WINDOW_MS = 72 * 3600 * 1000;

export const LogsListServicesInputSchema = z.object({});

export const LogsStatsInputSchema = z.object({
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  group_by: z
    .array(z.enum(["service", "level", "error_code", "region"]))
    .min(1)
    .max(4)
    .default(["service"]),
  filter: z
    .object({
      service: z.string().min(1).optional(),
      level: z.enum(["info", "warn", "error"]).optional(),
      error_code: z.array(z.string().min(1)).optional(),
      contains: z.string().min(1).optional(),
    })
    .optional(),
});

export const LogsQueryInputSchema = z.object({
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  service: z.string().min(1).optional(),
  level: z.enum(["info", "warn", "error"]).optional(),
  error_code: z.array(z.string().min(1)).optional(),
  contains: z.string().min(1).optional(),
  limit: z.number().int().min(1).max(5000).default(100),
  cursor: z.string().optional(),
});

export const RegionMetricsInputSchema = z.object({
  region: z.enum(["us-east", "us-west", "eu-west"]).optional(),
  limit: z.number().int().min(1).max(100).default(20),
});

function validateTimeRange(
  fromIso: string | undefined,
  toIso: string | undefined,
): { ok: true; fromMs?: number; toMs?: number } | { ok: false; message: string } {
  const fromMs = fromIso ? Date.parse(fromIso) : undefined;
  const toMs = toIso ? Date.parse(toIso) : undefined;

  if (fromMs !== undefined && toMs !== undefined) {
    if (toMs < fromMs) {
      return { ok: false, message: "'to' timestamp must be >= 'from' timestamp" };
    }
    if (toMs - fromMs > MAX_TIME_WINDOW_MS) {
      return {
        ok: false,
        message: "Requested time window exceeds 72h Gateway limit",
      };
    }
  }
  return {
    ok: true,
    ...(fromMs !== undefined ? { fromMs } : {}),
    ...(toMs !== undefined ? { toMs } : {}),
  };
}

function applyLogFilters(options: {
  fromMs?: number;
  toMs?: number;
  service?: string;
  level?: "info" | "warn" | "error";
  error_code?: readonly string[];
  contains?: string;
}) {
  return SAMPLE_LOGS.filter((entry) => {
    const tsMs = Date.parse(entry.ts);
    if (options.fromMs !== undefined && tsMs < options.fromMs) return false;
    if (options.toMs !== undefined && tsMs >= options.toMs) return false;
    if (options.service !== undefined && entry.service !== options.service) return false;
    if (options.level !== undefined && entry.level !== options.level) return false;
    if (
      options.error_code !== undefined &&
      options.error_code.length > 0 &&
      (entry.error_code === null || !options.error_code.includes(entry.error_code))
    ) {
      return false;
    }
    if (
      options.contains !== undefined &&
      !entry.msg.toLowerCase().includes(options.contains.toLowerCase())
    ) {
      return false;
    }
    return true;
  });
}

export function executeGatewayTool(
  toolName: string,
  rawArgs: unknown,
  caller: AuthenticatedCaller,
) {
  const started = performance.now();

  if (toolName === "sample_logs_list_services") {
    const parsed = LogsListServicesInputSchema.safeParse(rawArgs ?? {});
    if (!parsed.success) {
      return buildErrorEnvelope({
        errorClass: "model_malformed",
        message: parsed.error.message,
      });
    }

    const services = [...new Set(SAMPLE_LOGS.map((l) => l.service))].sort();
    const earliest = SAMPLE_LOGS[0]?.ts ?? null;
    const latest = SAMPLE_LOGS.at(-1)?.ts ?? null;

    return buildSuccessEnvelope({
      data: {
        services,
        total_records: SAMPLE_LOGS.length,
        time_range: { earliest, latest },
      },
      rowCount: services.length,
      durationMs: Math.round(performance.now() - started),
    });
  }

  if (toolName === "sample_logs_stats") {
    const parsed = LogsStatsInputSchema.safeParse(rawArgs ?? {});
    if (!parsed.success) {
      return buildErrorEnvelope({
        errorClass: "model_malformed",
        message: parsed.error.message,
      });
    }

    const range = validateTimeRange(parsed.data.from, parsed.data.to);
    if (!range.ok) {
      return buildErrorEnvelope({
        errorClass: "connector_limit",
        message: range.message,
        hint: "Query at most 72 hours per call.",
      });
    }

    const matched = applyLogFilters({
      ...(range.fromMs !== undefined ? { fromMs: range.fromMs } : {}),
      ...(range.toMs !== undefined ? { toMs: range.toMs } : {}),
      ...(parsed.data.filter?.service !== undefined
        ? { service: parsed.data.filter.service }
        : {}),
      ...(parsed.data.filter?.level !== undefined
        ? { level: parsed.data.filter.level }
        : {}),
      ...(parsed.data.filter?.error_code !== undefined
        ? { error_code: parsed.data.filter.error_code }
        : {}),
      ...(parsed.data.filter?.contains !== undefined
        ? { contains: parsed.data.filter.contains }
        : {}),
    });

    const buckets = new Map<
      string,
      { key: Record<string, string | null>; count: number; avg_latency_ms: number; total_latency: number }
    >();

    for (const row of matched) {
      const keyObj: Record<string, string | null> = {};
      for (const dim of parsed.data.group_by) {
        keyObj[dim] = row[dim];
      }
      const keyStr = JSON.stringify(keyObj);
      const existing = buckets.get(keyStr);
      if (existing) {
        existing.count += 1;
        existing.total_latency += row.latency_ms;
        existing.avg_latency_ms = Math.round(existing.total_latency / existing.count);
      } else {
        buckets.set(keyStr, {
          key: keyObj,
          count: 1,
          total_latency: row.latency_ms,
          avg_latency_ms: row.latency_ms,
        });
      }
    }

    const groups = [...buckets.values()]
      .sort((a, b) => b.count - a.count)
      .slice(0, caller.maxRows)
      .map(({ key, count, avg_latency_ms }) => ({ key, count, avg_latency_ms }));

    return buildSuccessEnvelope({
      data: groups,
      rowCount: groups.length,
      truncated: buckets.size > caller.maxRows,
      ...(buckets.size > caller.maxRows ? { truncationReason: "row_cap" as const } : {}),
      durationMs: Math.round(performance.now() - started),
    });
  }

  if (toolName === "sample_logs_query") {
    const parsed = LogsQueryInputSchema.safeParse(rawArgs ?? {});
    if (!parsed.success) {
      return buildErrorEnvelope({
        errorClass: "model_malformed",
        message: parsed.error.message,
      });
    }

    const range = validateTimeRange(parsed.data.from, parsed.data.to);
    if (!range.ok) {
      return buildErrorEnvelope({
        errorClass: "connector_limit",
        message: range.message,
        hint: "Query at most 72 hours per call.",
      });
    }

    const matched = applyLogFilters({
      ...(range.fromMs !== undefined ? { fromMs: range.fromMs } : {}),
      ...(range.toMs !== undefined ? { toMs: range.toMs } : {}),
      ...(parsed.data.service !== undefined ? { service: parsed.data.service } : {}),
      ...(parsed.data.level !== undefined ? { level: parsed.data.level } : {}),
      ...(parsed.data.error_code !== undefined
        ? { error_code: parsed.data.error_code }
        : {}),
      ...(parsed.data.contains !== undefined ? { contains: parsed.data.contains } : {}),
    });

    const offset = parsed.data.cursor
      ? Math.max(0, Number.parseInt(parsed.data.cursor, 10) || 0)
      : 0;
    const effectiveLimit = Math.min(parsed.data.limit, caller.maxRows);
    const candidateSlice = matched.slice(offset, offset + effectiveLimit);

    // Enforce caller.maxBytes cleanly by fitting as many rows as stay safely under the cap
    const byteBudget = Math.max(2048, caller.maxBytes - 1024);
    const fitted: typeof candidateSlice = [];
    let approxBytes = 2;
    let byteCapped = false;
    for (const row of candidateSlice) {
      const rowBytes = Buffer.byteLength(JSON.stringify(row), "utf8") + 1;
      if (fitted.length > 0 && approxBytes + rowBytes > byteBudget) {
        byteCapped = true;
        break;
      }
      fitted.push(row);
      approxBytes += rowBytes;
    }

    const hasMore = offset + fitted.length < matched.length;
    const rowCapped = parsed.data.limit > caller.maxRows && hasMore;
    const truncated = byteCapped || rowCapped;

    return buildSuccessEnvelope({
      data: fitted,
      rowCount: fitted.length,
      truncated,
      ...(truncated
        ? { truncationReason: byteCapped ? ("byte_cap" as const) : ("row_cap" as const) }
        : {}),
      nextCursor: hasMore ? String(offset + fitted.length) : null,
      durationMs: Math.round(performance.now() - started),
    });
  }

  if (toolName === "sample_region_metrics") {
    const parsed = RegionMetricsInputSchema.safeParse(rawArgs ?? {});
    if (!parsed.success) {
      return buildErrorEnvelope({
        errorClass: "model_malformed",
        message: parsed.error.message,
      });
    }

    const rows = SAMPLE_REGION_METRICS.filter(
      (r) => parsed.data.region === undefined || r.region === parsed.data.region,
    ).slice(0, Math.min(parsed.data.limit, caller.maxRows));

    return buildSuccessEnvelope({
      data: rows,
      rowCount: rows.length,
      durationMs: Math.round(performance.now() - started),
    });
  }

  return buildErrorEnvelope({
    errorClass: "connector_denied",
    message: `Unknown tool: ${toolName}`,
  });
}
