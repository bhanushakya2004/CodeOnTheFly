import type Database from "better-sqlite3";

export interface Migration {
  readonly version: number;
  readonly name: string;
  readonly sql: string;
}

export const HARNESS_MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    name: "phase1_core_tables",
    sql: `
      CREATE TABLE IF NOT EXISTS conversations (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        title TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('active', 'archived', 'deleted')),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_conversations_user_updated
        ON conversations (user_id, updated_at DESC);

      CREATE TABLE IF NOT EXISTS runs (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        thread_id TEXT NOT NULL,
        trace_id TEXT NOT NULL,
        variant TEXT NOT NULL CHECK (variant IN ('A_traditional', 'B_filtering', 'C_codemode', 'hybrid')),
        model_provider TEXT NOT NULL,
        model_id TEXT NOT NULL,
        model_effort TEXT NOT NULL,
        model_is_fable INTEGER NOT NULL DEFAULT 0 CHECK (model_is_fable IN (0, 1)),
        status TEXT NOT NULL CHECK (status IN ('running', 'interrupted', 'succeeded', 'failed', 'budget_exhausted')),
        started_at TEXT NOT NULL,
        ended_at TEXT,
        model_calls INTEGER NOT NULL DEFAULT 0 CHECK (model_calls >= 0),
        tool_calls INTEGER NOT NULL DEFAULT 0 CHECK (tool_calls >= 0),
        code_executions INTEGER NOT NULL DEFAULT 0 CHECK (code_executions >= 0),
        input_tokens INTEGER NOT NULL DEFAULT 0 CHECK (input_tokens >= 0),
        output_tokens INTEGER NOT NULL DEFAULT 0 CHECK (output_tokens >= 0),
        cache_read_tokens INTEGER NOT NULL DEFAULT 0 CHECK (cache_read_tokens >= 0),
        cache_write_tokens INTEGER NOT NULL DEFAULT 0 CHECK (cache_write_tokens >= 0),
        error_class TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_runs_conversation_started
        ON runs (conversation_id, started_at DESC);

      CREATE INDEX IF NOT EXISTS idx_runs_trace_id
        ON runs (trace_id);

      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        run_id TEXT REFERENCES runs(id) ON DELETE SET NULL,
        role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system_note')),
        content TEXT NOT NULL,
        content_redacted INTEGER NOT NULL DEFAULT 0 CHECK (content_redacted IN (0, 1)),
        token_estimate INTEGER NOT NULL DEFAULT 0 CHECK (token_estimate >= 0),
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_messages_conversation_created
        ON messages (conversation_id, created_at ASC, id ASC);

      CREATE TABLE IF NOT EXISTS audit_events (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        id TEXT NOT NULL UNIQUE,
        ts TEXT NOT NULL,
        actor TEXT NOT NULL,
        action TEXT NOT NULL,
        resource TEXT NOT NULL,
        decision TEXT NOT NULL CHECK (decision IN ('allow', 'deny', 'n/a')),
        reason TEXT NOT NULL,
        run_id TEXT REFERENCES runs(id) ON DELETE SET NULL,
        trace_id TEXT,
        prev_hash TEXT,
        hash TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_audit_events_run_seq
        ON audit_events (run_id, seq ASC);

      CREATE TRIGGER IF NOT EXISTS trg_audit_events_no_update
      BEFORE UPDATE ON audit_events
      BEGIN
        SELECT RAISE(ABORT, 'audit_events is append-only');
      END;

      CREATE TRIGGER IF NOT EXISTS trg_audit_events_no_delete
      BEFORE DELETE ON audit_events
      BEGIN
        SELECT RAISE(ABORT, 'audit_events is append-only');
      END;
    `,
  },
  {
    version: 2,
    name: "codemode_artifacts_and_executions",
    sql: `
      CREATE TABLE IF NOT EXISTS code_artifacts (
        id TEXT PRIMARY KEY,
        sha256 TEXT NOT NULL,
        run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
        step INTEGER NOT NULL CHECK (step >= 0),
        tool_call_id TEXT NOT NULL,
        parent_artifact_id TEXT REFERENCES code_artifacts(id) ON DELETE SET NULL,
        code TEXT NOT NULL,
        size_bytes INTEGER NOT NULL CHECK (size_bytes >= 0),
        model_id TEXT NOT NULL,
        validation_status TEXT NOT NULL CHECK (validation_status IN ('pending', 'passed', 'rejected')),
        validation_findings TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_code_artifacts_run_step
        ON code_artifacts (run_id, step ASC);

      CREATE INDEX IF NOT EXISTS idx_code_artifacts_sha256
        ON code_artifacts (sha256);

      CREATE TABLE IF NOT EXISTS executions (
        id TEXT PRIMARY KEY,
        artifact_id TEXT NOT NULL REFERENCES code_artifacts(id) ON DELETE CASCADE,
        run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
        executor TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('completed', 'error', 'timeout', 'limit_exceeded')),
        duration_ms INTEGER NOT NULL CHECK (duration_ms >= 0),
        sandbox_duration_ms INTEGER,
        result_bytes INTEGER NOT NULL CHECK (result_bytes >= 0),
        result_truncated INTEGER NOT NULL DEFAULT 0 CHECK (result_truncated IN (0, 1)),
        result_preview TEXT,
        logs_bytes INTEGER NOT NULL DEFAULT 0 CHECK (logs_bytes >= 0),
        error_class TEXT,
        error_message TEXT,
        subcalls INTEGER NOT NULL DEFAULT 0 CHECK (subcalls >= 0),
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_executions_run_created
        ON executions (run_id, created_at ASC);
    `,
  },
  {
    version: 3,
    name: "executions_subcall_trace_and_logs",
    sql: `
      ALTER TABLE executions ADD COLUMN subcall_trace_json TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE executions ADD COLUMN logs_preview TEXT NOT NULL DEFAULT '';
    `,
  },
];

/** Applies pending schema migrations inside individual transactions. */
export function runMigrations(
  db: Database.Database,
  migrations: readonly Migration[] = HARNESS_MIGRATIONS,
): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  const appliedStmt = db.prepare<[], { version: number }>(
    "SELECT version FROM schema_migrations",
  );
  const appliedVersions = new Set(appliedStmt.all().map((row) => row.version));

  const insertMigration = db.prepare(
    "INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)",
  );

  for (const migration of migrations) {
    if (appliedVersions.has(migration.version)) {
      continue;
    }

    const applyOne = db.transaction(() => {
      db.exec(migration.sql);
      insertMigration.run(migration.version, migration.name, new Date().toISOString());
    });
    applyOne();
  }
}
