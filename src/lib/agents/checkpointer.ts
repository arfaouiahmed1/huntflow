import {
  BaseCheckpointSaver,
  Checkpoint,
  CheckpointMetadata,
  CheckpointTuple,
} from "@langchain/langgraph";
import type { CheckpointPendingWrite, PendingWrite } from "@langchain/langgraph-checkpoint";
import { getDb } from "@/lib/db";

export class SqliteCheckpointSaver extends BaseCheckpointSaver {
  constructor(serde?: ConstructorParameters<typeof BaseCheckpointSaver>[0]) {
    super(serde);
  }

  async deleteThread(threadId: string): Promise<void> {
    const db = getDb();
    db.prepare(`DELETE FROM agent_checkpoints WHERE thread_id = ?`).run(threadId);
    db.prepare(`DELETE FROM agent_checkpoint_writes WHERE thread_id = ?`).run(threadId);
  }

  /**
   * Keep only the N most recent checkpoints (and their writes) for a thread.
   * Deletes older rows so long-running threads don't bloat SQLite.
   */
  async pruneThread(threadId: string, keepLast = 10): Promise<number> {
    const db = getDb();
    const keep = Math.max(0, keepLast);
    if (keep === 0) {
      db.exec("BEGIN");
      try {
        db.prepare(`DELETE FROM agent_checkpoint_writes WHERE thread_id = ?`).run(threadId);
        const res = db.prepare(`DELETE FROM agent_checkpoints WHERE thread_id = ?`).run(threadId);
        db.exec("COMMIT");
        return Number((res as unknown as { changes: number }).changes ?? 0);
      } catch (e) {
        try {
          db.exec("ROLLBACK");
        } catch {
          /* ignore */
        }
        throw e;
      }
    }

    const keepRows = db
      .prepare(
        `SELECT checkpoint_id FROM agent_checkpoints WHERE thread_id = ? ORDER BY created_at DESC, checkpoint_id DESC LIMIT ?`
      )
      .all(threadId, keep) as { checkpoint_id: string }[];

    if (keepRows.length === 0) return 0;

    const total = Number(
      (db.prepare(`SELECT COUNT(*) as n FROM agent_checkpoints WHERE thread_id = ?`).get(threadId) as Record<string, unknown>).n
    );
    if (total <= keep) return 0;

    const keepIds = keepRows.map((r) => r.checkpoint_id);
    const placeholders = keepIds.map(() => "?").join(", ");

    db.exec("BEGIN");
    try {
      db.prepare(
        `DELETE FROM agent_checkpoint_writes WHERE thread_id = ? AND checkpoint_id NOT IN (${placeholders})`
      ).run(threadId, ...keepIds);
      const res = db.prepare(
        `DELETE FROM agent_checkpoints WHERE thread_id = ? AND checkpoint_id NOT IN (${placeholders})`
      ).run(threadId, ...keepIds);
      db.exec("COMMIT");
      return Number((res as unknown as { changes: number }).changes ?? 0);
    } catch (e) {
      try {
        db.exec("ROLLBACK");
      } catch {
        /* ignore */
      }
      throw e;
    }
  }

  /**
   * Alias for resuming a thread — mirrors the LangGraph `getTuple` continuation path.
   * Accepts either a threadId string (with optional ns) or a full config object.
   */
  async continueFrom(
    threadIdOrConfig: string | { configurable?: { thread_id?: string; checkpoint_ns?: string; checkpoint_id?: string } },
    checkpointNs = ""
  ): Promise<CheckpointTuple | undefined> {
    if (typeof threadIdOrConfig === "string") {
      return this.getTuple({ configurable: { thread_id: threadIdOrConfig, checkpoint_ns: checkpointNs } });
    }
    return this.getTuple(threadIdOrConfig);
  }

