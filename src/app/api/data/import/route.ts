import { NextRequest, NextResponse } from "next/server";
import { toErrorMessage, AppError } from "@/lib/errors";
import { importAllData, BackupData } from "@/lib/db";
import { settingsRepo } from "@/lib/db";
import { restoreRedactedSetting } from "@/lib/masking";

const SAFE_SETTING_KEY = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;

function writeSetting(out: Record<string, string>, key: string, value: string): void {
  if (!SAFE_SETTING_KEY.test(key)) return;
  Object.defineProperty(out, key, { value, enumerable: true, writable: true, configurable: true });
}

function restoreMaskedSecrets(settings: Record<string, string>): Record<string, string> {
  const out = Object.create(null) as Record<string, string>;
  const stored = settingsRepo.all();
  for (const [key, value] of Object.entries(settings)) {
    if (!SAFE_SETTING_KEY.test(key)) continue;
    const restored = restoreRedactedSetting(key, value, stored[key]);
    if (restored !== null) writeSetting(out, key, restored);
  }
  return out;
}

export async function POST(req: NextRequest) {
  try {
    const raw = (await req.json()) as { app?: unknown; format?: number; data?: Partial<BackupData> };
    if (
      !raw ||
      typeof raw.app !== "string" ||
      raw.app !== "huntflow" ||
      typeof raw.data !== "object" ||
      raw.data === null
    ) {
      throw new AppError("Not a HUNTFLOW backup file.", "BAD_BODY", 400);
    }
    const data = raw.data as BackupData;
    const maxChunks = 100000;
    if ((data.vault?.chunks?.length ?? 0) > maxChunks) {
      throw new AppError(`Backup too large (over ${maxChunks} vault chunks).`, "BAD_BODY", 413);
    }

    const settings = restoreMaskedSecrets(data.settings ?? {});
    const result = importAllData({ ...data, settings });

    return NextResponse.json({ ok: true, counts: result.counts });
  } catch (e) {
    if (e instanceof AppError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    return NextResponse.json({ error: toErrorMessage(e) }, { status: 500 });
  }
}
