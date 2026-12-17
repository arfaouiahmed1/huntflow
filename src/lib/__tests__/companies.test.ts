import { describe, it, expect, beforeEach } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { NextRequest } from "next/server";
import {
  companiesRepo,
  contactsRepo,
  jobsRepo,
  migrate,
  normalizeCompanyName,
  resetDatabase,
} from "@/lib/db";
import { GET as GET_ALL_DATA } from "@/app/api/data/route";
import { GET as GET_COLLECTION, POST as POST_COLLECTION } from "@/app/api/data/[collection]/route";
import {
  GET as GET_ENTITY,
  PATCH as PATCH_ENTITY,
  DELETE as DELETE_ENTITY,
} from "@/app/api/data/[collection]/[id]/route";
import { POST as MERGE_COMPANIES } from "@/app/api/data/companies/merge/route";
import type { Contact, JobApplication } from "@/types";

function makeJob(overrides: Partial<JobApplication> & { id: string; company: string }): JobApplication {
  return {
    title: "Software Engineer",
    location: "Remote",
    status: "wishlist",
    jobDescription: "Build great things.",
    createdDate: "2026-05-01",
    ...overrides,
  };
}

function makeContact(overrides: Partial<Contact> & { id: string; name: string; company: string }): Contact {
  return {
    role: "Recruiter",
    email: "person@example.test",
    phone: "",
    linkedin: "",
    source: "linkedin",
    relationship: "recruiter",
    notes: "",
    priority: "medium",
    companyIds: [],
    createdAt: "2026-05-01T10:00:00Z",
    updatedAt: "2026-05-01T10:00:00Z",
    ...overrides,
  };
}

describe("normalizeCompanyName", () => {
  it("trims, lowercases, collapses spaces, and strips common legal suffixes", () => {
    expect(normalizeCompanyName("  Acme   Inc.  ")).toBe("acme");
    expect(normalizeCompanyName("Acme, Inc.")).toBe("acme");
    expect(normalizeCompanyName("ACME INC")).toBe("acme");
    expect(normalizeCompanyName("Acme Ltd.")).toBe("acme");
    expect(normalizeCompanyName("Acme Limited")).toBe("acme");
    expect(normalizeCompanyName("Acme Co., Ltd.")).toBe("acme");
    expect(normalizeCompanyName("Bosch GmbH")).toBe("bosch");
    expect(normalizeCompanyName("DataDome SARL")).toBe("datadome");
    expect(normalizeCompanyName("DataDome S.A.R.L.")).toBe("datadome");
    expect(normalizeCompanyName("Renault SA")).toBe("renault");
    expect(normalizeCompanyName("Renault S.A.")).toBe("renault");
    expect(normalizeCompanyName("Qonto SAS")).toBe("qonto");
    expect(normalizeCompanyName("Stripe L.L.C.")).toBe("stripe");
    expect(normalizeCompanyName("Adyen N.V.")).toBe("adyen");
    expect(normalizeCompanyName("Siemens AG")).toBe("siemens");
  });

  it("preserves meaningful substrings and avoids stripping the entire name", () => {
    expect(normalizeCompanyName("USA Corp")).toBe("usa");
    expect(normalizeCompanyName("SaaS Inc.")).toBe("saas");
    expect(normalizeCompanyName("Inc")).toBe("inc");
    expect(normalizeCompanyName("SA")).toBe("sa");
    expect(normalizeCompanyName("Tiffany & Co.")).toBe("tiffany & co.");
    expect(normalizeCompanyName("   ")).toBe("");
    expect(normalizeCompanyName("")).toBe("");
  });
});

