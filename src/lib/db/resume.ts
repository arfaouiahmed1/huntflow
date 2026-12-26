import type { ResumeContent, ResumeDoc, ResumeVariant } from "@/types";
import { getDb } from "./connection";

/* ---------------------------------------------------------------------------
 * Resume documents
 * --------------------------------------------------------------------------- */

function rowToResumeDoc(row: Record<string, unknown>): ResumeDoc {
  let content: ResumeContent | undefined;
  if (typeof row.content === "string" && row.content) {
    try {
      content = JSON.parse(row.content) as ResumeContent;
    } catch {
      content = undefined;
    }
  }
  return {
    id: String(row.id),
    name: String(row.name),
    kind: (String(row.kind) as ResumeDoc["kind"]) ?? "resume",
    templateId: String(row.template_id ?? "classic-ats"),
    tex: String(row.tex ?? ""),
    content,
    source: (String(row.source) as ResumeDoc["source"]) ?? "scratch",
    sourceDocId: (row.source_doc_id as string) || undefined,
    targetJobId: (row.target_job_id as string) || undefined,
    autoCompile: Boolean(row.auto_compile),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export const resumeRepo = {
  list(): ResumeDoc[] {
    const rows = getDb().prepare("SELECT * FROM resume_docs ORDER BY updated_at DESC").all();
    return rows.map((r) => rowToResumeDoc(r as Record<string, unknown>));
  },
  get(id: string): ResumeDoc | null {
    const row = getDb().prepare("SELECT * FROM resume_docs WHERE id = ?").get(id);
    return row ? rowToResumeDoc(row as Record<string, unknown>) : null;
  },
  upsert(doc: ResumeDoc) {
    getDb()
      .prepare(
        `INSERT INTO resume_docs (id, name, kind, template_id, tex, content, source,
           source_doc_id, target_job_id, auto_compile, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name=excluded.name, kind=excluded.kind, template_id=excluded.template_id,
           tex=excluded.tex, content=excluded.content, source=excluded.source,
           source_doc_id=excluded.source_doc_id, target_job_id=excluded.target_job_id,
           auto_compile=excluded.auto_compile, updated_at=excluded.updated_at`
      )
      .run(
        doc.id,
        doc.name,
        doc.kind ?? "resume",
        doc.templateId ?? "classic-ats",
        doc.tex ?? "",
        doc.content ? JSON.stringify(doc.content) : null,
        doc.source ?? "scratch",
        doc.sourceDocId ?? null,
        doc.targetJobId ?? null,
        doc.autoCompile ? 1 : 0,
        doc.createdAt ?? new Date().toISOString(),
        doc.updatedAt ?? new Date().toISOString()
      );
    return doc;
  },
  remove(id: string) {
    getDb().prepare("DELETE FROM resume_docs WHERE id = ?").run(id);
  },
  removeAll() {
    getDb().prepare("DELETE FROM resume_docs").run();
  },
  count(): number {
    const row = getDb().prepare("SELECT COUNT(*) AS n FROM resume_docs").get();
    return Number((row as Record<string, unknown>).n);
  },
};

function rowToResumeVariant(r: Record<string, unknown>): ResumeVariant {
  let content: ResumeContent;
  try {
    content = typeof r.content === "string" ? JSON.parse(r.content) : (r.content as ResumeContent);
  } catch {
    content = { header: { name: "", title: "", email: "", phone: "", location: "", linkedin: "", github: "", portfolio: "" } };
  }
  return {
    id: String(r.id),
    name: String(r.name),
    archetype: String(r.archetype),
    tag: String(r.tag),
    templateId: String(r.template_id || "classic-ats"),
    content,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

export interface QuestionnaireItem {
  id: string;
  key: string;
  question: string;
  answer: string;
  category: string;
  updatedAt: string;
}

export const resumeVariantsRepo = {
  list(): ResumeVariant[] {
    const rows = getDb().prepare("SELECT * FROM resume_variants ORDER BY updated_at DESC").all();
    return rows.map((r) => rowToResumeVariant(r as Record<string, unknown>));
  },
  get(id: string): ResumeVariant | null {
    const row = getDb().prepare("SELECT * FROM resume_variants WHERE id = ?").get(id);
    return row ? rowToResumeVariant(row as Record<string, unknown>) : null;
  },
  getByTag(tag: string): ResumeVariant | null {
    const row = getDb().prepare("SELECT * FROM resume_variants WHERE tag = ?").get(tag);
    return row ? rowToResumeVariant(row as Record<string, unknown>) : null;
  },
  upsert(variant: ResumeVariant) {
    getDb()
      .prepare(
        `INSERT INTO resume_variants (id, name, archetype, tag, template_id, content, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           archetype = excluded.archetype,
           tag = excluded.tag,
           template_id = excluded.template_id,
           content = excluded.content,
           updated_at = excluded.updated_at`
      )
      .run(
        variant.id,
        variant.name,
        variant.archetype,
        variant.tag,
        variant.templateId || "classic-ats",
        JSON.stringify(variant.content),
        variant.createdAt || new Date().toISOString(),
        variant.updatedAt || new Date().toISOString()
      );
    return variant;
  },
  remove(id: string) {
    getDb().prepare("DELETE FROM resume_variants WHERE id = ?").run(id);
  },
  seedDefaults() {
    if (this.list().length > 0) return;
    const defaults: ResumeVariant[] = [
      {
        id: "var-staff-frontend",
        name: "Staff Frontend Architect",
        archetype: "Staff Frontend",
        tag: "staff-frontend",
        templateId: "modern-tech",
        content: {
          header: { name: "Alex Johnson", title: "Staff Frontend Architect", email: "alex@example.com", phone: "+1 555-0199", location: "San Francisco, CA", linkedin: "linkedin.com/in/alex", github: "github.com/alex", portfolio: "alex.dev" },
          summary: "Frontend Systems Leader with 7+ years architecting web applications, design systems, and WebAssembly tooling.",
          skills: ["TypeScript", "Next.js", "React 19", "WebAssembly", "Tailwind CSS", "Architecture"],
          experience: [{ role: "Staff Frontend Architect", company: "Vercel Ecosystem", duration: "2022 - Present", bullets: ["Cut core web vital p99 latency by 45%.", "Led organization-wide design system migration."] }],
        },
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      {
        id: "var-systems-go",
        name: "Distributed Systems & Cloud Engineer",
        archetype: "Distributed Systems Go",
        tag: "systems-go",
        templateId: "technical-modern",
        content: {
          header: { name: "Alex Johnson", title: "Principal Distributed Systems Engineer", email: "alex@example.com", phone: "+1 555-0199", location: "San Francisco, CA", linkedin: "linkedin.com/in/alex", github: "github.com/alex", portfolio: "alex.dev" },
          summary: "Low-latency systems and distributed storage engineer specializing in Go, Rust, and high-throughput stream processing.",
          skills: ["Go", "Rust", "gRPC", "Kafka", "Kubernetes", "PostgreSQL", "Distributed Systems"],
          experience: [{ role: "Lead Systems Engineer", company: "CloudScale", duration: "2021 - Present", bullets: ["Engineered raft-replicated storage engine handling 25M ops/sec.", "Reduced cloud compute spend by $240k/yr."] }],
        },
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ];
    for (const d of defaults) this.upsert(d);
  },
};

export const questionnaireRepo = {
  list(): QuestionnaireItem[] {
    const rows = getDb().prepare("SELECT * FROM questionnaires ORDER BY category, key").all();
    return rows.map((r) => ({
      id: String((r as Record<string, unknown>).id),
      key: String((r as Record<string, unknown>).key),
      question: String((r as Record<string, unknown>).question),
      answer: String((r as Record<string, unknown>).answer),
      category: String((r as Record<string, unknown>).category || "general"),
      updatedAt: String((r as Record<string, unknown>).updated_at),
    }));
  },
  get(key: string): QuestionnaireItem | null {
    const row = getDb().prepare("SELECT * FROM questionnaires WHERE key = ?").get(key);
    if (!row) return null;
    const r = row as Record<string, unknown>;
    return {
      id: String(r.id),
      key: String(r.key),
      question: String(r.question),
      answer: String(r.answer),
      category: String(r.category || "general"),
      updatedAt: String(r.updated_at),
    };
  },
  upsert(item: Omit<QuestionnaireItem, "updatedAt">) {
    getDb()
      .prepare(
        `INSERT INTO questionnaires (id, key, question, answer, category, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET
           question = excluded.question,
           answer = excluded.answer,
           category = excluded.category,
           updated_at = excluded.updated_at`
      )
      .run(
        item.id || `q-${item.key}`,
        item.key,
        item.question,
        item.answer,
        item.category || "general",
        new Date().toISOString()
      );
    return item;
  },
  /** Full-row restore for backup import (keeps updatedAt). */
  restore(item: QuestionnaireItem) {
    getDb()
      .prepare("INSERT INTO questionnaires (id, key, question, answer, category, updated_at) VALUES (?, ?, ?, ?, ?, ?)")
      .run(item.id, item.key, item.question, item.answer, item.category, item.updatedAt);
  },
  remove(idOrKey: string): number {
    const res = getDb().prepare("DELETE FROM questionnaires WHERE id = ? OR key = ?").run(idOrKey, idOrKey);
    return Number((res as unknown as { changes?: number }).changes ?? 0);
  },
  seedDefaults() {
    if (this.list().length > 0) return;
    const defaults = [
      { id: "q-notice", key: "notice_period", question: "What is your notice period or earliest start date?", answer: "2 weeks notice period (immediate start negotiable)", category: "notice_period" },
      { id: "q-visa", key: "sponsorship_required", question: "Will you now or in the future require visa sponsorship?", answer: "Eligible for EU Blue Card in Germany/EU, UK Skilled Worker, or US O-1/TN visa.", category: "visa_sponsorship" },
      { id: "q-salary", key: "target_salary", question: "What is your target annual salary compensation?", answer: "$140,000 - $180,000 USD (or local market equivalent)", category: "salary_expectation" },
      { id: "q-noncompete", key: "non_compete", question: "Are you subject to any non-compete or non-solicitation restrictions?", answer: "No active non-compete agreements.", category: "non_compete" },
    ];
    for (const d of defaults) this.upsert(d);
  },
};
