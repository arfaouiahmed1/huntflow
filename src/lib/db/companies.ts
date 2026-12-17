import crypto from "node:crypto";
import type { Company } from "@/types";
import { normalizeCompanyName } from "../companyNormalize";
import { getDb } from "./connection";
import { rowToCompany } from "./rows";

export { normalizeCompanyName };

export const companiesRepo = {
  list(): Company[] {
    const stmt = getDb().prepare("SELECT * FROM companies ORDER BY LOWER(name) ASC, created_at ASC");
    return stmt.all().map((r) => rowToCompany(r as Record<string, unknown>));
  },

  get(id: string): Company | null {
    const row = getDb().prepare("SELECT * FROM companies WHERE id = ?").get(id);
    return row ? rowToCompany(row as Record<string, unknown>) : null;
  },

  getByNormalizedName(normalizedName: string): Company | null {
    const row = getDb().prepare("SELECT * FROM companies WHERE normalized_name = ?").get(normalizedName);
    return row ? rowToCompany(row as Record<string, unknown>) : null;
  },

  upsert(company: Company): Company {
    const name = company.name.trim();
    const normalizedName = normalizeCompanyName(name) || company.normalizedName?.trim() || "";
    if (!name || !normalizedName) {
      throw new Error("Company name is required.");
    }
    const createdAt = company.createdAt || new Date().toISOString();
    const website = company.website ?? "";
    const location = company.location ?? "";
    const notes = company.notes ?? "";

    getDb()
      .prepare(
        `INSERT INTO companies (id, name, normalized_name, website, location, notes, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name=excluded.name,
           normalized_name=excluded.normalized_name,
           website=excluded.website,
           location=excluded.location,
           notes=excluded.notes`
      )
      .run(company.id, name, normalizedName, website, location, notes, createdAt);

    return {
      id: company.id,
      name,
      normalizedName,
      website,
      location,
      notes,
      createdAt,
    };
  },

  remove(id: string): void {
    const db = getDb();
    db.exec("BEGIN");
    try {
      db.prepare("UPDATE jobs SET company_id = NULL WHERE company_id = ?").run(id);
      db.prepare("UPDATE contacts SET company_id = NULL WHERE company_id = ?").run(id);
      db.prepare("DELETE FROM companies WHERE id = ?").run(id);
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
  },

  delete(id: string): void {
    this.remove(id);
  },

  findOrCreateByName(name: string): Company | null {
    const trimmed = name.trim();
    const normalized = normalizeCompanyName(trimmed);
    if (!normalized) return null;

    const db = getDb();
    const existing = db.prepare("SELECT * FROM companies WHERE normalized_name = ?").get(normalized);
    if (existing) return rowToCompany(existing as Record<string, unknown>);

    const id = "co-" + crypto.randomUUID();
    const createdAt = new Date().toISOString();
    db.prepare(
      `INSERT OR IGNORE INTO companies (id, name, normalized_name, website, location, notes, created_at)
       VALUES (?, ?, ?, '', '', '', ?)`
    ).run(id, trimmed, normalized, createdAt);

    const row = db.prepare("SELECT * FROM companies WHERE normalized_name = ?").get(normalized);
    return row ? rowToCompany(row as Record<string, unknown>) : null;
  },

  merge(sourceId: string, targetId: string): Company {
    if (!sourceId || !targetId || sourceId === targetId) {
      throw new Error("Source and target companies must be different.");
    }
    const source = this.get(sourceId);
    if (!source) throw new Error(`Source company not found: ${sourceId}`);
    const target = this.get(targetId);
    if (!target) throw new Error(`Target company not found: ${targetId}`);

    const website = target.website?.trim() ? target.website : (source.website ?? "");
    const location = target.location?.trim() ? target.location : (source.location ?? "");
    const targetNotes = target.notes?.trim() ?? "";
    const sourceNotes = source.notes?.trim() ?? "";
    const notes =
      targetNotes && sourceNotes && targetNotes !== sourceNotes
        ? `${targetNotes}\n\n${sourceNotes}`
        : targetNotes || sourceNotes;

    const db = getDb();
    db.exec("BEGIN");
    try {
      db.prepare("UPDATE jobs SET company_id = ? WHERE company_id = ?").run(targetId, sourceId);
      db.prepare("UPDATE contacts SET company_id = ? WHERE company_id = ?").run(targetId, sourceId);
      db.prepare("UPDATE companies SET website = ?, location = ?, notes = ? WHERE id = ?").run(
        website,
        location,
        notes,
        targetId
      );
      db.prepare("DELETE FROM companies WHERE id = ?").run(sourceId);
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }

    return this.get(targetId)!;
  },
};
