import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { migrate } from "./migrations";

// without asking Next's file tracer to follow the entire repository.
export const DATA_DIR = process.env.HUNTFLOW_DATA_DIR || "data";
const DB_PATH = process.env.HUNTFLOW_DB_PATH || path.join(DATA_DIR, "huntflow.db");

let db: DatabaseSync | null = null;

export function getDb(): DatabaseSync {
  if (db) return db;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  db = new DatabaseSync(DB_PATH);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec("PRAGMA busy_timeout = 5000;");
  migrate(db);
  return db;
}

/** Close the singleton connection (used by tests for isolation). */
export function closeDb() {
  try {
    db?.close();
  } catch {
    /* ignore */
  }
  db = null;
}
