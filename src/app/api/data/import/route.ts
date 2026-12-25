import { NextRequest, NextResponse } from "next/server";
import { toErrorMessage, AppError } from "@/lib/errors";
import { importAllData, BackupData } from "@/lib/db";
import { type EntityCollection, validateEntity, formatValidationIssues } from "@/lib/validation/entities";
import { applySettingsWrite } from "../settingsWrite";

const MAX_BACKUP_BYTES = 50 * 1024 * 1024;
const VALIDATED_COLLECTIONS: EntityCollection[] = [
  "companies",
  "jobs",
  "contacts",
  "emails",
  "interviews",
  "reminders",
];

async function readJsonWithByteLimit(req: NextRequest, maxBytes: number): Promise<unknown> {
  const contentLength = Number(req.headers.get("content-length") || 0);
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    throw new AppError("Backup file exceeds maximum size (50 MB).", "TOO_LARGE", 413);
  }
  if (!req.body) {
    throw new AppError("Empty backup body.", "BAD_BODY", 400);
  }
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new AppError("Backup file exceeds maximum size (50 MB).", "TOO_LARGE", 413);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  const text = new TextDecoder("utf-8").decode(combined);
  try {
    return JSON.parse(text);
  } catch {
    throw new AppError("Invalid JSON in backup file.", "BAD_BODY", 400);
  }
}

export async function POST(req: NextRequest) {
  try {
    const raw = (await readJsonWithByteLimit(req, MAX_BACKUP_BYTES)) as {
      app?: unknown;
      format?: unknown;
      data?: Partial<BackupData>;
    };
    if (
      !raw ||
      typeof raw.app !== "string" ||
      raw.app !== "huntflow" ||
      typeof raw.data !== "object" ||
      raw.data === null ||
      Array.isArray(raw.data)
    ) {
      throw new AppError("Not a HUNTFLOW backup file.", "BAD_BODY", 400);
    }
    if (raw.format !== undefined && raw.format !== 1) {
      throw new AppError(`Unsupported backup format version: ${String(raw.format)}.`, "BAD_BODY", 400);
    }
    const data = raw.data as BackupData;
    const maxChunks = 100000;
    if ((data.vault?.chunks?.length ?? 0) > maxChunks) {
      throw new AppError(`Backup too large (over ${maxChunks} vault chunks).`, "BAD_BODY", 413);
    }

    // Validate entities BEFORE wiping any table inside importAllData.
    for (const collection of VALIDATED_COLLECTIONS) {
      const items = data[collection];
      if (items === undefined) continue;
      if (!Array.isArray(items)) {
        return NextResponse.json(
          { error: `Invalid ${collection}`, issues: [{ path: collection, message: "Expected an array." }] },
          { status: 400 }
        );
      }
      for (let i = 0; i < items.length; i++) {
        const parsed = validateEntity(collection, items[i]);
        if (!parsed.success) {
          return NextResponse.json(
            {
              error: `Invalid ${collection} at index ${i}`,
              issues: formatValidationIssues(parsed.error),
            },
            { status: 400 }
          );
        }
      }
    }

    let result!: ReturnType<typeof importAllData>;
    applySettingsWrite(data.settings ?? {}, {
      filterSafeKeys: true,
      alwaysInvalidateRouter: true,
      persist: (settings) => {
        result = importAllData({ ...data, settings });
      },
    });

    return NextResponse.json({ ok: true, counts: result.counts });
  } catch (e) {
    if (e instanceof AppError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    return NextResponse.json({ error: toErrorMessage(e) }, { status: 500 });
  }
}