  async getTuple(config: {
    configurable?: { thread_id?: string; checkpoint_ns?: string; checkpoint_id?: string };
  }): Promise<CheckpointTuple | undefined> {
    const thread_id = config.configurable?.thread_id;
    const checkpoint_ns = config.configurable?.checkpoint_ns ?? "";
    if (!thread_id) return undefined;

    const db = getDb();
    let row: {
      thread_id: string;
      checkpoint_ns: string;
      checkpoint_id: string;
      parent_checkpoint_id: string | null;
      type: string | null;
      checkpoint: Buffer | string;
      metadata: Buffer | string | null;
    } | undefined;

    if (config.configurable?.checkpoint_id) {
      row = db
        .prepare(
          `SELECT * FROM agent_checkpoints 
           WHERE thread_id = ? AND checkpoint_ns = ? AND checkpoint_id = ?`
        )
        .get(thread_id, checkpoint_ns, config.configurable.checkpoint_id) as typeof row;
    } else {
      row = db
        .prepare(
          `SELECT * FROM agent_checkpoints 
           WHERE thread_id = ? AND checkpoint_ns = ? 
           ORDER BY created_at DESC, checkpoint_id DESC LIMIT 1`
        )
        .get(thread_id, checkpoint_ns) as typeof row;
    }

    if (!row) return undefined;

    const checkpointStr =
      typeof row.checkpoint === "string"
        ? row.checkpoint
        : Buffer.from(row.checkpoint).toString("utf-8");

    const checkpoint = JSON.parse(checkpointStr) as Checkpoint;
    const metadata = row.metadata
      ? (JSON.parse(
          typeof row.metadata === "string"
            ? row.metadata
            : Buffer.from(row.metadata).toString("utf-8")
        ) as CheckpointMetadata)
      : undefined;

    // Retrieve pending writes if any for this checkpoint
    const writesRows = db
      .prepare(
        `SELECT task_id, channel, value FROM agent_checkpoint_writes
         WHERE thread_id = ? AND checkpoint_ns = ? AND checkpoint_id = ?
         ORDER BY idx ASC`
      )
      .all(thread_id, checkpoint_ns, row.checkpoint_id) as {
        task_id: string;
        channel: string;
        value: Buffer | string;
      }[];

    const pendingWrites: CheckpointPendingWrite[] = writesRows.map((w) => {
      const valStr =
        typeof w.value === "string" ? w.value : Buffer.from(w.value).toString("utf-8");
      let parsedVal: unknown;
      try {
        parsedVal = JSON.parse(valStr);
      } catch {
        parsedVal = valStr;
      }
      return [w.task_id, w.channel, parsedVal] as CheckpointPendingWrite;
    });

    return {
      config: {
        configurable: {
          thread_id: row.thread_id,
          checkpoint_ns: row.checkpoint_ns,
          checkpoint_id: row.checkpoint_id,
        },
      },
      checkpoint,
      metadata,
      parentConfig: row.parent_checkpoint_id
        ? {
            configurable: {
              thread_id: row.thread_id,
              checkpoint_ns: row.checkpoint_ns,
              checkpoint_id: row.parent_checkpoint_id,
            },
          }
        : undefined,
      pendingWrites: pendingWrites.length > 0 ? pendingWrites : undefined,
    };
  }

