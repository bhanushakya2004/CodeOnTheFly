import type Database from "better-sqlite3";
import {
  type CodeValidationFinding,
  type CodeValidationStatus,
  CodeValidationStatusSchema,
  newId,
  redactText,
  sha256Hex,
} from "@codeonthefly/shared";

export interface CodeArtifactRecord {
  readonly id: string;
  readonly sha256: string;
  readonly runId: string;
  readonly step: number;
  readonly toolCallId: string;
  readonly parentArtifactId: string | null;
  readonly code: string;
  readonly sizeBytes: number;
  readonly modelId: string;
  readonly validationStatus: CodeValidationStatus;
  readonly validationFindings: CodeValidationFinding[];
  readonly createdAt: string;
}

interface ArtifactRow {
  id: string;
  sha256: string;
  run_id: string;
  step: number;
  tool_call_id: string;
  parent_artifact_id: string | null;
  code: string;
  size_bytes: number;
  model_id: string;
  validation_status: string;
  validation_findings: string;
  created_at: string;
}

const MAX_ARTIFACT_BYTES = 32 * 1024;

export class ArtifactsRepository {
  private readonly insertStmt: Database.Statement;
  private readonly updateValidationStmt: Database.Statement;
  private readonly findByIdStmt: Database.Statement;
  private readonly listByRunStmt: Database.Statement;

  constructor(private readonly db: Database.Database) {
    this.insertStmt = db.prepare(`
      INSERT INTO code_artifacts (
        id, sha256, run_id, step, tool_call_id, parent_artifact_id,
        code, size_bytes, model_id, validation_status, validation_findings, created_at
      ) VALUES (
        @id, @sha256, @run_id, @step, @tool_call_id, @parent_artifact_id,
        @code, @size_bytes, @model_id, @validation_status, @validation_findings, @created_at
      )
    `);
    this.updateValidationStmt = db.prepare(`
      UPDATE code_artifacts
      SET validation_status = @validation_status,
          validation_findings = @validation_findings
      WHERE id = @id
    `);
    this.findByIdStmt = db.prepare("SELECT * FROM code_artifacts WHERE id = ?");
    this.listByRunStmt = db.prepare(
      "SELECT * FROM code_artifacts WHERE run_id = ? ORDER BY step ASC, created_at ASC",
    );
  }

  /** Persists proposed code BEFORE static validation for complete auditability. */
  createPending(input: {
    id?: string;
    runId: string;
    step: number;
    toolCallId: string;
    parentArtifactId?: string | null;
    code: string;
    modelId: string;
  }): CodeArtifactRecord {
    const id = input.id ?? newId();
    const rawBytes = Buffer.byteLength(input.code, "utf8");
    const scrubbed = redactText(input.code, MAX_ARTIFACT_BYTES);
    const sha256 = sha256Hex(input.code);
    const createdAt = new Date().toISOString();

    this.insertStmt.run({
      id,
      sha256,
      run_id: input.runId,
      step: input.step,
      tool_call_id: input.toolCallId,
      parent_artifact_id: input.parentArtifactId ?? null,
      code: scrubbed.text,
      size_bytes: rawBytes,
      model_id: input.modelId,
      validation_status: "pending",
      validation_findings: "[]",
      created_at: createdAt,
    });

    return this.findById(id)!;
  }

  recordValidation(
    artifactId: string,
    status: Exclude<CodeValidationStatus, "pending">,
    findings: readonly CodeValidationFinding[],
  ): CodeArtifactRecord {
    this.updateValidationStmt.run({
      id: artifactId,
      validation_status: status,
      validation_findings: JSON.stringify(findings),
    });
    return this.findById(artifactId)!;
  }

  findById(id: string): CodeArtifactRecord | null {
    const row = this.findByIdStmt.get(id) as ArtifactRow | undefined;
    return row ? this.mapRow(row) : null;
  }

  listByRun(runId: string): CodeArtifactRecord[] {
    const rows = this.listByRunStmt.all(runId) as ArtifactRow[];
    return rows.map((row) => this.mapRow(row));
  }

  private mapRow(row: ArtifactRow): CodeArtifactRecord {
    return {
      id: row.id,
      sha256: row.sha256,
      runId: row.run_id,
      step: row.step,
      toolCallId: row.tool_call_id,
      parentArtifactId: row.parent_artifact_id,
      code: row.code,
      sizeBytes: row.size_bytes,
      modelId: row.model_id,
      validationStatus: CodeValidationStatusSchema.parse(row.validation_status),
      validationFindings: JSON.parse(row.validation_findings) as CodeValidationFinding[],
      createdAt: row.created_at,
    };
  }
}
