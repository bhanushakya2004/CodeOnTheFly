import type Database from "better-sqlite3";
import {
  type AuditDecision,
  AuditDecisionSchema,
  computeAuditEventHash,
  newId,
  redactText,
} from "@codeonthefly/shared";

export interface AuditEventRecord {
  readonly seq: number;
  readonly id: string;
  readonly ts: string;
  readonly actor: string;
  readonly action: string;
  readonly resource: string;
  readonly decision: AuditDecision;
  readonly reason: string;
  readonly runId: string | null;
  readonly traceId: string | null;
  readonly prevHash: string | null;
  readonly hash: string;
}

interface AuditRow {
  seq: number;
  id: string;
  ts: string;
  actor: string;
  action: string;
  resource: string;
  decision: string;
  reason: string;
  run_id: string | null;
  trace_id: string | null;
  prev_hash: string | null;
  hash: string;
}

export interface AuditVerificationResult {
  readonly valid: boolean;
  readonly checkedCount: number;
  readonly brokenAtSeq?: number;
  readonly reason?: string;
}

/**
 * Append-only audit repository maintaining a SHA-256 hash chain over audit_events.
 * SQLite triggers forbid updates or deletes; verifyChain() detects out-of-band tampering.
 */
export class AuditRepository {
  private readonly lastEventStmt: Database.Statement;
  private readonly nextSeqStmt: Database.Statement;
  private readonly insertStmt: Database.Statement;
  private readonly listAllStmt: Database.Statement;
  private readonly listByRunStmt: Database.Statement;

  constructor(private readonly db: Database.Database) {
    this.lastEventStmt = db.prepare(
      "SELECT seq, hash FROM audit_events ORDER BY seq DESC LIMIT 1",
    );
    this.nextSeqStmt = db.prepare(
      "SELECT COALESCE(MAX(seq), 0) + 1 AS next_seq FROM audit_events",
    );
    this.insertStmt = db.prepare(`
      INSERT INTO audit_events (
        seq, id, ts, actor, action, resource, decision, reason, run_id, trace_id, prev_hash, hash
      ) VALUES (
        @seq, @id, @ts, @actor, @action, @resource, @decision, @reason, @run_id, @trace_id, @prev_hash, @hash
      )
    `);
    this.listAllStmt = db.prepare("SELECT * FROM audit_events ORDER BY seq ASC");
    this.listByRunStmt = db.prepare(
      "SELECT * FROM audit_events WHERE run_id = ? ORDER BY seq ASC",
    );
  }

  append(input: {
    actor: string;
    action: string;
    resource: string;
    decision: AuditDecision;
    reason: string;
    runId?: string | null;
    traceId?: string | null;
    ts?: string;
  }): AuditEventRecord {
    const appendTx = this.db.transaction((): AuditEventRecord => {
      const last = this.lastEventStmt.get() as
        | { seq: number; hash: string }
        | undefined;
      const { next_seq: nextSeq } = this.nextSeqStmt.get() as { next_seq: number };
      const prevHash = last?.hash ?? null;
      const id = newId();
      const ts = input.ts ?? new Date().toISOString();
      const safeReason = redactText(input.reason, 1024).text;
      const runId = input.runId ?? null;
      const traceId = input.traceId ?? null;

      const hash = computeAuditEventHash(prevHash, {
        seq: nextSeq,
        id,
        ts,
        actor: input.actor,
        action: input.action,
        resource: input.resource,
        decision: input.decision,
        reason: safeReason,
        runId,
        traceId,
      });

      this.insertStmt.run({
        seq: nextSeq,
        id,
        ts,
        actor: input.actor,
        action: input.action,
        resource: input.resource,
        decision: input.decision,
        reason: safeReason,
        run_id: runId,
        trace_id: traceId,
        prev_hash: prevHash,
        hash,
      });

      return {
        seq: nextSeq,
        id,
        ts,
        actor: input.actor,
        action: input.action,
        resource: input.resource,
        decision: input.decision,
        reason: safeReason,
        runId,
        traceId,
        prevHash,
        hash,
      };
    });

    return appendTx.immediate();
  }

  listAll(): AuditEventRecord[] {
    const rows = this.listAllStmt.all() as AuditRow[];
    return rows.map((row) => this.mapRow(row));
  }

  listByRun(runId: string): AuditEventRecord[] {
    const rows = this.listByRunStmt.all(runId) as AuditRow[];
    return rows.map((row) => this.mapRow(row));
  }

  verifyChain(): AuditVerificationResult {
    const events = this.listAll();
    let expectedPrevHash: string | null = null;

    for (const event of events) {
      if (event.prevHash !== expectedPrevHash) {
        return {
          valid: false,
          checkedCount: events.length,
          brokenAtSeq: event.seq,
          reason: "prev_hash mismatch in audit chain",
        };
      }

      const recomputed = computeAuditEventHash(event.prevHash, {
        seq: event.seq,
        id: event.id,
        ts: event.ts,
        actor: event.actor,
        action: event.action,
        resource: event.resource,
        decision: event.decision,
        reason: event.reason,
        runId: event.runId,
        traceId: event.traceId,
      });

      if (recomputed !== event.hash) {
        return {
          valid: false,
          checkedCount: events.length,
          brokenAtSeq: event.seq,
          reason: "hash mismatch in audit chain",
        };
      }
      expectedPrevHash = event.hash;
    }

    return {
      valid: true,
      checkedCount: events.length,
    };
  }

  private mapRow(row: AuditRow): AuditEventRecord {
    return {
      seq: row.seq,
      id: row.id,
      ts: row.ts,
      actor: row.actor,
      action: row.action,
      resource: row.resource,
      decision: AuditDecisionSchema.parse(row.decision),
      reason: row.reason,
      runId: row.run_id,
      traceId: row.trace_id,
      prevHash: row.prev_hash,
      hash: row.hash,
    };
  }
}
