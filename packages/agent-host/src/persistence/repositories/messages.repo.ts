import type Database from "better-sqlite3";
import {
  type MessageRole,
  MessageRoleSchema,
  newId,
  redactText,
} from "@codeonthefly/shared";

export interface MessageRecord {
  readonly id: string;
  readonly conversationId: string;
  readonly runId: string | null;
  readonly role: MessageRole;
  readonly content: string;
  readonly contentRedacted: boolean;
  readonly tokenEstimate: number;
  readonly createdAt: string;
}

interface MessageRow {
  id: string;
  conversation_id: string;
  run_id: string | null;
  role: string;
  content: string;
  content_redacted: number;
  token_estimate: number;
  created_at: string;
}

const MAX_PERSISTED_MESSAGE_BYTES = 64 * 1024;

/** Rough character-based token estimate (~4 chars/token) for context budgeting. */
export function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

export class MessagesRepository {
  private readonly insertStmt: Database.Statement;
  private readonly listByConversationStmt: Database.Statement;
  private readonly listRecentStmt: Database.Statement;

  constructor(private readonly db: Database.Database) {
    this.insertStmt = db.prepare(`
      INSERT INTO messages (
        id, conversation_id, run_id, role, content, content_redacted, token_estimate, created_at
      ) VALUES (
        @id, @conversation_id, @run_id, @role, @content, @content_redacted, @token_estimate, @created_at
      )
    `);
    this.listByConversationStmt = db.prepare(`
      SELECT id, conversation_id, run_id, role, content, content_redacted, token_estimate, created_at
      FROM messages
      WHERE conversation_id = ?
      ORDER BY created_at ASC, rowid ASC
    `);
    this.listRecentStmt = db.prepare(`
      SELECT id, conversation_id, run_id, role, content, content_redacted, token_estimate, created_at
      FROM messages
      WHERE conversation_id = ?
      ORDER BY created_at DESC, rowid DESC
      LIMIT ?
    `);
  }

  append(input: {
    id?: string;
    conversationId: string;
    runId?: string | null;
    role: MessageRole;
    content: string;
    createdAt?: string;
  }): MessageRecord {
    const scrubbed = redactText(input.content, MAX_PERSISTED_MESSAGE_BYTES);
    const record: MessageRecord = {
      id: input.id ?? newId(),
      conversationId: input.conversationId,
      runId: input.runId ?? null,
      role: input.role,
      content: scrubbed.text,
      contentRedacted: scrubbed.redacted,
      tokenEstimate: estimateTokens(scrubbed.text),
      createdAt: input.createdAt ?? new Date().toISOString(),
    };

    this.insertStmt.run({
      id: record.id,
      conversation_id: record.conversationId,
      run_id: record.runId,
      role: record.role,
      content: record.content,
      content_redacted: record.contentRedacted ? 1 : 0,
      token_estimate: record.tokenEstimate,
      created_at: record.createdAt,
    });

    return record;
  }

  listByConversation(conversationId: string): MessageRecord[] {
    const rows = this.listByConversationStmt.all(conversationId) as MessageRow[];
    return rows.map((row) => this.mapRow(row));
  }

  listRecent(conversationId: string, limit: number): MessageRecord[] {
    const rows = this.listRecentStmt.all(conversationId, limit) as MessageRow[];
    return rows.reverse().map((row) => this.mapRow(row));
  }

  private mapRow(row: MessageRow): MessageRecord {
    return {
      id: row.id,
      conversationId: row.conversation_id,
      runId: row.run_id,
      role: MessageRoleSchema.parse(row.role),
      content: row.content,
      contentRedacted: row.content_redacted === 1,
      tokenEstimate: row.token_estimate,
      createdAt: row.created_at,
    };
  }
}
