import type Database from "better-sqlite3";
import {
  type ErrorClass,
  ErrorClassSchema,
  type ExecutionStatus,
  ExecutionStatusSchema,
  newId,
  redactText,
  type SubcallTraceEntry,
} from "@codeonthefly/shared";

export interface ExecutionRecord {
  readonly id: string;
  readonly artifactId: string;
  readonly runId: string;
  readonly executor: string;
  readonly status: ExecutionStatus;
  readonly durationMs: number;
  readonly sandboxDurationMs: number | null;
  readonly resultBytes: number;
  readonly resultTruncated: boolean;
  readonly resultPreview: string | null;
  readonly logsBytes: number;
  readonly errorClass: ErrorClass | null;
  readonly errorMessage: string | null;
  readonly subcalls: number;
  readonly subcallTrace: readonly SubcallTraceEntry[];
  readonly logsPreview: string;
  readonly createdAt: string;
}

interface ExecutionRow {
  id: string;
  artifact_id: string;
  run_id: string;
  executor: string;
  status: string;
  duration_ms: number;
  sandbox_duration_ms: number | null;
  result_bytes: number;
  result_truncated: number;
  result_preview: string | null;
  logs_bytes: number;
  error_class: string | null;
  error_message: string | null;
  subcalls: number;
  subcall_trace_json?: string;
  logs_preview?: string;
  created_at: string;
}

export class ExecutionsRepository {
  private readonly insertStmt: Database.Statement;
  private readonly findByIdStmt: Database.Statement;
  private readonly listByRunStmt: Database.Statement;

  constructor(private readonly db: Database.Database) {
    this.insertStmt = db.prepare(`
      INSERT INTO executions (
        id, artifact_id, run_id, executor, status, duration_ms, sandbox_duration_ms,
        result_bytes, result_truncated, result_preview, logs_bytes,
        error_class, error_message, subcalls, subcall_trace_json, logs_preview, created_at
      ) VALUES (
        @id, @artifact_id, @run_id, @executor, @status, @duration_ms, @sandbox_duration_ms,
        @result_bytes, @result_truncated, @result_preview, @logs_bytes,
        @error_class, @error_message, @subcalls, @subcall_trace_json, @logs_preview, @created_at
      )
    `);
    this.findByIdStmt = db.prepare("SELECT * FROM executions WHERE id = ?");
    this.listByRunStmt = db.prepare(
      "SELECT * FROM executions WHERE run_id = ? ORDER BY created_at ASC",
    );
  }

  record(input: {
    id?: string;
    artifactId: string;
    runId: string;
    executor: string;
    status: ExecutionStatus;
    durationMs: number;
    sandboxDurationMs?: number | null;
    resultBytes: number;
    resultTruncated: boolean;
    resultPreview?: string | null;
    logsBytes: number;
    errorClass?: ErrorClass | null;
    errorMessage?: string | null;
    subcalls?: number;
    subcallTrace?: readonly SubcallTraceEntry[];
    logsPreview?: string;
  }): ExecutionRecord {
    const id = input.id ?? newId();
    const createdAt = new Date().toISOString();
    const safePreview =
      input.resultPreview !== undefined && input.resultPreview !== null
        ? redactText(input.resultPreview, 512).text
        : null;
    const safeError =
      input.errorMessage !== undefined && input.errorMessage !== null
        ? redactText(input.errorMessage, 1024).text
        : null;
    const safeLogs =
      input.logsPreview !== undefined && input.logsPreview.length > 0
        ? redactText(input.logsPreview, 2048).text
        : "";
    const safeTraceJson = JSON.stringify(input.subcallTrace ?? []);

    this.insertStmt.run({
      id,
      artifact_id: input.artifactId,
      run_id: input.runId,
      executor: input.executor,
      status: input.status,
      duration_ms: input.durationMs,
      sandbox_duration_ms: input.sandboxDurationMs ?? null,
      result_bytes: input.resultBytes,
      result_truncated: input.resultTruncated ? 1 : 0,
      result_preview: safePreview,
      logs_bytes: input.logsBytes,
      error_class: input.errorClass ?? null,
      error_message: safeError,
      subcalls: input.subcalls ?? 0,
      subcall_trace_json: safeTraceJson,
      logs_preview: safeLogs,
      created_at: createdAt,
    });

    return this.findById(id)!;
  }

  findById(id: string): ExecutionRecord | null {
    const row = this.findByIdStmt.get(id) as ExecutionRow | undefined;
    return row ? this.mapRow(row) : null;
  }

  listByRun(runId: string): ExecutionRecord[] {
    const rows = this.listByRunStmt.all(runId) as ExecutionRow[];
    return rows.map((row) => this.mapRow(row));
  }

  private mapRow(row: ExecutionRow): ExecutionRecord {
    return {
      id: row.id,
      artifactId: row.artifact_id,
      runId: row.run_id,
      executor: row.executor,
      status: ExecutionStatusSchema.parse(row.status),
      durationMs: row.duration_ms,
      sandboxDurationMs: row.sandbox_duration_ms,
      resultBytes: row.result_bytes,
      resultTruncated: row.result_truncated === 1,
      resultPreview: row.result_preview,
      logsBytes: row.logs_bytes,
      errorClass: row.error_class ? ErrorClassSchema.parse(row.error_class) : null,
      errorMessage: row.error_message,
      subcalls: row.subcalls,
      subcallTrace: parseSubcallTrace(row.subcall_trace_json),
      logsPreview: row.logs_preview ?? "",
      createdAt: row.created_at,
    };
  }
}

function parseSubcallTrace(raw: string | undefined): SubcallTraceEntry[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as SubcallTraceEntry[]) : [];
  } catch {
    return [];
  }
}
