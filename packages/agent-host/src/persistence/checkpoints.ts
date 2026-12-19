import fs from "node:fs";
import path from "node:path";
import { SqliteSaver } from "@langchain/langgraph-checkpoint-sqlite";

export interface CheckpointerHandle {
  readonly saver: SqliteSaver;
  close(): void;
}

/**
 * Opens checkpoints.db via LangGraph's SqliteSaver (WAL mode).
 * Owned strictly by LangGraph; never mix harness tables into this file.
 */
export function openCheckpointer(checkpointsDbPath: string): CheckpointerHandle {
  if (checkpointsDbPath !== ":memory:") {
    fs.mkdirSync(path.dirname(checkpointsDbPath), { recursive: true });
  }

  const saver = SqliteSaver.fromConnString(checkpointsDbPath);
  saver.db.pragma("busy_timeout = 5000");

  return {
    saver,
    close(): void {
      if (saver.db.open) {
        saver.db.close();
      }
    },
  };
}
