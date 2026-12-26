import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { runMultiAgentApp, runPartialPipeline } from "@/agents/multiAgentAppGraph";
import { executeApply } from "@/lib/agents/executeApply";
import { jobsRepo } from "@/lib/db";
import { testProfile, makeJob } from "@/agents/__tests__/fixtures";
import { POST as resumePost } from "../route";
import { POST as applyAgentPost } from "@/app/api/apply-agent/route";

vi.mock("@/lib/agents/tools/multiAgentTools", () => ({
  executeCompanyIntelTool: vi.fn().mockResolvedValue({
    success: true,
    atsType: "generic",
    cultureKeywords: ["product"],
    research: { sources: [], news: [], facts: [] },
  }),
  executeRegionalNormsTool: vi.fn().mockResolvedValue({
    rules: { name: "United States", recommendedTemplate: "classic-ats" },
    meta: { searchPerformed: false, llmUsed: false },
  }),
  executePiiSanitizerTool: vi.fn().mockResolvedValue({
    success: true,
    sanitizedContent: "Sanitized summary",
    hasRedactions: false,
    llmUsed: false,
    llmFindings: [],
    meta: { ssnHits: 0, dobHits: 0 },
  }),
  executeResumeCVTailorTool: vi.fn().mockResolvedValue({
    matchingSkills: ["React", "TypeScript"],
    missingSkills: ["GraphQL"],
    recommendedTemplate: "classic-ats",
    llmUsed: false,
    vaultHitsCount: 0,
    cultureKeywords: [],
  }),
  executeLetterTailorTool: vi.fn().mockResolvedValue({
    salutation: "Dear Hiring Manager,",
    closing: "Sincerely,",
    letterKind: "cover_letter",
    llmUsed: false,
    companyResearch: null,
    meta: { searchPerformed: false, sourcesCount: 0 },
  }),
  executeInterviewPrepTool: vi.fn().mockResolvedValue({
    focusTopics: ["React architecture"],
    llmUsed: false,
    meta: { searchPerformed: false, sourcesCount: 0 },
  }),
  executeSalaryIntelTool: vi.fn().mockResolvedValue({ estimatedRange: "$100k-$120k" }),
  executeOutreachEmailTool: vi.fn().mockResolvedValue({ suggestedSubject: "Frontend Engineer" }),
  executeAtsAuditTool: vi.fn().mockResolvedValue({ overallScore: 82, keywordMatchRate: 80, parserNotes: [] }),
}));

vi.mock("@/lib/agents/executeApply", () => ({
  executeApply: vi.fn().mockResolvedValue({ status: "applied", fields: ["email"], logs: [] }),
}));

const mockExecuteApply = vi.mocked(executeApply);

