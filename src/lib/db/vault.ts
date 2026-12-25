import { getDb, withTransaction } from "./connection";
import { parseJsonArray } from "./rows";

export interface VaultDoc {
  id: string;
  filename: string;
  mime: string;
  size: number;
  status: "indexing" | "ready" | "failed";
  embedModel: string;
  chunkCount: number;
  label: string;
  createdAt: string;
}

export interface VaultChunk {
  id: number;
  docId: string;
  idx: number;
  content: string;
  tokens: number;
  embedding: number[];
}

function rowToVaultDoc(row: Record<string, unknown>): VaultDoc {
  return {
    id: String(row.id),
    filename: String(row.filename),
    mime: String(row.mime),
    size: Number(row.size),
    status: String(row.status) as VaultDoc["status"],
    embedModel: String(row.embed_model),
    chunkCount: Number(row.chunk_count),
    label: row.label ? String(row.label) : "",
    createdAt: String(row.created_at),
  };
}

function rowToVaultChunk(row: Record<string, unknown>): VaultChunk {
  return {
    id: Number(row.id),
    docId: String(row.doc_id),
    idx: Number(row.idx),
    content: String(row.content),
    tokens: Number(row.tokens),
    embedding: parseJsonArray(String(row.embedding ?? "[]")) as number[],
  };
}

export const vaultRepo = {
  upsertDoc(doc: VaultDoc) {
    getDb()
      .prepare(
        `INSERT INTO vault_docs (id, filename, mime, size, status, embed_model, chunk_count, label, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           status=excluded.status, embed_model=excluded.embed_model,
           chunk_count=excluded.chunk_count, size=excluded.size, label=excluded.label`
      )
      .run(doc.id, doc.filename, doc.mime, doc.size, doc.status, doc.embedModel, doc.chunkCount, doc.label ?? "", doc.createdAt);
  },
  setLabel(id: string, label: string) {
    getDb().prepare("UPDATE vault_docs SET label = ? WHERE id = ?").run(label, id);
  },
  setEmbedModel(id: string, embedModel: string) {
    getDb().prepare("UPDATE vault_docs SET embed_model = ? WHERE id = ?").run(embedModel, id);
  },
  listDocs(): VaultDoc[] {
    return getDb()
      .prepare("SELECT * FROM vault_docs ORDER BY created_at DESC")
      .all()
      .map((r) => rowToVaultDoc(r as Record<string, unknown>));
  },
  getDoc(id: string): VaultDoc | null {
    const row = getDb().prepare("SELECT * FROM vault_docs WHERE id = ?").get(id);
    return row ? rowToVaultDoc(row as Record<string, unknown>) : null;
  },
  deleteDoc(id: string) {
    withTransaction((db) => {
      db.prepare("DELETE FROM vault_chunks WHERE doc_id = ?").run(id);
      db.prepare("DELETE FROM vault_docs WHERE id = ?").run(id);
    });
  },
  deleteChunks(docId: string) {
    getDb().prepare("DELETE FROM vault_chunks WHERE doc_id = ?").run(docId);
  },
  insertChunk(chunk: Omit<VaultChunk, "id">) {
    getDb()
      .prepare(
        "INSERT INTO vault_chunks (doc_id, idx, content, tokens, embedding) VALUES (?, ?, ?, ?, ?)"
      )
      .run(chunk.docId, chunk.idx, chunk.content, chunk.tokens, JSON.stringify(chunk.embedding));
  },
  chunksFor(docId: string): VaultChunk[] {
    return getDb()
      .prepare("SELECT * FROM vault_chunks WHERE doc_id = ? ORDER BY idx")
      .all(docId)
      .map((r) => rowToVaultChunk(r as Record<string, unknown>));
  },
  allChunks(limit = 5000): VaultChunk[] {
    return getDb()
      .prepare("SELECT * FROM vault_chunks ORDER BY id LIMIT ?")
      .all(limit)
      .map((r) => rowToVaultChunk(r as Record<string, unknown>));
  },
  distinctEmbedModels(): string[] {
    const rows = getDb().prepare("SELECT DISTINCT embed_model FROM vault_docs").all();
    return rows.map((r) => String((r as Record<string, unknown>).embed_model));
  },
  replaceDocChunksAndModel(docId: string, embedModel: string, chunks: Omit<VaultChunk, "id">[]) {
    withTransaction((db) => {
      db.prepare("DELETE FROM vault_chunks WHERE doc_id = ?").run(docId);
      const insert = db.prepare(
        "INSERT INTO vault_chunks (doc_id, idx, content, tokens, embedding) VALUES (?, ?, ?, ?, ?)"
      );
      for (const chunk of chunks) {
        insert.run(docId, chunk.idx, chunk.content, chunk.tokens, JSON.stringify(chunk.embedding));
      }
      db.prepare("UPDATE vault_docs SET embed_model = ?, chunk_count = ? WHERE id = ?").run(
        embedModel,
        chunks.length,
        docId
      );
    });
  },
  searchLexicalFts(terms: string[], limit = 150): (VaultChunk & { embedModel: string })[] {
    const cleaned = [...new Set(terms.map((t) => t.trim()).filter(Boolean))];
    if (!cleaned.length) return [];
    const matchExpr = cleaned.map((t) => `"${t.replace(/"/g, '""')}"`).join(" OR ");
    try {
      const rows = getDb()
        .prepare(
          `SELECT c.id, c.doc_id, c.idx, c.content, c.tokens, c.embedding, d.embed_model
           FROM vault_chunks_fts
           JOIN vault_chunks c ON c.id = vault_chunks_fts.rowid
           JOIN vault_docs d ON d.id = c.doc_id
           WHERE vault_chunks_fts MATCH ?
           ORDER BY bm25(vault_chunks_fts)
           LIMIT ?`
        )
        .all(matchExpr, Math.max(1, limit));
      return rows.map((r) => {
        const row = r as Record<string, unknown>;
        return { ...rowToVaultChunk(row), embedModel: String(row.embed_model) };
      });
    } catch {
      return [];
    }
  },
  allChunksWithModel(): (VaultChunk & { embedModel: string })[] {
    const rows = getDb()
      .prepare(
        `SELECT c.id, c.doc_id, c.idx, c.content, c.tokens, c.embedding, d.embed_model
         FROM vault_chunks c JOIN vault_docs d ON d.id = c.doc_id ORDER BY c.id`
      )
      .all();
    return rows.map((r) => {
      const row = r as Record<string, unknown>;
      return { ...rowToVaultChunk(row), embedModel: String(row.embed_model) };
    });
  },
  stats() {
    const docs = Number(
      (getDb().prepare("SELECT COUNT(*) AS n FROM vault_docs").get() as Record<string, unknown>).n
    );
    const chunks = Number(
      (getDb().prepare("SELECT COUNT(*) AS n FROM vault_chunks").get() as Record<string, unknown>).n
    );
    const bytes = Number(
      (
        getDb().prepare("SELECT COALESCE(SUM(size), 0) AS n FROM vault_docs").get() as Record<string, unknown>
      ).n
    );
    return { docs, chunks, bytes };
  },
  wipe(insideTxn = false) {
    if (insideTxn) {
      const db = getDb();
      db.prepare("DELETE FROM vault_chunks").run();
      db.prepare("DELETE FROM vault_docs").run();
      return;
    }
    withTransaction((db) => {
      db.prepare("DELETE FROM vault_chunks").run();
      db.prepare("DELETE FROM vault_docs").run();
    });
  },
};
