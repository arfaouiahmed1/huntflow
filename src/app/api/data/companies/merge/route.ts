import { NextRequest, NextResponse } from "next/server";
import { companiesRepo } from "@/lib/db";
import { toErrorMessage, readBody } from "@/lib/errors";

export async function POST(req: NextRequest) {
  try {
    const body = (await readBody(req)) as { sourceId?: unknown; targetId?: unknown };
    const sourceId = typeof body?.sourceId === "string" ? body.sourceId.trim() : "";
    const targetId = typeof body?.targetId === "string" ? body.targetId.trim() : "";
    if (!sourceId || !targetId) {
      return NextResponse.json({ error: "sourceId and targetId are required." }, { status: 400 });
    }
    if (sourceId === targetId) {
      return NextResponse.json({ error: "Cannot merge a company into itself." }, { status: 400 });
    }
    if (!companiesRepo.get(sourceId) || !companiesRepo.get(targetId)) {
      return NextResponse.json({ error: "Company not found." }, { status: 404 });
    }
    const company = companiesRepo.merge(sourceId, targetId);
    return NextResponse.json({ ok: true, company });
  } catch (e) {
    return NextResponse.json({ error: toErrorMessage(e) }, { status: 500 });
  }
}
