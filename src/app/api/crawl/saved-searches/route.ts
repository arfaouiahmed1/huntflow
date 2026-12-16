import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { savedSearchesRepo } from "@/lib/db";
import { toErrorMessage } from "@/lib/errors";

export const dynamic = "force-dynamic";

const CreateSearchSchema = z.object({
  name: z.string().trim().min(1),
  channel: z.enum(["ats", "aggregator", "regional", "community", "directory", "all"]).optional(),
  query: z.unknown().optional(),
  cadenceMinutes: z.number().int().min(5).optional(),
  enabled: z.boolean().optional(),
});

export async function GET() {
  try {
    return NextResponse.json({ success: true, savedSearches: savedSearchesRepo.list() });
  } catch (err) {
    return NextResponse.json({ success: false, error: toErrorMessage(err) }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const parsed = CreateSearchSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ success: false, error: "Invalid saved search: a name is required." }, { status: 400 });
    }
    const savedSearch = savedSearchesRepo.create(parsed.data);
    return NextResponse.json({ success: true, savedSearch }, { status: 201 });
  } catch (err) {
    return NextResponse.json({ success: false, error: toErrorMessage(err) }, { status: 500 });
  }
}
