import { NextRequest, NextResponse } from "next/server";
import {
  companiesRepo,
  jobsRepo,
  contactsRepo,
  emailsRepo,
  interviewsRepo,
  remindersRepo,
  settingsRepo,
} from "@/lib/db";
import { redactSettings } from "@/lib/masking";
import { AppError, toErrorMessage, readBody } from "@/lib/errors";
import { applySettingsWrite } from "../settingsWrite";
import {
  type EntityCollection,
  formatValidationIssues,
  isEntityCollection,
  validateEntity,
} from "@/lib/validation/entities";

const REPOS: Record<EntityCollection, { upsert: (entity: unknown) => unknown; list: () => unknown[] }> = {
  companies: companiesRepo as never,
  jobs: jobsRepo as never,
  contacts: contactsRepo as never,
  emails: emailsRepo as never,
  interviews: interviewsRepo as never,
  reminders: remindersRepo as never,
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ collection: string }> }) {
  const { collection } = await params;
  if (collection === "settings") {
    try {
      return NextResponse.json({ settings: redactSettings(settingsRepo.all()) });
    } catch (e) {
      return NextResponse.json({ error: toErrorMessage(e) }, { status: 500 });
    }
  }
  if (collection === "emails") {
    try {
      const jobId = req.nextUrl.searchParams.get("jobId");
      const emails = jobId ? emailsRepo.listForJob(jobId) : emailsRepo.list();
      return NextResponse.json({ emails });
    } catch (e) {
      return NextResponse.json({ error: toErrorMessage(e) }, { status: 500 });
    }
  }
  if (!isEntityCollection(collection)) return NextResponse.json({ error: "Unknown collection" }, { status: 404 });
  const repo = REPOS[collection];
  try {
    const items = repo.list();
    return NextResponse.json({ [collection]: items });
  } catch (e) {
    return NextResponse.json({ error: toErrorMessage(e) }, { status: 500 });
  }
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ collection: string }> }) {
  const { collection } = await params;
  if (collection === "settings") {
    try {
      const raw = await readBody(req);
      if (!isPlainObject(raw)) {
        return NextResponse.json(
          { error: "Invalid settings", issues: [{ path: "", message: "Expected a JSON object" }] },
          { status: 400 }
        );
      }
      const entries = Object.create(null) as Record<string, string>;
      for (const [key, value] of Object.entries(raw)) {
        if (typeof value !== "string") {
          return NextResponse.json(
            {
              error: "Invalid settings",
              issues: [{ path: key, message: "Setting values must be strings." }],
            },
            { status: 400 }
          );
        }
        Object.defineProperty(entries, key, {
          value,
          enumerable: true,
          writable: true,
          configurable: true,
        });
      }
      applySettingsWrite(entries);
      return NextResponse.json({ ok: true });
    } catch (e) {
      if (e instanceof AppError) {
        return NextResponse.json({ error: e.message }, { status: e.status });
      }
      return NextResponse.json({ error: toErrorMessage(e) }, { status: 500 });
    }
  }
  if (!isEntityCollection(collection)) return NextResponse.json({ error: "Unknown collection" }, { status: 404 });
  const repo = REPOS[collection];
  let raw: unknown;
  try {
    raw = await readBody(req);
  } catch (e) {
    if (e instanceof AppError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    return NextResponse.json({ error: toErrorMessage(e) }, { status: 400 });
  }
  const parsed = validateEntity(collection, raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: `Invalid ${collection}`, issues: formatValidationIssues(parsed.error) },
      { status: 400 }
    );
  }
  try {
    const saved = repo.upsert(parsed.data);
    if (collection === "jobs" || collection === "contacts") {
      const companyId = (saved as { companyId?: string } | null)?.companyId;
      const company = companyId ? companiesRepo.get(companyId) : null;
      return NextResponse.json({ ok: true, item: saved, ...(company ? { company } : {}) });
    }
    return NextResponse.json({ ok: true, item: saved });
  } catch (e) {
    return NextResponse.json({ error: toErrorMessage(e) }, { status: 500 });
  }
}
