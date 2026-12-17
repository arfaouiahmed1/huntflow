import { describe, it, expect, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { GET, POST, MAX_CSV_BYTES } from "@/app/api/data/csv/route";
import { contactsRepo, jobsRepo } from "@/lib/db";
import { UTF8_BOM } from "@/lib/csv";
import { todayDateOnly } from "@/lib/dateOnly";
import type { Contact, JobApplication } from "@/types";

function getReq(query: string) {
  return new NextRequest(`http://localhost/api/data/csv${query}`, { method: "GET" });
}

function postCsv(query: string, body: string, headers: Record<string, string> = {}) {
  return new NextRequest(`http://localhost/api/data/csv${query}`, {
    method: "POST",
    headers: { "Content-Type": "text/csv; charset=utf-8", ...headers },
    body,
  });
}

describe("/api/data/csv", () => {
  beforeEach(() => {
    jobsRepo.removeAll();
    contactsRepo.removeAll();
  });

  it("exports jobs and re-imports them into an empty DB reproducing records", async () => {
    const seedJobs: JobApplication[] = [
      {
        id: "job-csv-1",
        title: 'Staff "Platform" Engineer, Core',
        company: "München Straße Café",
        location: "Berlin, Germany",
        status: "interviewing",
        url: "https://example.com/jobs/1",
        salary: "€120k–€140k",
        appliedDate: "2026-08-10",
        followUpDue: "2026-08-20",
        deadline: "2026-08-31",
        priority: "high",
        jobDescription: "",
        notes: "Great team, discussed é/ü/ß\nوالمقابلة القادمة تقنية",
        createdDate: "2026-08-01",
      },
      {
        id: "job-csv-2",
        title: "Backend Engineer",
        company: "Linear",
        location: "Remote",
        status: "wishlist",
        jobDescription: "",
        createdDate: "2026-08-02",
      },
    ];
    for (const j of seedJobs) jobsRepo.upsert(j);

    const exportRes = await GET(getReq("?collection=jobs"));
    expect(exportRes.status).toBe(200);
    expect(exportRes.headers.get("content-type")).toContain("text/csv");
    expect(exportRes.headers.get("content-disposition")).toBe(
      `attachment; filename="huntflow-jobs-${todayDateOnly()}.csv"`
    );
    const bytes = new Uint8Array(await exportRes.arrayBuffer());
    expect(Array.from(bytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
    const csvText = new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
    expect(csvText.startsWith(UTF8_BOM)).toBe(true);

    // Wipe DB and import exported CSV
    jobsRepo.removeAll();
    expect(jobsRepo.list()).toHaveLength(0);

    const importRes = await POST(postCsv("?collection=jobs", csvText));
    expect(importRes.status).toBe(200);
    const summary = await importRes.json();
    expect(summary).toEqual({ created: 2, updated: 0, skipped: [], ignoredColumns: [] });

    const restored1 = jobsRepo.get("job-csv-1");
    expect(restored1).toMatchObject({
      id: "job-csv-1",
      title: 'Staff "Platform" Engineer, Core',
      company: "München Straße Café",
      location: "Berlin, Germany",
      status: "interviewing",
      url: "https://example.com/jobs/1",
      salary: "€120k–€140k",
      appliedDate: "2026-08-10",
      followUpDue: "2026-08-20",
      deadline: "2026-08-31",
      priority: "high",
      notes: "Great team, discussed é/ü/ß\nوالمقابلة القادمة تقنية",
    });

    const restored2 = jobsRepo.get("job-csv-2");
    expect(restored2).toMatchObject({
      id: "job-csv-2",
      title: "Backend Engineer",
      company: "Linear",
      location: "Remote",
      status: "wishlist",
    });
  });

  it("exports contacts and re-imports them into an empty DB reproducing records", async () => {
    const seedContact: Contact = {
      id: "contact-csv-1",
      name: "Renée Müller",
      role: "Engineering Manager",
      company: "Café Tech",
      email: "renee@cafetech.example",
      phone: "+49 30 123456",
      linkedin: "https://linkedin.com/in/renee",
      source: "linkedin",
      relationship: "hiring_manager",
      notes: "Met at conference\nFollow up about Q4 role",
      priority: "high",
      lastContacted: "2026-08-14T10:30:00.000Z",
      companyIds: [],
      createdAt: "2026-08-01T00:00:00.000Z",
      updatedAt: "2026-08-01T00:00:00.000Z",
    };
    contactsRepo.upsert(seedContact);

    const exportRes = await GET(getReq("?collection=contacts"));
    expect(exportRes.status).toBe(200);
    expect(exportRes.headers.get("content-disposition")).toBe(
      `attachment; filename="huntflow-contacts-${todayDateOnly()}.csv"`
    );
    const bytes = new Uint8Array(await exportRes.arrayBuffer());
    expect(Array.from(bytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
    const csvText = new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
    expect(csvText.startsWith(UTF8_BOM)).toBe(true);

    contactsRepo.removeAll();
    expect(contactsRepo.list()).toHaveLength(0);

    const importRes = await POST(postCsv("?collection=contacts", csvText));
    expect(importRes.status).toBe(200);
    expect(await importRes.json()).toEqual({ created: 1, updated: 0, skipped: [], ignoredColumns: [] });

    const restored = contactsRepo.get("contact-csv-1");
    expect(restored).toMatchObject({
      id: "contact-csv-1",
      name: "Renée Müller",
      role: "Engineering Manager",
      company: "Café Tech",
      email: "renee@cafetech.example",
      phone: "+49 30 123456",
      linkedin: "https://linkedin.com/in/renee",
      source: "linkedin",
      relationship: "hiring_manager",
      notes: "Met at conference\nFollow up about Q4 role",
      priority: "high",
      lastContacted: "2026-08-14T10:30:00.000Z",
    });
  });

  it("updates existing records by id modifying only columns present in CSV", async () => {
    jobsRepo.upsert({
      id: "job-upd-1",
      title: "Frontend Engineer",
      company: "Vercel",
      location: "Remote",
      status: "applied",
      salary: "$180k",
      appliedDate: "2026-08-05",
      priority: "high",
      jobDescription: "Original JD stays intact",
      notes: "Initial note",
      createdDate: "2026-08-01",
    });

    const csv = "id,status,notes\njob-upd-1,offer,Received verbal offer!\n";
    const res = await POST(postCsv("?collection=jobs", csv));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ created: 0, updated: 1, skipped: [], ignoredColumns: [] });

    const updated = jobsRepo.get("job-upd-1");
    expect(updated).toMatchObject({
      id: "job-upd-1",
      title: "Frontend Engineer",
      company: "Vercel",
      location: "Remote",
      status: "offer",
      salary: "$180k",
      appliedDate: "2026-08-05",
      priority: "high",
      jobDescription: "Original JD stays intact",
      notes: "Received verbal offer!",
      createdDate: "2026-08-01",
    });
  });

  it("skips rows with invalid status or invalid dates with clear reasons and imports valid rows", async () => {
    const csv = [
      "title,company,status,appliedDate,deadline",
      "Valid Role,Acme,applied,2026-08-12,2026-09-01",
      "Bad Status Role,Beta,ghosted,2026-08-12,",
      "Bad Date Role,Gamma,wishlist,2026-02-30,",
      "Missing Company,,applied,2026-08-12,",
    ].join("\n");

    const res = await POST(postCsv("?collection=jobs", csv));
    expect(res.status).toBe(200);
    const body = await res.json();

    expect(body.created).toBe(1);
    expect(body.updated).toBe(0);
    expect(body.ignoredColumns).toEqual([]);
    expect(body.skipped).toHaveLength(3);
    expect(body.skipped[0]).toEqual({
      row: 3,
      reason: expect.stringMatching(/invalid status "ghosted"/i),
    });
    expect(body.skipped[1]).toEqual({
      row: 4,
      reason: expect.stringMatching(/invalid appliedDate "2026-02-30"/i),
    });
    expect(body.skipped[2]).toEqual({
      row: 5,
      reason: expect.stringMatching(/missing required field: company/i),
    });

    const jobs = jobsRepo.list();
    expect(jobs).toHaveLength(1);
    expect(jobs[0].title).toBe("Valid Role");
    expect(jobs[0].id).toMatch(/^[0-9a-f-]{36}$/i);
  });

  it("maps Notion and LinkedIn alias headers and reports unknown columns", async () => {
    const jobsCsv = [
      "Company Name,Role,Date Applied,Link,Stage,Notion Score",
      "Stripe,Staff Engineer,2026-08-11,https://stripe.com/jobs/1,Applied,99",
    ].join("\n");

    const jobsRes = await POST(postCsv("?collection=jobs", jobsCsv));
    expect(jobsRes.status).toBe(200);
    const jobsSummary = await jobsRes.json();
    expect(jobsSummary).toEqual({
      created: 1,
      updated: 0,
      skipped: [],
      ignoredColumns: ["Notion Score"],
    });

    const [job] = jobsRepo.list();
    expect(job).toMatchObject({
      company: "Stripe",
      title: "Staff Engineer",
      appliedDate: "2026-08-11",
      url: "https://stripe.com/jobs/1",
      status: "applied",
    });

    const contactsCsv = [
      "First Name,Last Name,Email Address,Company Name,Position,URL,Connected On",
      "Ada,Lovelace,ada@analytical.io,Analytical Engine,Lead Recruiter,https://linkedin.com/in/ada,15 Aug 2026",
    ].join("\n");

    const contactsRes = await POST(postCsv("?collection=contacts", contactsCsv));
    expect(contactsRes.status).toBe(200);
    const contactsSummary = await contactsRes.json();
    expect(contactsSummary).toEqual({
      created: 1,
      updated: 0,
      skipped: [],
      ignoredColumns: ["Connected On"],
    });

    const [contact] = contactsRepo.list();
    expect(contact).toMatchObject({
      name: "Ada Lovelace",
      email: "ada@analytical.io",
      company: "Analytical Engine",
      role: "Lead Recruiter",
      linkedin: "https://linkedin.com/in/ada",
    });
  });

  it("rejects oversized CSV bodies (> 2 MB) with 413", async () => {
    const header = "title,company,notes\n";
    const oversized = header + `Eng,Acme,${"a".repeat(MAX_CSV_BYTES + 100)}\n`;

    const res = await POST(postCsv("?collection=jobs", oversized));
    expect(res.status).toBe(413);
    expect((await res.json()).error).toMatch(/2 MB/i);
    expect(jobsRepo.list()).toHaveLength(0);
  });

  it("rejects missing header rows and invalid collections with 400", async () => {
    const badCol = await GET(getReq("?collection=invalid"));
    expect(badCol.status).toBe(400);

    const emptyPost = await POST(postCsv("?collection=jobs", ""));
    expect(emptyPost.status).toBe(400);
    expect((await emptyPost.json()).error).toMatch(/header row/i);
  });
});