describe("migration backfill & idempotence", () => {
  it("backfills companies from legacy jobs and contacts, preserves first display name, and is idempotent", () => {
    const memDb = new DatabaseSync(":memory:");
    // Simulate a legacy database before companies existed
    memDb.exec(`
      CREATE TABLE jobs (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        company TEXT NOT NULL,
        location TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'wishlist',
        job_description TEXT NOT NULL DEFAULT '',
        created_date TEXT NOT NULL,
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE contacts (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT '',
        company TEXT NOT NULL DEFAULT '',
        email TEXT NOT NULL DEFAULT '',
        phone TEXT NOT NULL DEFAULT '',
        linkedin TEXT NOT NULL DEFAULT '',
        source TEXT NOT NULL DEFAULT 'other',
        relationship TEXT NOT NULL DEFAULT 'other',
        notes TEXT NOT NULL DEFAULT '',
        priority TEXT NOT NULL DEFAULT 'medium',
        last_contacted TEXT,
        company_ids TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE vault_docs (
        id TEXT PRIMARY KEY,
        filename TEXT NOT NULL,
        mime TEXT NOT NULL,
        size INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'indexing',
        embed_model TEXT NOT NULL DEFAULT 'local',
        chunk_count INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );
      CREATE TABLE memory (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        kind TEXT NOT NULL DEFAULT 'note',
        content TEXT NOT NULL,
        job_id TEXT,
        source TEXT NOT NULL DEFAULT 'system',
        importance INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
    `);

    memDb.prepare("INSERT INTO jobs (id, title, company, created_date) VALUES (?, ?, ?, ?)").run("j1", "Backend", "Acme Inc.", "2026-01-01");
    memDb.prepare("INSERT INTO jobs (id, title, company, created_date) VALUES (?, ?, ?, ?)").run("j2", "Frontend", "  acme  ", "2026-01-02");
    memDb.prepare("INSERT INTO jobs (id, title, company, created_date) VALUES (?, ?, ?, ?)").run("j3", "ML", "Bosch GmbH", "2026-01-03");
    memDb.prepare("INSERT INTO jobs (id, title, company, created_date) VALUES (?, ?, ?, ?)").run("j4", "Ghost", "   ", "2026-01-04");

    memDb.prepare("INSERT INTO contacts (id, name, company, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").run("c1", "Alice", "ACME Corp", "2026-01-05", "2026-01-05");
    memDb.prepare("INSERT INTO contacts (id, name, company, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").run("c2", "Bob", "DataDome SARL", "2026-01-06", "2026-01-06");
    memDb.prepare("INSERT INTO contacts (id, name, company, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").run("c3", "Cara", "DataDome S.A.R.L.", "2026-01-07", "2026-01-07");
    memDb.prepare("INSERT INTO contacts (id, name, company, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").run("c4", "Dan", "", "2026-01-08", "2026-01-08");

    migrate(memDb);

    const companiesFirst = memDb
      .prepare("SELECT id, name, normalized_name, created_at FROM companies ORDER BY normalized_name ASC")
      .all() as Array<{ id: string; name: string; normalized_name: string; created_at: string }>;

    expect(companiesFirst.map((c) => [c.normalized_name, c.name])).toEqual([
      ["acme", "Acme Inc."],
      ["bosch", "Bosch GmbH"],
      ["datadome", "DataDome SARL"],
    ]);

    const jobLinksFirst = memDb.prepare("SELECT id, company_id FROM jobs ORDER BY id ASC").all() as Array<{ id: string; company_id: string | null }>;
    const contactLinksFirst = memDb.prepare("SELECT id, company_id FROM contacts ORDER BY id ASC").all() as Array<{ id: string; company_id: string | null }>;

    const byNorm = new Map(companiesFirst.map((c) => [c.normalized_name, c.id]));
    expect(jobLinksFirst).toEqual([
      { id: "j1", company_id: byNorm.get("acme") },
      { id: "j2", company_id: byNorm.get("acme") },
      { id: "j3", company_id: byNorm.get("bosch") },
      { id: "j4", company_id: null },
    ]);
    expect(contactLinksFirst).toEqual([
      { id: "c1", company_id: byNorm.get("acme") },
      { id: "c2", company_id: byNorm.get("datadome") },
      { id: "c3", company_id: byNorm.get("datadome") },
      { id: "c4", company_id: null },
    ]);

    // Running migrate a second time must change nothing
    migrate(memDb);

    const companiesSecond = memDb
      .prepare("SELECT id, name, normalized_name, created_at FROM companies ORDER BY normalized_name ASC")
      .all();
    const jobLinksSecond = memDb.prepare("SELECT id, company_id FROM jobs ORDER BY id ASC").all();
    const contactLinksSecond = memDb.prepare("SELECT id, company_id FROM contacts ORDER BY id ASC").all();

    expect(companiesSecond).toEqual(companiesFirst);
    expect(jobLinksSecond).toEqual(jobLinksFirst);
    expect(contactLinksSecond).toEqual(contactLinksFirst);

    memDb.close();
  });
});

