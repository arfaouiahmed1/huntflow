import { NextRequest, NextResponse } from "next/server";
import { ResumeApprovalError, resumeMultiAgentApp } from "@/agents/multiAgentAppGraph";
import { jobsRepo } from "@/lib/db";
import { JobApplication } from "@/types";

const MAX_PITCH_LENGTH = 20_000;

export async function POST(req: NextRequest) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "Request body must be a JSON object." }, { status: 400 });
  }

  const { threadId, jobId, approved, submit, editedPitch } = body as Record<string, unknown>;

  if (typeof threadId !== "string" || !threadId.trim()) {
    return NextResponse.json({ error: "Missing or invalid required parameter: threadId" }, { status: 400 });
  }
  if (jobId !== undefined && jobId !== null && (typeof jobId !== "string" || !jobId.trim())) {
    return NextResponse.json({ error: "Invalid parameter: jobId" }, { status: 400 });
  }
  if (typeof approved !== "boolean") {
    return NextResponse.json({ error: "Missing or invalid required parameter: approved (boolean)" }, { status: 400 });
  }
  if (submit !== undefined && typeof submit !== "boolean") {
    return NextResponse.json({ error: "Invalid parameter: submit (boolean)" }, { status: 400 });
  }
  if (submit === true && !approved) {
    return NextResponse.json({ error: "submit: true requires approved: true." }, { status: 400 });
  }
  if (editedPitch !== undefined && editedPitch !== null && typeof editedPitch !== "string") {
    return NextResponse.json({ error: "Invalid parameter: editedPitch (string)" }, { status: 400 });
  }
  if (typeof editedPitch === "string" && editedPitch.length > MAX_PITCH_LENGTH) {
    return NextResponse.json({ error: `editedPitch exceeds ${MAX_PITCH_LENGTH} characters.` }, { status: 400 });
  }

  try {
    const trimmedJobId = typeof jobId === "string" ? jobId.trim() : undefined;
    const result = await resumeMultiAgentApp(threadId.trim(), {
      jobId: trimmedJobId,
      approved,
      submit: submit === true,
      editedPitch: typeof editedPitch === "string" ? editedPitch : undefined,
    });

    const targetJobId = result.jobId ?? trimmedJobId;
    if (targetJobId) {
      const job = jobsRepo.get(targetJobId);
      if (job) {
        jobsRepo.upsert({
          ...job,
          autoApplyStatus: result.status as JobApplication["autoApplyStatus"],
          autoApplyLogs: result.logs,
          multiAgentOutputs: {
            ...(job.multiAgentOutputs ?? {}),
            atsScore: result.atsScore,
          },
        });
      }
    }

    return NextResponse.json({
      success: true,
      threadId: result.threadId,
      status: result.status,
      atsScore: result.atsScore,
      tailoredPitch: result.tailoredPitch,
      fields: result.fields,
      logs: result.logs,
    });
  } catch (err) {
    if (err instanceof ResumeApprovalError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error("Resume multi-agent execution failed:", err);
    return NextResponse.json({ error: "Failed to resume multi-agent execution" }, { status: 500 });
  }
}
