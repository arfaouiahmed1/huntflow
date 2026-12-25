import { NextRequest, NextResponse } from "next/server";
import { renderTypstResume } from "@/lib/pdf/typstRenderer";
import { compileTypstToPdf, findTypstBinary } from "@/lib/pdf/compileTypst";
import { ResumeContent } from "@/types";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  const started = Date.now();
  try {
    const body = (await req.json()) as {
      templateId?: string;
      content?: ResumeContent;
    };

    if (!body.content || !body.content.header) {
      return NextResponse.json(
        { ok: false, success: false, error: "Missing required resume content" },
        { status: 400 }
      );
    }

    const templateId = body.templateId || "classic-ats";
    const typstMarkup = renderTypstResume(templateId, body.content);
    const binary = await findTypstBinary();

    if (!binary) {
      return NextResponse.json({
        ok: true,
        success: true,
        engine: "typst",
        typstMarkup,
        pdfAvailable: false,
        unavailableReason:
          "Typst CLI is not installed locally. Install typst or run via Docker for real Typst PDF output.",
        durationMs: Date.now() - started,
        templateId,
      });
    }

    try {
      const pdf = await compileTypstToPdf(typstMarkup, binary);
      return NextResponse.json({
        ok: true,
        success: true,
        engine: "typst",
        typstMarkup,
        pdfBase64: pdf.toString("base64"),
        pdfAvailable: true,
        durationMs: Date.now() - started,
        templateId,
      });
    } catch (compileErr) {
      return NextResponse.json(
        {
          ok: false,
          success: false,
          engine: "typst",
          typstMarkup,
          error: compileErr instanceof Error ? compileErr.message : "Typst compilation failed",
          durationMs: Date.now() - started,
        },
        { status: 422 }
      );
    }
  } catch (err) {
    return NextResponse.json(
      { ok: false, success: false, error: err instanceof Error ? err.message : "Typst compilation failed" },
      { status: 500 }
    );
  }
}
