export interface SampleLogEntry {
  readonly id: string;
  readonly ts: string;
  readonly service: string;
  readonly level: "info" | "warn" | "error";
  readonly region: "us-east" | "us-west" | "eu-west";
  readonly error_code: string | null;
  readonly latency_ms: number;
  readonly msg: string;
}

export interface SampleRegionMetric {
  readonly region: "us-east" | "us-west" | "eu-west";
  readonly primary_service: string;
  readonly active_stores: number;
  readonly hourly_revenue_usd: number;
  readonly sla_target_error_rate: number;
}

/**
 * Deterministic seeded sample dataset shipped with the MVP boilerplate.
 * Demonstrates multi-step filtering, aggregation, clustering, and cross-source joins
 * inside Cloudflare Dynamic Workers without requiring external databases.
 */
export const SAMPLE_REGION_METRICS: readonly SampleRegionMetric[] = [
  {
    region: "us-east",
    primary_service: "orders-api",
    active_stores: 140,
    hourly_revenue_usd: 84_500,
    sla_target_error_rate: 0.01,
  },
  {
    region: "us-west",
    primary_service: "billing-worker",
    active_stores: 95,
    hourly_revenue_usd: 61_200,
    sla_target_error_rate: 0.01,
  },
  {
    region: "eu-west",
    primary_service: "search-api",
    active_stores: 110,
    hourly_revenue_usd: 52_800,
    sla_target_error_rate: 0.015,
  },
];

function buildSampleLogs(): SampleLogEntry[] {
  const services = [
    { name: "orders-api", region: "us-east" as const, errRate: 0.24, code: "ECONNREFUSED" },
    { name: "billing-worker", region: "us-west" as const, errRate: 0.14, code: "53300" },
    { name: "search-api", region: "eu-west" as const, errRate: 0.06, code: "ETIMEDOUT" },
    { name: "auth-service", region: "us-east" as const, errRate: 0.03, code: "JWT_EXPIRED" },
  ];

  const baseMs = Date.UTC(2026, 11, 18, 0, 0, 0);
  const logs: SampleLogEntry[] = [];
  let seq = 1;

  // 48 hours of deterministic hourly telemetry (48 * 4 * 5 = 960 records)
  for (let hour = 0; hour < 48; hour++) {
    const isRecent24h = hour >= 24;
    for (const svc of services) {
      for (let slot = 0; slot < 5; slot++) {
        const ts = new Date(baseMs + hour * 3_600_000 + slot * 600_000).toISOString();
        // Inject a clear spike in orders-api during the second 24h window
        const spikeFactor = isRecent24h && svc.name === "orders-api" ? 2.4 : 1.0;
        const hashVal = ((hour * 31 + slot * 17 + seq * 7) % 100) / 100;
        const isError = hashVal < svc.errRate * spikeFactor;
        const isWarn = !isError && hashVal < svc.errRate * spikeFactor + 0.12;

        const level: SampleLogEntry["level"] = isError
          ? "error"
          : isWarn
            ? "warn"
            : "info";

        const errorCode = isError ? svc.code : null;
        const msg =
          isError && svc.code === "ECONNREFUSED"
            ? `could not connect to server: Connection refused (host=pg-primary port=5432 req=req-${seq})`
            : isError && svc.code === "53300"
              ? `FATAL: sorry, too many clients already on pool-west-${(seq % 4) + 1}`
              : isError && svc.code === "ETIMEDOUT"
                ? `upstream search index timeout after 2500ms (shard=${seq % 8})`
                : isError
                  ? `token verification failed for session sess-${seq}`
                  : isWarn
                    ? `elevated p95 latency observed on ${svc.name}`
                    : `request completed successfully on ${svc.name}`;

        logs.push({
          id: `log_${String(seq).padStart(4, "0")}`,
          ts,
          service: svc.name,
          level,
          region: svc.region,
          error_code: errorCode,
          latency_ms: isError ? 420 + (seq % 200) : isWarn ? 180 + (seq % 80) : 24 + (seq % 45),
          msg,
        });
        seq++;
      }
    }
  }

  return logs;
}

export const SAMPLE_LOGS: readonly SampleLogEntry[] = buildSampleLogs();
