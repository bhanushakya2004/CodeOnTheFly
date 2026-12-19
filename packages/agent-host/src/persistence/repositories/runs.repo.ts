import type Database from "better-sqlite3";
import {
  type ErrorClass,
  ErrorClassSchema,
  type ModelEffort,
  type ModelProvider,
  type RunStatus,
  RunStatusSchema,
  type TokenUsage,
  type Variant,
  VariantSchema,
  newId,
} from "@codeonthefly/shared";

export interface RunRecord {
  readonly id: string;
  readonly conversationId: string;
  readonly threadId: string;
  readonly traceId: string;
  readonly variant: Variant;
  readonly modelProvider: ModelProvider;
  readonly modelId: string;
  readonly modelEffort: ModelEffort;
  readonly modelIsFable: boolean;
  readonly status: RunStatus;
  readonly startedAt: string;
  readonly endedAt: string | null;
  readonly modelCalls: number;
  readonly toolCalls: number;
  readonly codeExecutions: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheWriteTokens: number;
  readonly errorClass: ErrorClass | null;
}

interface RunRow {
  id: string;
  conversation_id: string;
  thread_id: string;
  trace_id: string;
  variant: string;
  model_provider: string;
  model_id: string;
  model_effort: string;
  model_is_fable: number;
  status: string;
  started_at: string;
  ended_at: string | null;
  model_calls: number;
  tool_calls: number;
  code_executions: number;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  error_class: string | null;
}

export class RunsRepository {
  private readonly insertStmt: Database.Statement;
  private readonly getByIdStmt: Database.Statement;
  private readonly listByConversationStmt: Database.Statement;
  private readonly finalizeStmt: Database.Statement;

  constructor(private readonly db: Database.Database) {
    this.insertStmt = db.prepare(`
      INSERT INTO runs (
        id, conversation_id, thread_id, trace_id, variant,
        model_provider, model_id, model_effort, model_is_fable,
        status, started_at
      ) VALUES (
        @id, @conversation_id, @thread_id, @trace_id, @variant,
        @model_provider, @model_id, @model_effort, @model_is_fable,
        @status, @started_at
      )
    `);
    this.getByIdStmt = db.prepare("SELECT * FROM runs WHERE id = ?");
    this.listByConversationStmt = db.prepare(
      "SELECT * FROM runs WHERE conversation_id = ? ORDER BY started_at DESC LIMIT ?",
    );
    this.finalizeStmt = db.prepare(`
      UPDATE runs
      SET status = @status,
          ended_at = @ended_at,
          model_calls = @model_calls,
          tool_calls = @tool_calls,
          code_executions = @code_executions,
          input_tokens = @input_tokens,
          output_tokens = @output_tokens,
          cache_read_tokens = @cache_read_tokens,
          cache_write_tokens = @cache_write_tokens,
          error_class = @error_class
      WHERE id = @id
    `);
  }

  create(input: {
    id?: string;
    conversationId: string;
    threadId: string;
    traceId: string;
    variant: Variant;
    modelProvider: ModelProvider;
    modelId: string;
    modelEffort: ModelEffort;
    modelIsFable: boolean;
    startedAt?: string;
  }): RunRecord {
    const id = input.id ?? newId();
    const startedAt = input.startedAt ?? new Date().toISOString();

    this.insertStmt.run({
      id,
      conversation_id: input.conversationId,
      thread_id: input.threadId,
      trace_id: input.traceId,
      variant: input.variant,
      model_provider: input.modelProvider,
      model_id: input.modelId,
      model_effort: input.modelEffort,
      model_is_fable: input.modelIsFable ? 1 : 0,
      status: "running",
      started_at: startedAt,
    });

    return this.findById(id)!;
  }

  findById(id: string): RunRecord | null {
    const row = this.getByIdStmt.get(id) as RunRow | undefined;
    return row ? this.mapRow(row) : null;
  }

  listByConversation(conversationId: string, limit = 50): RunRecord[] {
    const rows = this.listByConversationStmt.all(conversationId, limit) as RunRow[];
    return rows.map((row) => this.mapRow(row));
  }

  complete(input: {
    runId: string;
    status: Exclude<RunStatus, "running">;
    modelCalls: number;
    toolCalls?: number;
    codeExecutions?: number;
    usage: TokenUsage;
    errorClass?: ErrorClass | null;
    endedAt?: string;
  }): RunRecord {
    this.finalizeStmt.run({
      id: input.runId,
      status: input.status,
      ended_at: input.endedAt ?? new Date().toISOString(),
      model_calls: input.modelCalls,
      tool_calls: input.toolCalls ?? 0,
      code_executions: input.codeExecutions ?? 0,
      input_tokens: input.usage.inputTokens,
      output_tokens: input.usage.outputTokens,
      cache_read_tokens: input.usage.cacheReadTokens,
      cache_write_tokens: input.usage.cacheWriteTokens,
      error_class: input.errorClass ?? null,
    });
    return this.findById(input.runId)!;
  }

  private mapRow(row: RunRow): RunRecord {
    return {
      id: row.id,
      conversationId: row.conversation_id,
      threadId: row.thread_id,
      traceId: row.trace_id,
      variant: VariantSchema.parse(row.variant),
      modelProvider: row.model_provider as ModelProvider,
      modelId: row.model_id,
      modelEffort: row.model_effort as ModelEffort,
      modelIsFable: row.model_is_fable === 1,
      status: RunStatusSchema.parse(row.status),
      startedAt: row.started_at,
      endedAt: row.ended_at,
      modelCalls: row.model_calls,
      toolCalls: row.tool_calls,
      codeExecutions: row.code_executions,
      inputTokens: row.input_tokens,
      outputTokens: row.output_tokens,
      cacheReadTokens: row.cache_read_tokens,
      cacheWriteTokens: row.cache_write_tokens,
      errorClass: row.error_class ? ErrorClassSchema.parse(row.error_class) : null,
    };
  }
}