function makeJsonRequest(url: string, body: unknown): NextRequest {
  return new NextRequest(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("POST /api/agent/resume — server-side approval enforcement", () => {
  beforeEach(() => {
    mockExecuteApply.mockClear();
  });

  it("returns 400 for malformed payloads and submit:true without approved:true", async () => {
    const badJson = new NextRequest("http://localhost/api/agent/resume", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{not-json",
    });
    expect((await resumePost(badJson)).status).toBe(400);

    expect((await resumePost(makeJsonRequest("http://localhost/api/agent/resume", []))).status).toBe(400);
    expect((await resumePost(makeJsonRequest("http://localhost/api/agent/resume", { approved: true }))).status).toBe(400);
    expect(
      (await resumePost(makeJsonRequest("http://localhost/api/agent/resume", { threadId: "t1", approved: "yes" }))).status,
    ).toBe(400);
    expect(
      (await resumePost(makeJsonRequest("http://localhost/api/agent/resume", { threadId: "t1", approved: false, submit: true }))).status,
    ).toBe(400);
    expect(
      (await resumePost(makeJsonRequest("http://localhost/api/agent/resume", { threadId: "t1", approved: true, submit: "true" }))).status,
    ).toBe(400);
    expect(
      (await resumePost(makeJsonRequest("http://localhost/api/agent/resume", { threadId: "t1", approved: true, jobId: "" }))).status,
    ).toBe(400);
    expect(
      (await resumePost(makeJsonRequest("http://localhost/api/agent/resume", { threadId: "t1", approved: true, editedPitch: 42 }))).status,
    ).toBe(400);
    expect(
      (
        await resumePost(
          makeJsonRequest("http://localhost/api/agent/resume", {
            threadId: "t1",
            approved: true,
            editedPitch: "x".repeat(20_001),
          }),
        )
      ).status,
    ).toBe(400);
  });

  it("returns 404 for an unknown thread", async () => {
    const res = await resumePost(
      makeJsonRequest("http://localhost/api/agent/resume", {
        threadId: `missing-thread-${Date.now()}`,
        approved: true,
        submit: true,
      }),
    );
    expect(res.status).toBe(404);
    expect(mockExecuteApply).not.toHaveBeenCalled();
  });

  it("returns 409 when a thread has a checkpoint but is not paused at approval", async () => {
    const threadId = `partial-no-interrupt-${Date.now()}`;
    const job = makeJob(`job-partial-${Date.now()}`);
    jobsRepo.upsert(job);
    await runPartialPipeline({
      job: { ...job, url: "https://example.com/job" },
      profile: testProfile,
      stopAfter: "companyIntel",
      threadId,
    });

    const res = await resumePost(
      makeJsonRequest("http://localhost/api/agent/resume", {
        threadId,
        jobId: job.id,
        approved: true,
        submit: true,
      }),
    );
    expect(res.status).toBe(409);
    expect(mockExecuteApply).not.toHaveBeenCalled();
  });

  it("returns 409 on jobId mismatch, then resumes once and rejects replay with 409", async () => {
    const threadId = `paused-approval-${Date.now()}`;
    const job = makeJob(`job-approved-${Date.now()}`);
    jobsRepo.upsert(job);

    await runMultiAgentApp({
      job: { ...job, url: "https://example.com/job" },
      profile: testProfile,
      threadId,
      submit: false,
    });

    const mismatch = await resumePost(
      makeJsonRequest("http://localhost/api/agent/resume", {
        threadId,
        jobId: "different-job-id",
        approved: true,
        submit: true,
      }),
    );
    expect(mismatch.status).toBe(409);
    expect(mockExecuteApply).not.toHaveBeenCalled();

    const ok = await resumePost(
      makeJsonRequest("http://localhost/api/agent/resume", {
        threadId,
        jobId: job.id,
        approved: true,
        submit: true,
        editedPitch: "Reviewed pitch",
      }),
    );
    expect(ok.status).toBe(200);
    const data = await ok.json();
    expect(data.status).toBe("applied");
    expect(data.tailoredPitch).toBe("Reviewed pitch");
    expect(mockExecuteApply).toHaveBeenCalledTimes(1);

    const replay = await resumePost(
      makeJsonRequest("http://localhost/api/agent/resume", {
        threadId,
        jobId: job.id,
        approved: true,
        submit: true,
      }),
    );
    expect(replay.status).toBe(409);
    expect(mockExecuteApply).toHaveBeenCalledTimes(1);
  });

  it("skips submission and ignores editedPitch when approved is false", async () => {
    const threadId = `paused-reject-${Date.now()}`;
    const job = makeJob(`job-reject-${Date.now()}`);
    jobsRepo.upsert(job);

    await runMultiAgentApp({
      job: { ...job, url: "https://example.com/job" },
      profile: testProfile,
      threadId,
      submit: false,
    });

    const res = await resumePost(
      makeJsonRequest("http://localhost/api/agent/resume", {
        threadId,
        jobId: job.id,
        approved: false,
        submit: false,
        editedPitch: "Should not overwrite rejected pitch",
      }),
    );
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.status).toBe("skipped");
    expect(data.tailoredPitch).not.toBe("Should not overwrite rejected pitch");
    expect(mockExecuteApply).not.toHaveBeenCalled();
  });
});

describe("POST /api/apply-agent — submit gate", () => {
  it("keeps blocking submit:true server-side", async () => {
    const job = makeJob(`job-apply-blocked-${Date.now()}`);
    const res = await applyAgentPost(
      makeJsonRequest("http://localhost/api/apply-agent", {
        job,
        profile: testProfile,
        submit: true,
      }),
    );
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error).toContain("supervised approval");
    expect(mockExecuteApply).not.toHaveBeenCalled();
  });
});
