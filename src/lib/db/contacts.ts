import type { Contact, EmailMessage } from "@/types";
import { companiesRepo } from "./companies";
import { getDb } from "./connection";
import { rowToContact, rowToEmail } from "./rows";

export const contactsRepo = {
  list(): Contact[] {
    const stmt = getDb().prepare("SELECT * FROM contacts ORDER BY created_at DESC");
    return stmt.all().map((r) => rowToContact(r as Record<string, unknown>));
  },
  get(id: string): Contact | null {
    const row = getDb().prepare("SELECT * FROM contacts WHERE id = ?").get(id);
    return row ? rowToContact(row as Record<string, unknown>) : null;
  },
  upsert(contact: Contact) {
    const existingRow = getDb()
      .prepare("SELECT company, company_id FROM contacts WHERE id = ?")
      .get(contact.id) as { company?: string; company_id?: string | null } | undefined;
    const companyChanged =
      existingRow !== undefined &&
      (existingRow.company ?? "").trim().toLowerCase() !== (contact.company ?? "").trim().toLowerCase();
    const keptOldCompanyId =
      companyChanged &&
      Boolean(contact.companyId) &&
      contact.companyId === (existingRow?.company_id ?? undefined);
    const companyId =
      (!keptOldCompanyId && contact.companyId) ||
      (contact.company?.trim() ? companiesRepo.findOrCreateByName(contact.company)?.id : undefined);
    const resolvedContact = companyId !== contact.companyId ? { ...contact, companyId } : contact;
    getDb()
      .prepare(
        `INSERT INTO contacts (id, name, role, company, company_id, email, phone, linkedin, source,
           relationship, notes, priority, last_contacted, company_ids, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name=excluded.name, role=excluded.role, company=excluded.company,
           company_id=excluded.company_id,
           email=excluded.email, phone=excluded.phone, linkedin=excluded.linkedin,
           source=excluded.source, relationship=excluded.relationship,
           notes=excluded.notes, priority=excluded.priority,
           last_contacted=excluded.last_contacted, company_ids=excluded.company_ids,
           updated_at=excluded.updated_at`
      )
      .run(
        resolvedContact.id, resolvedContact.name, resolvedContact.role, resolvedContact.company,
        resolvedContact.companyId ?? null, resolvedContact.email,
        resolvedContact.phone, resolvedContact.linkedin, resolvedContact.source, resolvedContact.relationship,
        resolvedContact.notes, resolvedContact.priority, resolvedContact.lastContacted ?? null,
        JSON.stringify(resolvedContact.companyIds ?? []), resolvedContact.createdAt, resolvedContact.updatedAt
      );
    return resolvedContact;
  },
  remove(id: string) {
    getDb().prepare("DELETE FROM contacts WHERE id = ?").run(id);
  },
  removeAll() {
    getDb().prepare("DELETE FROM contacts").run();
  },
};

export const emailsRepo = {
  list(): EmailMessage[] {
    const stmt = getDb().prepare("SELECT * FROM emails ORDER BY sent_at DESC");
    return stmt.all().map((r) => rowToEmail(r as Record<string, unknown>));
  },
  get(id: string): EmailMessage | null {
    const row = getDb().prepare("SELECT * FROM emails WHERE id = ?").get(id);
    return row ? rowToEmail(row as Record<string, unknown>) : null;
  },
  listForJob(jobId: string): EmailMessage[] {
    const stmt = getDb().prepare("SELECT * FROM emails WHERE job_id = ? ORDER BY sent_at ASC");
    return stmt.all(jobId).map((r) => rowToEmail(r as Record<string, unknown>));
  },
  upsert(email: EmailMessage) {
    getDb()
      .prepare(
        `INSERT INTO emails (id, contact_id, job_id, direction, subject, body, sent_at,
           thread_id, status, read)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           contact_id=excluded.contact_id, job_id=excluded.job_id,
           direction=excluded.direction, subject=excluded.subject, body=excluded.body,
           sent_at=excluded.sent_at, thread_id=excluded.thread_id,
           status=excluded.status, read=excluded.read`
      )
      .run(
        email.id, email.contactId ?? null, email.jobId ?? null, email.direction,
        email.subject, email.body, email.sentAt, email.threadId, email.status,
        email.read ? 1 : 0
      );
    return email;
  },
  remove(id: string) {
    getDb().prepare("DELETE FROM emails WHERE id = ?").run(id);
  },
  removeAll() {
    getDb().prepare("DELETE FROM emails").run();
  },
};
