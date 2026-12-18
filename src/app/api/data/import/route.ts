import { NextRequest, NextResponse } from "next/server";
import { toErrorMessage, AppError } from "@/lib/errors";
import { importAllData, BackupData } from "@/lib/db";
import { applySettingsWrite } from "../settingsWrite";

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
