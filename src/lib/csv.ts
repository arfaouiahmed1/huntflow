import type { Contact, JobApplication } from "@/types";
import { localDateString, parseDateOnly } from "@/lib/dateOnly";

export const UTF8_BOM = "\uFEFF";

export type CsvCollection = "jobs" | "contacts";

export const JOB_CSV_COLUMNS = [
  "id",
  "title",
  "company",
  "location",
  "status",
  "url",
  "salary",
  "appliedDate",
  "followUpDue",
  "deadline",
  "priority",
  "notes",
] as const;

export type JobCsvColumn = (typeof JOB_CSV_COLUMNS)[number];

export const CONTACT_CSV_COLUMNS = [
  "id",
  "name",
  "email",
  "company",
  "role",
  "linkedin",
  "phone",
  "source",
  "relationship",
  "priority",
  "notes",
  "lastContacted",
] as const;

export type ContactCsvColumn = (typeof CONTACT_CSV_COLUMNS)[number];

export type ContactCsvMappedKey = ContactCsvColumn | "firstName" | "lastName";

/**
 * Normalize a raw CSV header for case-insensitive matching across spaces,
 * underscores, and hyphens (e.g. "Applied Date", "applied_date", "appliedDate").
 */
export function normalizeHeaderKey(header: string): string {
  return header.trim().toLowerCase().replace(/[\s_-]+/g, "");
}

/**
 * Single alias table mapping normalized header names (including Notion and
 * LinkedIn exports) to canonical field names.
 */
export const HEADER_ALIASES: {
  jobs: Record<string, JobCsvColumn>;
  contacts: Record<string, ContactCsvMappedKey>;
} = {
  jobs: {
    id: "id",
    jobid: "id",
    applicationid: "id",
    title: "title",
    position: "title",
    role: "title",
    jobtitle: "title",
    positiontitle: "title",
    rolename: "title",
    company: "company",
    companyname: "company",
    organization: "company",
    employer: "company",
    location: "location",
    city: "location",
    worklocation: "location",
    status: "status",
    stage: "status",
    applicationstatus: "status",
    url: "url",
    link: "url",
    joburl: "url",
    joblink: "url",
    postingurl: "url",
    applicationurl: "url",
    website: "url",
    salary: "salary",
    compensation: "salary",
    salaryrange: "salary",
    pay: "salary",
    applieddate: "appliedDate",
    dateapplied: "appliedDate",
    appliedon: "appliedDate",
    applicationdate: "appliedDate",
    applied: "appliedDate",
    followupdue: "followUpDue",
    followup: "followUpDue",
    followupdate: "followUpDue",
    nextfollowup: "followUpDue",
    deadline: "deadline",
    duedate: "deadline",
    closingdate: "deadline",
    applicationdeadline: "deadline",
    priority: "priority",
    notes: "notes",
    note: "notes",
    comments: "notes",
    comment: "notes",
  },
  contacts: {
    id: "id",
    contactid: "id",
    name: "name",
    fullname: "name",
    contactname: "name",
    firstname: "firstName",
    givenname: "firstName",
    lastname: "lastName",
    surname: "lastName",
    familyname: "lastName",
    email: "email",
    emailaddress: "email",
    mail: "email",
    company: "company",
    companyname: "company",
    organization: "company",
    employer: "company",
    role: "role",
    title: "role",
    position: "role",
    jobtitle: "role",
    linkedin: "linkedin",
    linkedinurl: "linkedin",
    linkedinprofile: "linkedin",
    profileurl: "linkedin",
    url: "linkedin",
    link: "linkedin",
    phone: "phone",
    phonenumber: "phone",
    mobile: "phone",
    telephone: "phone",
    tel: "phone",
    source: "source",
    relationship: "relationship",
    relation: "relationship",
    priority: "priority",
    notes: "notes",
    note: "notes",
    comments: "notes",
    comment: "notes",
    lastcontacted: "lastContacted",
    lastcontact: "lastContacted",
    lastcontactdate: "lastContacted",
    lastcontacteddate: "lastContacted",
  },
};

export interface HeaderMapping<K extends string> {
  columnIndex: Partial<Record<K, number>>;
  presentFields: Set<K>;
  ignoredColumns: string[];
}

export function mapHeaders(headers: string[], collection: "jobs"): HeaderMapping<JobCsvColumn>;
export function mapHeaders(headers: string[], collection: "contacts"): HeaderMapping<ContactCsvMappedKey>;
export function mapHeaders(
  headers: string[],
  collection: CsvCollection
): HeaderMapping<JobCsvColumn> | HeaderMapping<ContactCsvMappedKey> {
  const aliases = HEADER_ALIASES[collection] as Record<string, string>;
  const canonicalKeys = new Set<string>(
    (collection === "jobs" ? JOB_CSV_COLUMNS : CONTACT_CSV_COLUMNS).map((c) => normalizeHeaderKey(c))
  );
  const columnIndex: Record<string, number> = {};
  const isCanonicalHit: Record<string, boolean> = {};
  const ignoredColumns: string[] = [];

  for (let i = 0; i < headers.length; i++) {
    const raw = headers[i].trim();
    if (!raw) continue;
    const normalized = normalizeHeaderKey(raw);
    const target = aliases[normalized];
    if (!target) {
      ignoredColumns.push(raw);
      continue;
    }
    const exact = canonicalKeys.has(normalized) && normalizeHeaderKey(target) === normalized;
    if (columnIndex[target] === undefined || (exact && !isCanonicalHit[target])) {
      columnIndex[target] = i;
      isCanonicalHit[target] = exact;
    }
  }

  const presentFields = new Set<string>(Object.keys(columnIndex));
  if (collection === "contacts" && (presentFields.has("firstName") || presentFields.has("lastName"))) {
    presentFields.add("name");
  }

  return {
    columnIndex,
    presentFields,
    ignoredColumns,
  } as HeaderMapping<JobCsvColumn> | HeaderMapping<ContactCsvMappedKey>;
}

