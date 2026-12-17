import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { contactsRepo, getDb, jobsRepo } from "@/lib/db";
import { AppError, toErrorMessage } from "@/lib/errors";
import { todayDateOnly } from "@/lib/dateOnly";
import {
  unguardFormula,
  CONTACT_CSV_COLUMNS,
  JOB_CSV_COLUMNS,
  contactToCsvRow,
  jobToCsvRow,
  mapHeaders,
  parse,
  parseCsvDateOnly,
  parseCsvDateOrTimestamp,
  stringify,
  type ContactCsvMappedKey,
  type CsvCollection,
  type JobCsvColumn,
} from "@/lib/csv";
import type { Contact, JobApplication } from "@/types";

export const dynamic = "force-dynamic";

export const MAX_CSV_BYTES = 2 * 1024 * 1024; // 2 MB

const CollectionSchema = z.enum(["jobs", "contacts"]);
const JobStatusSchema = z.enum(["wishlist", "applied", "interviewing", "offer", "rejected"]);
const PrioritySchema = z.enum(["high", "medium", "low"]);
const ContactSourceSchema = z.enum(["linkedin", "email", "event", "referral", "other"]);
const ContactRelationshipSchema = z.enum([
  "recruiter",
  "hiring_manager",
  "referral",
  "talent_lead",
  "alumni",
  "other",
]);

interface SkippedRow {
  row: number;
  reason: string;
}

interface ImportSummary {
  created: number;
  updated: number;
  skipped: SkippedRow[];
  ignoredColumns: string[];
}

function parseCollection(req: NextRequest): CsvCollection {
  const parsed = CollectionSchema.safeParse(req.nextUrl.searchParams.get("collection"));
  if (!parsed.success) {
    throw new AppError('Invalid or missing collection (expected "jobs" or "contacts").', "BAD_QUERY", 400);
  }
  return parsed.data;
}

async function readCsvBodyWithLimit(req: NextRequest, maxBytes: number): Promise<string> {
  const contentLengthHeader = req.headers.get("content-length");
  if (contentLengthHeader !== null) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new AppError("CSV payload exceeds the 2 MB limit.", "PAYLOAD_TOO_LARGE", 413);
    }
  }

  if (!req.body) {
    const text = await req.text();
    if (Buffer.byteLength(text, "utf8") > maxBytes) {
      throw new AppError("CSV payload exceeds the 2 MB limit.", "PAYLOAD_TOO_LARGE", 413);
    }
    return text;
  }

  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    totalBytes += value.byteLength;
    if (totalBytes > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new AppError("CSV payload exceeds the 2 MB limit.", "PAYLOAD_TOO_LARGE", 413);
    }
    chunks.push(value);
  }

  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder("utf-8").decode(combined);
}

function cell(row: string[], index: number | undefined): string {
  if (index === undefined) return "";
  return unguardFormula(row[index] ?? "");
}