  async *list(
    config: { configurable?: { thread_id?: string; checkpoint_ns?: string } },
    options?: {
      limit?: number;
      before?: { configurable?: { checkpoint_id?: string } };
      filter?: Record<string, unknown>;
    }
  ): AsyncGenerator<CheckpointTuple> {
    const thread_id = config.configurable?.thread_id;
    const checkpoint_ns = config.configurable?.checkpoint_ns ?? "";
    if (!thread_id) return;

    const limit = options?.limit;
    if (limit !== undefined && limit <= 0) return;
    const beforeId = options?.before?.configurable?.checkpoint_id;
    const filterEntries = Object.entries(options?.filter ?? {});

    const db = getDb();
    const rows = db
      .prepare(
        `SELECT * FROM agent_checkpoints
         WHERE thread_id = ? AND checkpoint_ns = ?
         ORDER BY created_at DESC, checkpoint_id DESC`
      )
      .all(thread_id, checkpoint_ns) as {
      thread_id: string;
      checkpoint_ns: string;
      checkpoint_id: string;
      parent_checkpoint_id: string | null;
      type: string | null;
      checkpoint: Buffer | string;
      metadata: Buffer | string | null;
    }[];

    let yielded = 0;
    let pastBefore = beforeId === undefined;
    for (const row of rows) {
      if (!pastBefore) {
        if (row.checkpoint_id === beforeId) pastBefore = true;
        continue;
      }
      const checkpointStr =
        typeof row.checkpoint === "string"
          ? row.checkpoint
          : Buffer.from(row.checkpoint).toString("utf-8");

      const checkpoint = JSON.parse(checkpointStr) as Checkpoint;
      const metadata = row.metadata
        ? (JSON.parse(
            typeof row.metadata === "string"
              ? row.metadata
              : Buffer.from(row.metadata).toString("utf-8")
          ) as CheckpointMetadata)
        : undefined;

      if (filterEntries.length) {
        const meta = (metadata ?? {}) as Record<string, unknown>;
        if (!filterEntries.every(([k, v]) => JSON.stringify(meta[k]) === JSON.stringify(v))) continue;
      }

      const writesRows = db
        .prepare(
          `SELECT task_id, channel, value FROM agent_checkpoint_writes
           WHERE thread_id = ? AND checkpoint_ns = ? AND checkpoint_id = ?
           ORDER BY idx ASC`
        )
        .all(thread_id, checkpoint_ns, row.checkpoint_id) as {
          task_id: string;
          channel: string;
          value: Buffer | string;
        }[];

      const pendingWrites: CheckpointPendingWrite[] = writesRows.map((w) => {
        const valStr =
          typeof w.value === "string" ? w.value : Buffer.from(w.value).toString("utf-8");
        let parsedVal: unknown;
        try {
          parsedVal = JSON.parse(valStr);
        } catch {
          parsedVal = valStr;
        }
        return [w.task_id, w.channel, parsedVal] as CheckpointPendingWrite;
      });

      yield {
        config: {
          configurable: {
            thread_id: row.thread_id,
            checkpoint_ns: row.checkpoint_ns,
            checkpoint_id: row.checkpoint_id,
          },
        },
        checkpoint,
        metadata,
        parentConfig: row.parent_checkpoint_id
          ? {
              configurable: {
                thread_id: row.thread_id,
                checkpoint_ns: row.checkpoint_ns,
                checkpoint_id: row.parent_checkpoint_id,
              },
            }
          : undefined,
        pendingWrites: pendingWrites.length > 0 ? pendingWrites : undefined,
      };
      yielded += 1;
      if (limit !== undefined && yielded >= limit) return;
    }
  }

  async put(
    config: { configurable?: { thread_id?: string; checkpoint_ns?: string; checkpoint_id?: string } },
    checkpoint: Checkpoint,
    metadata: CheckpointMetadata
  ): Promise<Record<string, unknown>> {
    const thread_id = config.configurable?.thread_id;
    const checkpoint_ns = config.configurable?.checkpoint_ns ?? "";
    if (!thread_id) throw new Error("Missing thread_id in checkpointer put");

    const checkpoint_id = checkpoint.id;
    const parent_checkpoint_id = config.configurable?.checkpoint_id ?? null;

    const checkpointStr = JSON.stringify(checkpoint);
    const metadataStr = JSON.stringify(metadata);

    const db = getDb();
    db.prepare(
      `INSERT OR REPLACE INTO agent_checkpoints 
       (thread_id, checkpoint_ns, checkpoint_id, parent_checkpoint_id, checkpoint, metadata)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(
      thread_id,
      checkpoint_ns,
      checkpoint_id,
      parent_checkpoint_id,
      checkpointStr,
      metadataStr
    );

    return {
      configurable: {
        thread_id,
        checkpoint_ns,
        checkpoint_id,
      },
    };
  }

  async putWrites(
    config: { configurable?: { thread_id?: string; checkpoint_ns?: string; checkpoint_id?: string } },
    writes: PendingWrite[],
    taskId: string
  ): Promise<void> {
    const thread_id = config.configurable?.thread_id;
    const checkpoint_ns = config.configurable?.checkpoint_ns ?? "";
    const checkpoint_id = config.configurable?.checkpoint_id;
    if (!thread_id || !checkpoint_id) return;

    const db = getDb();
    const stmt = db.prepare(
      `INSERT OR REPLACE INTO agent_checkpoint_writes
       (thread_id, checkpoint_ns, checkpoint_id, task_id, idx, channel, type, value)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );

    for (let i = 0; i < writes.length; i++) {
      const [channel, value] = writes[i];
      // JSON.stringify(undefined) is undefined, which cannot be bound; persist it as JSON null.
      const valStr = JSON.stringify(value === undefined ? null : value);
      stmt.run(thread_id, checkpoint_ns, checkpoint_id, taskId, i, channel, typeof value, valStr);
    }
  }
}
