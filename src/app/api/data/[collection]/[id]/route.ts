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
import { AppError, toErrorMessage, readBody } from "@/lib/errors";
import { redactSettings } from "@/lib/masking";
import { applySettingsWrite } from "../../settingsWrite";
import {
  type EntityCollection,
  formatValidationIssues,
  isEntityCollection,
  validateEntity,
  validateEntityPatch,
} from "@/lib/validation/entities";

const REPOS: Record<
  EntityCollection,
  {
    get: (id: string) => unknown | null;
    upsert: (entity: unknown) => unknown;
    remove: (id: string) => void;
  }
> = {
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

export async function GET(_req: NextRequest, { params }: { params: Promise<{ collection: string; id: string }> }) {
  const { collection, id } = await params;
  if (collection === "settings") {
    const val = settingsRepo.get(id);
    if (val === null) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const redacted = redactSettings({ [id]: val })[id];
    return NextResponse.json({ key: id, value: redacted });
  }
  if (!isEntityCollection(collection)) return NextResponse.json({ error: "Unknown collection" }, { status: 404 });
  const repo = REPOS[collection];
  try {
    const item = repo.get(id);
    if (!item) return NextResponse.json({ error: "Not found" }, { status: 404 });
    return NextResponse.json({ ok: true, item });
  } catch (e) {
    return NextResponse.json({ error: toErrorMessage(e) }, { status: 500 });
  }
}

export async function PUT(req: NextRequest, { params }: { params: Promise<{ collection: string; id: string }> }) {
  const { collection, id } = await params;
  if (collection === "settings") {
    try {
      const body = (await readBody(req)) as { value?: string } | string;
      const value = typeof body === "object" && body !== null && "value" in body ? String(body.value) : String(body);
      const entries = Object.create(null) as Record<string, string>;
      Object.defineProperty(entries, id, {
        value,
        enumerable: true,
        writable: true,
        configurable: true,
      });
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
  const candidate = isPlainObject(raw) ? { ...raw, id } : raw;
  const parsed = validateEntity(collection, candidate);
  if (!parsed.success) {
    return NextResponse.json(
      { error: `Invalid ${collection}`, issues: formatValidationIssues(parsed.error) },
      { status: 400 }
    );
  }
  try {
    const saved = repo.upsert(parsed.data);
    return NextResponse.json({ ok: true, item: saved });
  } catch (e) {
    return NextResponse.json({ error: toErrorMessage(e) }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ collection: string; id: string }> }) {
  const { collection, id } = await params;
  if (collection === "settings") {
    return PUT(req, { params });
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
  const parsedPatch = validateEntityPatch(collection, raw);
  if (!parsedPatch.success) {
    return NextResponse.json(
      { error: `Invalid ${collection}`, issues: formatValidationIssues(parsedPatch.error) },
      { status: 400 }
    );
  }
  try {
    const existing = repo.get(id) as Record<string, unknown> | null;
    if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const merged = { ...existing, ...parsedPatch.data, id };
    const parsedFull = validateEntity(collection, merged);
    if (!parsedFull.success) {
      return NextResponse.json(
        { error: `Invalid ${collection}`, issues: formatValidationIssues(parsedFull.error) },
        { status: 400 }
      );
    }
    const saved = repo.upsert(parsedFull.data);
    return NextResponse.json({ ok: true, item: saved });
  } catch (e) {
    return NextResponse.json({ error: toErrorMessage(e) }, { status: 500 });
  }
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ collection: string; id: string }> }) {
  const { collection, id } = await params;
  if (collection === "settings") {
    try {
      settingsRepo.remove(id);
      return NextResponse.json({ ok: true });
    } catch (e) {
      return NextResponse.json({ error: toErrorMessage(e) }, { status: 500 });
    }
  }
  if (!isEntityCollection(collection)) return NextResponse.json({ error: "Unknown collection" }, { status: 404 });
  const repo = REPOS[collection];
  try {
    repo.remove(id);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ error: toErrorMessage(e) }, { status: 500 });
  }
}
