import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { deriveThreadId, newTraceId } from "@codeonthefly/shared";
import { openCheckpointer } from "../../src/persistence/checkpoints.js";
import { AuditRepository } from "../../src/persistence/repositories/audit.repo.js";
import { ConversationsRepository } from "../../src/persistence/repositories/conversations.repo.js";
import { MessagesRepository } from "../../src/persistence/repositories/messages.repo.js";
import { RunsRepository } from "../../src/persistence/repositories/runs.repo.js";
import { openHarnessDatabase } from "../../src/persistence/sqlite.js";

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cotf-persist-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("SQLite persistence & repositories", () => {
  it("enforces WAL mode on disk, foreign keys, and clean conversation/run/message lifecycle", () => {
    const dir = createTempDir();
    const dbPath = path.join(dir, "harness.db");
    const handle = openHarnessDatabase(dbPath);

    try {
      const modeRow = handle.db.pragma("journal_mode", { simple: true }) as string;
      const fkRow = handle.db.pragma("foreign_keys", { simple: true }) as number;
      expect(modeRow.toLowerCase()).toBe("wal");
      expect(fkRow).toBe(1);

      const conversations = new ConversationsRepository(handle.db);
      const runs = new RunsRepository(handle.db);
      const messages = new MessagesRepository(handle.db);

      const conv = conversations.create({
        userId: "alice",
        title: "Investigate DB errors",
      });
      const run = runs.create({
        conversationId: conv.id,
        threadId: deriveThreadId(conv.id),
        traceId: newTraceId(),
        variant: "A_traditional",
        modelProvider: "bedrock-converse",
        modelId: "anthropic.claude-sonnet-5-5",
        modelEffort: "medium",
        modelIsFable: false,
      });

      messages.append({
        conversationId: conv.id,
        runId: run.id,
        role: "user",
        content: "Check Bearer secret-token-123 handling",
      });
      messages.append({
        conversationId: conv.id,
        runId: run.id,
        role: "assistant",
        content: "Token handling verified.",
      });

      const completed = runs.complete({
        runId: run.id,
        status: "succeeded",
        modelCalls: 1,
        usage: {
          inputTokens: 120,
          outputTokens: 30,
          totalTokens: 150,
          cacheReadTokens: 80,
          cacheWriteTokens: 0,
        },
      });

      expect(completed.status).toBe("succeeded");
      expect(completed.inputTokens).toBe(120);
      expect(completed.cacheReadTokens).toBe(80);

      const storedMessages = messages.listByConversation(conv.id);
      expect(storedMessages).toHaveLength(2);
      expect(storedMessages[0]?.content).not.toContain("secret-token-123");
      expect(storedMessages[0]?.contentRedacted).toBe(true);
    } finally {
      handle.close();
    }
  });

  it("enforces foreign key constraints on messages and runs", () => {
    const handle = openHarnessDatabase(":memory:");
    try {
      const messages = new MessagesRepository(handle.db);
      expect(() =>
        messages.append({
          conversationId: "non-existent",
          role: "user",
          content: "hello",
        }),
      ).toThrow();
    } finally {
      handle.close();
    }
  });

  it("maintains an append-only SHA-256 hash chain and blocks SQL updates/deletes", () => {
    const handle = openHarnessDatabase(":memory:");
    try {
      const audit = new AuditRepository(handle.db);

      const e1 = audit.append({
        actor: "agent",
        action: "model.selected",
        resource: "anthropic.claude-sonnet-5-5",
        decision: "allow",
        reason: "Default model configured",
      });
      const e2 = audit.append({
        actor: "agent",
        action: "model.fable_warning",
        resource: "anthropic.claude-fable-5-2",
        decision: "allow",
        reason: "Fable warning emitted",
      });

      expect(e1.prevHash).toBeNull();
      expect(e2.prevHash).toBe(e1.hash);
      expect(audit.verifyChain()).toEqual({ valid: true, checkedCount: 2 });

      // Triggers enforce append-only invariant
      expect(() =>
        handle.db
          .prepare("UPDATE audit_events SET reason = 'tampered' WHERE seq = 1")
          .run(),
      ).toThrow(/append-only/i);
      expect(() =>
        handle.db.prepare("DELETE FROM audit_events WHERE seq = 2").run(),
      ).toThrow(/append-only/i);

      // Simulate out-of-band tampering if triggers were dropped
      handle.db.exec("DROP TRIGGER trg_audit_events_no_update");
      handle.db
        .prepare("UPDATE audit_events SET reason = 'tampered' WHERE seq = 1")
        .run();

      const verification = audit.verifyChain();
      expect(verification.valid).toBe(false);
      expect(verification.brokenAtSeq).toBe(1);
    } finally {
      handle.close();
    }
  });

  it("opens and closes separate checkpoints.db via SqliteSaver", async () => {
    const dir = createTempDir();
    const ckptPath = path.join(dir, "checkpoints.db");
    const cp = openCheckpointer(ckptPath);

    try {
      const tuple = await cp.saver.getTuple({
        configurable: { thread_id: "thread-init" },
      });
      expect(tuple).toBeUndefined();
      expect(fs.existsSync(ckptPath)).toBe(true);
    } finally {
      cp.close();
    }
  });
});
