import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { migrate } from "./migrations";

// without asking Next's file tracer to follow the entire repository.
export const DATA_DIR = process.env.HUNTFLOW_DATA_DIR || "data";
const DB_PATH = process.env.HUNTFLOW_DB_PATH || path.join(DATA_DIR, "huntflow.db");

interface DbGlobalState {
  db: DatabaseSync | null;
  txDepth: number;
  hooksInstalled: boolean;
}

const g = globalThis as typeof globalThis & { __huntflowDbState?: DbGlobalState };
const state: DbGlobalState = (g.__huntflowDbState ??= {
  db: null,
  txDepth: 0,
  hooksInstalled: false,
});

function installShutdownHooks(): void {
  if (state.hooksInstalled || typeof process === "undefined" || typeof process.on !== "function") return;
  state.hooksInstalled = true;
  const cleanup = () => {
    try {
      if (state.db) {
        state.db.exec("PRAGMA wal_checkpoint(TRUNCATE);");
      }
    } catch {
      /* ignore checkpoint failures during shutdown */
    }
    closeDb();
  };
  process.on("SIGINT", cleanup);
  process.on("SIGTERM", cleanup);
}

export function getDb(): DatabaseSync {
  if (state.db) return state.db;
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  const conn = new DatabaseSync(DB_PATH);
  try {
    conn.exec("PRAGMA busy_timeout = 5000;");
    conn.exec("PRAGMA journal_mode = WAL;");
    conn.exec("PRAGMA synchronous = NORMAL;");
    conn.exec("PRAGMA foreign_keys = ON;");
    migrate(conn);
  } catch (err) {
    try {
      conn.close();
    } catch {
      /* ignore close error after failed init */
    }
    throw err;
  }
  state.db = conn;
  state.txDepth = 0;
  installShutdownHooks();
  return conn;
}

/**
 * Run `fn` inside a write-safe IMMEDIATE transaction.
 * Nested calls automatically use SAVEPOINTs so transactional repo helpers compose cleanly.
 */
export function withTransaction<T>(fn: (database: DatabaseSync) => T): T {
  const database = getDb();
  const depth = state.txDepth;
  const spName = `sp_huntflow_${depth}`;
  if (depth === 0) {
    database.exec("BEGIN IMMEDIATE");
  } else {
    database.exec(`SAVEPOINT ${spName}`);
  }
  state.txDepth = depth + 1;
  try {
    const result = fn(database);
    if (depth === 0) {
      database.exec("COMMIT");
    } else {
      database.exec(`RELEASE SAVEPOINT ${spName}`);
    }
    return result;
  } catch (err) {
    try {
      if (depth === 0) {
        database.exec("ROLLBACK");
      } else {
        database.exec(`ROLLBACK TO SAVEPOINT ${spName}`);
        database.exec(`RELEASE SAVEPOINT ${spName}`);
      }
    } catch {
      /* already rolled back */
    }
    throw err;
  } finally {
    state.txDepth = depth;
  }
}

/** Close the singleton connection (used by tests for isolation). */
export function closeDb() {
  try {
    state.db?.close();
  } catch {
    /* ignore */
  }
  state.db = null;
  state.txDepth = 0;
}
