import { NextRequest, NextResponse } from "next/server";
import { companiesRepo } from "@/lib/db";
import { AppError, toErrorMessage, readBody } from "@/lib/errors";
import { CompanyMergeSchema, formatValidationIssues } from "@/lib/validation/entities";

export async function POST(req: NextRequest) {
  let raw: unknown;
  try {
    raw = await readBody(req);
  } catch (e) {
    if (e instanceof AppError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    return NextResponse.json({ error: toErrorMessage(e) }, { status: 400 });
  }

  const parsed = CompanyMergeSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid companies", issues: formatValidationIssues(parsed.error) },
      { status: 400 }
    );
  }

  try {
    const { sourceId, targetId } = parsed.data;
    if (!companiesRepo.get(sourceId) || !companiesRepo.get(targetId)) {
      return NextResponse.json({ error: "Company not found." }, { status: 404 });
    }
    const company = companiesRepo.merge(sourceId, targetId);
    return NextResponse.json({ ok: true, company });
  } catch (e) {
    return NextResponse.json({ error: toErrorMessage(e) }, { status: 500 });
  }
}
