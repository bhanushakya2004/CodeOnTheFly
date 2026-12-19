import type Database from "better-sqlite3";
import {
  type ConversationStatus,
  ConversationStatusSchema,
  newId,
} from "@codeonthefly/shared";

export interface ConversationRecord {
  readonly id: string;
  readonly userId: string;
  readonly title: string;
  readonly status: ConversationStatus;
  readonly createdAt: string;
  readonly updatedAt: string;
}

interface ConversationRow {
  id: string;
  user_id: string;
  title: string;
  status: string;
  created_at: string;
  updated_at: string;
}

export class ConversationsRepository {
  private readonly insertStmt: Database.Statement;
  private readonly getByIdStmt: Database.Statement;
  private readonly listByUserStmt: Database.Statement;
  private readonly touchStmt: Database.Statement;
  private readonly updateStatusStmt: Database.Statement;

  constructor(private readonly db: Database.Database) {
    this.insertStmt = db.prepare(`
      INSERT INTO conversations (id, user_id, title, status, created_at, updated_at)
      VALUES (@id, @user_id, @title, @status, @created_at, @updated_at)
    `);
    this.getByIdStmt = db.prepare(
      "SELECT id, user_id, title, status, created_at, updated_at FROM conversations WHERE id = ?",
    );
    this.listByUserStmt = db.prepare(`
      SELECT id, user_id, title, status, created_at, updated_at
      FROM conversations
      WHERE user_id = ? AND status != 'deleted'
      ORDER BY updated_at DESC
      LIMIT ?
    `);
    this.touchStmt = db.prepare(
      "UPDATE conversations SET updated_at = ? WHERE id = ?",
    );
    this.updateStatusStmt = db.prepare(
      "UPDATE conversations SET status = ?, updated_at = ? WHERE id = ?",
    );
  }

  create(input: {
    id?: string;
    userId: string;
    title: string;
    status?: ConversationStatus;
  }): ConversationRecord {
    const now = new Date().toISOString();
    const record: ConversationRecord = {
      id: input.id ?? newId(),
      userId: input.userId,
      title: input.title.trim().slice(0, 120) || "Untitled conversation",
      status: input.status ?? "active",
      createdAt: now,
      updatedAt: now,
    };

    this.insertStmt.run({
      id: record.id,
      user_id: record.userId,
      title: record.title,
      status: record.status,
      created_at: record.createdAt,
      updated_at: record.updatedAt,
    });
    return record;
  }

  findById(id: string): ConversationRecord | null {
    const row = this.getByIdStmt.get(id) as ConversationRow | undefined;
    return row ? this.mapRow(row) : null;
  }

  getOrCreate(input: {
    conversationId?: string;
    userId: string;
    titleHint: string;
  }): ConversationRecord {
    if (input.conversationId !== undefined) {
      const existing = this.findById(input.conversationId);
      if (existing !== null) {
        return existing;
      }
      return this.create({
        id: input.conversationId,
        userId: input.userId,
        title: input.titleHint,
      });
    }
    return this.create({
      userId: input.userId,
      title: input.titleHint,
    });
  }

  listByUser(userId: string, limit = 50): ConversationRecord[] {
    const rows = this.listByUserStmt.all(userId, limit) as ConversationRow[];
    return rows.map((row) => this.mapRow(row));
  }

  touch(id: string, at: string = new Date().toISOString()): void {
    this.touchStmt.run(at, id);
  }

  updateStatus(id: string, status: ConversationStatus): void {
    this.updateStatusStmt.run(status, new Date().toISOString(), id);
  }

  private mapRow(row: ConversationRow): ConversationRecord {
    return {
      id: row.id,
      userId: row.user_id,
      title: row.title,
      status: ConversationStatusSchema.parse(row.status),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }
}
