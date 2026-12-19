import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { runMigrations } from "./migrations.js";

export interface HarnessDatabaseHandle {
  readonly db: Database.Database;
  close(): void;
}

/**
 * Opens harness.db with WAL mode, foreign-key enforcement, and schema migrations applied.
 * Only the Agent Host process writes to this file.
 */
export function openHarnessDatabase(dbPath: string): HarnessDatabaseHandle {
  if (dbPath !== ":memory:") {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const db = new Database(dbPath);
  if (dbPath !== ":memory:") {
    db.pragma("journal_mode = WAL");
  }
  db.pragma("foreign_keys = ON");
  db.pragma("busy_timeout = 5000");
  db.pragma("synchronous = NORMAL");

  runMigrations(db);

  return {
    db,
    close(): void {
      if (db.open) {
        db.close();
      }
    },
  };
}