function importJobs(rows: string[][]): ImportSummary {
  const { columnIndex, presentFields, ignoredColumns } = mapHeaders(rows[0], "jobs");
  const get = (row: string[], key: JobCsvColumn) => cell(row, columnIndex[key]);

  let created = 0;
  let updated = 0;
  const skipped: SkippedRow[] = [];
  const today = todayDateOnly();

  for (let i = 1; i < rows.length; i++) {
    const row = rows[i];
    const rowNum = i + 1;
    if (row.every((c) => !c.trim())) continue;

    const rawId = presentFields.has("id") ? get(row, "id").trim() : "";
    const existing = rawId ? jobsRepo.get(rawId) : null;

    const errors: string[] = [];

    // Validate status if present and non-empty
    let parsedStatus: JobApplication["status"] | undefined;
    if (presentFields.has("status")) {
      const rawStatus = get(row, "status").trim();
      if (rawStatus !== "") {
        const res = JobStatusSchema.safeParse(rawStatus.toLowerCase());
        if (!res.success) {
          errors.push(
            `Invalid status "${rawStatus}" (expected wishlist, applied, interviewing, offer, or rejected)`
          );
        } else {
          parsedStatus = res.data;
        }
      }
    }

    // Validate priority if present and non-empty
    let parsedPriority: JobApplication["priority"] | undefined;
    let clearPriority = false;
    if (presentFields.has("priority")) {
      const rawPriority = get(row, "priority").trim();
      if (rawPriority === "") {
        clearPriority = true;
      } else {
        const res = PrioritySchema.safeParse(rawPriority.toLowerCase());
        if (!res.success) {
          errors.push(`Invalid priority "${rawPriority}" (expected high, medium, or low)`);
        } else {
          parsedPriority = res.data;
        }
      }
    }

    // Validate date-only columns
    const dateValues: Partial<Record<"appliedDate" | "followUpDue" | "deadline", string | undefined>> = {};
    for (const dateField of ["appliedDate", "followUpDue", "deadline"] as const) {
      if (!presentFields.has(dateField)) continue;
      const rawDate = get(row, dateField).trim();
      if (rawDate === "") {
        dateValues[dateField] = undefined;
      } else {
        const normalized = parseCsvDateOnly(rawDate);
        if (!normalized) {
          errors.push(`Invalid ${dateField} "${rawDate}" (expected YYYY-MM-DD)`);
        } else {
          dateValues[dateField] = normalized;
        }
      }
    }

    const rawTitle = presentFields.has("title") ? get(row, "title").trim() : "";
    const rawCompany = presentFields.has("company") ? get(row, "company").trim() : "";

    if (!existing) {
      if (!rawTitle) errors.push("Missing required field: title");
      if (!rawCompany) errors.push("Missing required field: company");
    }

    if (errors.length > 0) {
      skipped.push({ row: rowNum, reason: errors.join("; ") });
      continue;
    }

    if (existing) {
      const next: JobApplication = { ...existing };
      if (presentFields.has("title") && rawTitle) next.title = rawTitle;
      if (presentFields.has("company") && rawCompany) next.company = rawCompany;
      if (presentFields.has("location")) next.location = get(row, "location").trim();
      if (parsedStatus !== undefined) next.status = parsedStatus;
      if (presentFields.has("url")) next.url = get(row, "url").trim() || undefined;
      if (presentFields.has("salary")) next.salary = get(row, "salary").trim() || undefined;
      if (presentFields.has("appliedDate")) next.appliedDate = dateValues.appliedDate;
      if (presentFields.has("followUpDue")) next.followUpDue = dateValues.followUpDue;
      if (presentFields.has("deadline")) next.deadline = dateValues.deadline;
      if (presentFields.has("priority")) next.priority = clearPriority ? undefined : parsedPriority;
      if (presentFields.has("notes")) next.notes = get(row, "notes") || undefined;

      jobsRepo.upsert(next);
      updated++;
    } else {
      const next: JobApplication = {
        id: rawId || crypto.randomUUID(),
        title: rawTitle,
        company: rawCompany,
        location: presentFields.has("location") ? get(row, "location").trim() : "",
        status: parsedStatus ?? "wishlist",
        url: presentFields.has("url") ? get(row, "url").trim() || undefined : undefined,
        salary: presentFields.has("salary") ? get(row, "salary").trim() || undefined : undefined,
        appliedDate: dateValues.appliedDate,
        followUpDue: dateValues.followUpDue,
        deadline: dateValues.deadline,
        priority: parsedPriority,
        jobDescription: "",
        notes: presentFields.has("notes") ? get(row, "notes") || undefined : undefined,
        createdDate: today,
      };
      jobsRepo.upsert(next);
      created++;
    }
  }

  return { created, updated, skipped, ignoredColumns };
}

function resolveContactName(row: string[], columnIndex: Partial<Record<ContactCsvMappedKey, number>>): string {
  const explicit = cell(row, columnIndex.name).trim();
  if (explicit) return explicit;
  const first = cell(row, columnIndex.firstName).trim();
  const last = cell(row, columnIndex.lastName).trim();
  return [first, last].filter(Boolean).join(" ");
}