/**
 * Parse RFC 4180 CSV text into rows of string fields.
 * Strips a leading UTF-8 BOM if present, supports quoted fields with escaped
 * quotes (""), commas and newlines inside quotes, and both CRLF and LF endings.
 */
export function parse(text: string): string[][] {
  const input = text.startsWith(UTF8_BOM) ? text.slice(1) : text;
  if (input.length === 0) return [];

  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let atFieldStart = true;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];

    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (atFieldStart && ch === '"') {
      inQuotes = true;
      atFieldStart = false;
      continue;
    }

    if (ch === ",") {
      row.push(field);
      field = "";
      atFieldStart = true;
      continue;
    }

    if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && input[i + 1] === "\n") {
        i++;
      }
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      atFieldStart = true;
      continue;
    }

    field += ch;
    atFieldStart = false;
  }

  if (inQuotes) {
    throw new Error("Malformed CSV: unclosed quoted field.");
  }

  if (!atFieldStart || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows;
}

// Spreadsheet apps run cells starting with these as formulas (CSV injection).
const FORMULA_START = /^[=+\-@\t\r]/;

/** Export: neutralise formula-like cells with a leading apostrophe. */
export function guardFormula(value: string): string {
  return FORMULA_START.test(value) ? `'${value}` : value;
}

/** Import: undo guardFormula so values round-trip unchanged. */
export function unguardFormula(value: string): string {
  return value.startsWith("'") && FORMULA_START.test(value.slice(1)) ? value.slice(1) : value;
}

function escapeField(raw: string, forceQuote: boolean): string {
  const value = guardFormula(raw);
  if (forceQuote || /[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

/**
 * Serialize rows to RFC 4180 CSV with CRLF line endings and a leading UTF-8 BOM
 * so Excel opens accented and non-Latin text cleanly.
 */
export function stringify(
  rows: readonly (readonly (string | null | undefined)[])[],
  options?: { bom?: boolean }
): string {
  const bom = options?.bom !== false ? UTF8_BOM : "";
  if (rows.length === 0) return bom;
  const lines = rows.map((row) => {
    const singleEmpty = row.length === 1 && (row[0] ?? "") === "";
    return row.map((cell) => escapeField(cell ?? "", singleEmpty)).join(",");
  });
  return bom + lines.join("\r\n");
}

export function jobToCsvRow(job: JobApplication): string[] {
  return [
    job.id,
    job.title,
    job.company,
    job.location ?? "",
    job.status,
    job.url ?? "",
    job.salary ?? "",
    job.appliedDate ?? "",
    job.followUpDue ?? "",
    job.deadline ?? "",
    job.priority ?? "",
    job.notes ?? "",
  ];
}

export function contactToCsvRow(contact: Contact): string[] {
  return [
    contact.id,
    contact.name,
    contact.email ?? "",
    contact.company ?? "",
    contact.role ?? "",
    contact.linkedin ?? "",
    contact.phone ?? "",
    contact.source ?? "",
    contact.relationship ?? "",
    contact.priority ?? "",
    contact.notes ?? "",
    contact.lastContacted ?? "",
  ];
}

const DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_DATETIME_RE = /^(\d{4}-\d{2}-\d{2})T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/;

function isValidCalendarDate(dateOnly: string): boolean {
  if (!DATE_ONLY_RE.test(dateOnly)) return false;
  const parsed = parseDateOnly(dateOnly);
  return parsed !== null && localDateString(parsed) === dateOnly;
}

/**
 * Validate a date-only CSV cell (YYYY-MM-DD, or unambiguous ISO-8601 timestamp
 * normalized to its YYYY-MM-DD calendar date). Returns null if invalid.
 */
export function parseCsvDateOnly(raw: string): string | null {
  const trimmed = raw.trim();
  if (isValidCalendarDate(trimmed)) return trimmed;
  const isoMatch = ISO_DATETIME_RE.exec(trimmed);
  if (isoMatch) {
    const datePart = isoMatch[1];
    if (!isValidCalendarDate(datePart)) return null;
    const instant = new Date(trimmed);
    return Number.isNaN(instant.getTime()) ? null : datePart;
  }
  return null;
}

/**
 * Validate a contact lastContacted CSV cell: accepts either a valid YYYY-MM-DD
 * calendar date or a valid ISO-8601 timestamp. Returns null if invalid.
 */
export function parseCsvDateOrTimestamp(raw: string): string | null {
  const trimmed = raw.trim();
  if (isValidCalendarDate(trimmed)) return trimmed;
  const isoMatch = ISO_DATETIME_RE.exec(trimmed);
  if (isoMatch && isValidCalendarDate(isoMatch[1])) {
    const instant = new Date(trimmed);
    return Number.isNaN(instant.getTime()) ? null : trimmed;
  }
  return null;
}