describe("companiesRepo — auto-linking, delete unlinking, and merge", () => {
  beforeEach(() => {
    resetDatabase();
  });

  it("auto-links jobs and contacts via findOrCreateByName on upsert and preserves explicit companyId", () => {
    const j1 = jobsRepo.upsert(makeJob({ id: "auto-j1", company: "Linear, Inc." }));
    expect(j1.companyId).toBeTruthy();

    const j2 = jobsRepo.upsert(makeJob({ id: "auto-j2", company: "  linear  " }));
    expect(j2.companyId).toBe(j1.companyId);

    const c1 = contactsRepo.upsert(makeContact({ id: "auto-c1", name: "Maya", company: "Linear LLC" }));
    expect(c1.companyId).toBe(j1.companyId);

    // Display name keeps first occurrence
    const company = companiesRepo.get(j1.companyId!);
    expect(company?.name).toBe("Linear, Inc.");
    expect(company?.normalizedName).toBe("linear");

    // Blank company names do not create companies
    const countBefore = companiesRepo.list().length;
    const blankJob = jobsRepo.upsert(makeJob({ id: "auto-j-blank", company: "   " }));
    const blankContact = contactsRepo.upsert(makeContact({ id: "auto-c-blank", name: "Anon", company: "" }));
    expect(blankJob.companyId).toBeUndefined();
    expect(blankContact.companyId).toBeUndefined();
    expect(companiesRepo.list().length).toBe(countBefore);

    // Updating a job with an explicit companyId preserves it (e.g. after merge)
    const other = companiesRepo.findOrCreateByName("OtherCo")!;
    jobsRepo.upsert({ ...j1, status: "applied", companyId: other.id });
    expect(jobsRepo.get("auto-j1")?.companyId).toBe(other.id);
  });

  it("delete unlinks jobs and contacts without deleting them", () => {
    const j = jobsRepo.upsert(makeJob({ id: "del-j1", company: "Vercel Inc." }));
    const c = contactsRepo.upsert(makeContact({ id: "del-c1", name: "Sam", company: "Vercel" }));
    const companyId = j.companyId!;
    expect(c.companyId).toBe(companyId);

    companiesRepo.remove(companyId);

    expect(companiesRepo.get(companyId)).toBeNull();
    const jobAfter = jobsRepo.get("del-j1");
    const contactAfter = contactsRepo.get("del-c1");
    expect(jobAfter).not.toBeNull();
    expect(jobAfter?.company).toBe("Vercel Inc.");
    expect(jobAfter?.companyId).toBeUndefined();
    expect(contactAfter).not.toBeNull();
    expect(contactAfter?.company).toBe("Vercel");
    expect(contactAfter?.companyId).toBeUndefined();
  });

  it("merges two companies: moves job and contact links, combines metadata, and deletes the duplicate", () => {
    const source = companiesRepo.upsert({
      id: "co-merge-src",
      name: "Mistral AI Labs",
      normalizedName: "mistral ai labs",
      website: "https://mistral.ai",
      location: "",
      notes: "Source note",
      createdAt: "2026-04-01T00:00:00Z",
    });
    const target = companiesRepo.upsert({
      id: "co-merge-tgt",
      name: "Mistral AI",
      normalizedName: "mistral ai",
      website: "",
      location: "Paris",
      notes: "Target note",
      createdAt: "2026-03-01T00:00:00Z",
    });

    jobsRepo.upsert(makeJob({ id: "m-j1", company: "Mistral AI Labs", companyId: source.id }));
    jobsRepo.upsert(makeJob({ id: "m-j2", company: "Mistral AI", companyId: target.id }));
    contactsRepo.upsert(makeContact({ id: "m-c1", name: "Claire", company: "Mistral AI Labs", companyId: source.id }));
    contactsRepo.upsert(makeContact({ id: "m-c2", name: "Luc", company: "Mistral AI", companyId: target.id }));

    const merged = companiesRepo.merge(source.id, target.id);

    expect(companiesRepo.get(source.id)).toBeNull();
    expect(merged.id).toBe(target.id);
    expect(merged.website).toBe("https://mistral.ai");
    expect(merged.location).toBe("Paris");
    expect(merged.notes).toBe("Target note\n\nSource note");

    expect(jobsRepo.get("m-j1")?.companyId).toBe(target.id);
    expect(jobsRepo.get("m-j2")?.companyId).toBe(target.id);
    expect(contactsRepo.get("m-c1")?.companyId).toBe(target.id);
    expect(contactsRepo.get("m-c2")?.companyId).toBe(target.id);
  });

  it("exposes companies through /api/data, /api/data/companies, and /api/data/companies/merge", async () => {
    // POST a job -> auto-links and returns item + company
    const jobRes = await POST_COLLECTION(
      new NextRequest("http://localhost/api/data/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(makeJob({ id: "api-j1", company: "Datadog Inc." })),
      }),
      { params: Promise.resolve({ collection: "jobs" }) }
    );
    expect(jobRes.status).toBe(200);
    const jobPayload = await jobRes.json();
    expect(jobPayload.item.companyId).toBeTruthy();
    expect(jobPayload.company.name).toBe("Datadog Inc.");
    const datadogId = jobPayload.company.id as string;

    // GET /api/data includes companies
    const allRes = await GET_ALL_DATA();
    expect(allRes.status).toBe(200);
    const allData = await allRes.json();
    expect(Array.isArray(allData.companies)).toBe(true);
    expect(allData.companies.some((c: { id: string }) => c.id === datadogId)).toBe(true);

    // GET /api/data/companies lists companies
    const listRes = await GET_COLLECTION(new NextRequest("http://localhost/api/data/companies"), {
      params: Promise.resolve({ collection: "companies" }),
    });
    expect(listRes.status).toBe(200);
    const listData = await listRes.json();
    expect(listData.companies.some((c: { id: string }) => c.id === datadogId)).toBe(true);

    // PATCH /api/data/companies/[id] edits metadata
    const patchRes = await PATCH_ENTITY(
      new NextRequest(`http://localhost/api/data/companies/${datadogId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ website: "https://datadoghq.com", location: "Paris / NYC", notes: "Observability" }),
      }),
      { params: Promise.resolve({ collection: "companies", id: datadogId }) }
    );
    expect(patchRes.status).toBe(200);
    const patched = await patchRes.json();
    expect(patched.item.website).toBe("https://datadoghq.com");

    // GET /api/data/companies/[id]
    const getRes = await GET_ENTITY(new NextRequest(`http://localhost/api/data/companies/${datadogId}`), {
      params: Promise.resolve({ collection: "companies", id: datadogId }),
    });
    expect(getRes.status).toBe(200);
    expect((await getRes.json()).item.location).toBe("Paris / NYC");

    // Merge another company into Datadog via POST /api/data/companies/merge
    const dup = companiesRepo.findOrCreateByName("Datadog Europe")!;
    contactsRepo.upsert(makeContact({ id: "api-c1", name: "Eva", company: "Datadog Europe", companyId: dup.id }));
    const mergeRes = await MERGE_COMPANIES(
      new NextRequest("http://localhost/api/data/companies/merge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sourceId: dup.id, targetId: datadogId }),
      })
    );
    expect(mergeRes.status).toBe(200);
    expect(companiesRepo.get(dup.id)).toBeNull();
    expect(contactsRepo.get("api-c1")?.companyId).toBe(datadogId);

    // Invalid merge returns 400 / 404
    const selfMerge = await MERGE_COMPANIES(
      new NextRequest("http://localhost/api/data/companies/merge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sourceId: datadogId, targetId: datadogId }),
      })
    );
    expect(selfMerge.status).toBe(400);

    // DELETE /api/data/companies/[id] unlinks without deleting
    const delRes = await DELETE_ENTITY(new NextRequest(`http://localhost/api/data/companies/${datadogId}`, { method: "DELETE" }), {
      params: Promise.resolve({ collection: "companies", id: datadogId }),
    });
    expect(delRes.status).toBe(200);
    expect(jobsRepo.get("api-j1")?.companyId).toBeUndefined();
    expect(contactsRepo.get("api-c1")?.companyId).toBeUndefined();
  });
});