function importContacts(rows: string[][]): ImportSummary {
  const { columnIndex, presentFields, ignoredColumns } = mapHeaders(rows[0], "contacts");
  const get = (row: string[], key: ContactCsvMappedKey) => cell(row, columnIndex[key]);

  let created = 0;
  let updated = 0;
  const skipped: SkippedRow[] = [];
  const nowIso = new Date().toISOString();

  for (let i = 1; i < rows.length; i++) {
    const row = rows[i];
    const rowNum = i + 1;
    if (row.every((c) => !c.trim())) continue;

    const rawId = presentFields.has("id") ? get(row, "id").trim() : "";
    const existing = rawId ? contactsRepo.get(rawId) : null;

    const errors: string[] = [];

    const resolvedName = presentFields.has("name") ? resolveContactName(row, columnIndex) : "";
    if (!existing && !resolvedName) {
      errors.push("Missing required field: name");
    }

    let parsedSource: Contact["source"] | undefined;
    if (presentFields.has("source")) {
      const rawSource = get(row, "source").trim();
      if (rawSource !== "") {
        const res = ContactSourceSchema.safeParse(rawSource.toLowerCase());
        if (!res.success) {
          errors.push(`Invalid source "${rawSource}" (expected linkedin, email, event, referral, or other)`);
        } else {
          parsedSource = res.data;
        }
      }
    }

    let parsedRelationship: Contact["relationship"] | undefined;
    if (presentFields.has("relationship")) {
      const rawRel = get(row, "relationship").trim();
      if (rawRel !== "") {
        const res = ContactRelationshipSchema.safeParse(rawRel.toLowerCase());
        if (!res.success) {
          errors.push(
            `Invalid relationship "${rawRel}" (expected recruiter, hiring_manager, referral, talent_lead, alumni, or other)`
          );
        } else {
          parsedRelationship = res.data;
        }
      }
    }

    let parsedPriority: Contact["priority"] | undefined;
    if (presentFields.has("priority")) {
      const rawPriority = get(row, "priority").trim();
      if (rawPriority !== "") {
        const res = PrioritySchema.safeParse(rawPriority.toLowerCase());
        if (!res.success) {
          errors.push(`Invalid priority "${rawPriority}" (expected high, medium, or low)`);
        } else {
          parsedPriority = res.data;
        }
      }
    }

    let parsedLastContacted: string | undefined;
    if (presentFields.has("lastContacted")) {
      const rawDate = get(row, "lastContacted").trim();
      if (rawDate !== "") {
        const normalized = parseCsvDateOrTimestamp(rawDate);
        if (!normalized) {
          errors.push(`Invalid lastContacted "${rawDate}" (expected YYYY-MM-DD or ISO date)`);
        } else {
          parsedLastContacted = normalized;
        }
      }
    }

    if (errors.length > 0) {
      skipped.push({ row: rowNum, reason: errors.join("; ") });
      continue;
    }

    if (existing) {
      const next: Contact = { ...existing, updatedAt: nowIso };
      if (presentFields.has("name") && resolvedName) next.name = resolvedName;
      if (presentFields.has("email")) next.email = get(row, "email").trim();
      if (presentFields.has("company")) next.company = get(row, "company").trim();
      if (presentFields.has("role")) next.role = get(row, "role").trim();
      if (presentFields.has("linkedin")) next.linkedin = get(row, "linkedin").trim();
      if (presentFields.has("phone")) next.phone = get(row, "phone").trim();
      if (parsedSource !== undefined) next.source = parsedSource;
      if (parsedRelationship !== undefined) next.relationship = parsedRelationship;
      if (parsedPriority !== undefined) next.priority = parsedPriority;
      if (presentFields.has("notes")) next.notes = get(row, "notes");
      if (presentFields.has("lastContacted")) next.lastContacted = parsedLastContacted;

      contactsRepo.upsert(next);
      updated++;
    } else {
      const next: Contact = {
        id: rawId || crypto.randomUUID(),
        name: resolvedName,
        email: presentFields.has("email") ? get(row, "email").trim() : "",
        company: presentFields.has("company") ? get(row, "company").trim() : "",
        role: presentFields.has("role") ? get(row, "role").trim() : "",
        linkedin: presentFields.has("linkedin") ? get(row, "linkedin").trim() : "",
        phone: presentFields.has("phone") ? get(row, "phone").trim() : "",
        source: parsedSource ?? "other",
        relationship: parsedRelationship ?? "other",
        priority: parsedPriority ?? "medium",
        notes: presentFields.has("notes") ? get(row, "notes") : "",
        lastContacted: parsedLastContacted,
        companyIds: [],
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      contactsRepo.upsert(next);
      created++;
    }
  }

  return { created, updated, skipped, ignoredColumns };
}

export async function GET(req: NextRequest) {
  try {
    const collection = parseCollection(req);
    const stamp = todayDateOnly();
    const rows =
      collection === "jobs"
        ? [[...JOB_CSV_COLUMNS], ...jobsRepo.list().map(jobToCsvRow)]
        : [[...CONTACT_CSV_COLUMNS], ...contactsRepo.list().map(contactToCsvRow)];
    const csv = stringify(rows);

    return new NextResponse(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="huntflow-${collection}-${stamp}.csv"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    if (err instanceof AppError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: toErrorMessage(err) }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const collection = parseCollection(req);
    const csvText = await readCsvBodyWithLimit(req, MAX_CSV_BYTES);

    let rows: string[][];
    try {
      rows = parse(csvText);
    } catch (err) {
      throw new AppError(toErrorMessage(err), "BAD_CSV", 400);
    }

    if (rows.length === 0 || rows[0].every((h) => !h.trim())) {
      throw new AppError("CSV must include a header row.", "BAD_CSV", 400);
    }

    const db = getDb();
    db.exec("BEGIN");
    try {
      const summary = collection === "jobs" ? importJobs(rows) : importContacts(rows);
      db.exec("COMMIT");
      return NextResponse.json(summary);
    } catch (err) {
      try {
        db.exec("ROLLBACK");
      } catch {
        /* ignore rollback failure */
      }
      throw err;
    }
  } catch (err) {
    if (err instanceof AppError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: toErrorMessage(err) }, { status: 500 });
  }
}
