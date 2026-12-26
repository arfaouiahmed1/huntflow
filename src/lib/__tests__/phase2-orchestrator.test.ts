import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { contactsRepo, jobsRepo, settingsRepo } from "@/lib/db";

const mocks = vi.hoisted(() => ({
  generateJSON: vi.fn(),
  generateText: vi.fn(),
}));

vi.mock("@/lib/llm/client", () => ({
  generateJSON: mocks.generateJSON,
  generateText: mocks.generateText,
}));

vi.mock("@/lib/llm/stream", () => ({
  generateTextStream: async function* () {
    yield "Draft ready for confirmation.";
  },
}));

import { runAssistant } from "@/agents/orchestrator";
import { POST } from "@/app/api/assistant/route";
import type { UserProfile } from "@/types";

const PROFILE: UserProfile = {
  name: "Dana Tester",
  email: "dana@example.com",
  phone: "+1 555 0101",
  location: "Berlin, Germany",
  targetTitle: "Senior Backend Engineer",
  summary: "Backend engineer.",
  skills: ["TypeScript", "PostgreSQL"],
  experience: [],
  education: [],
};

describe("Phase 2 — orchestrator multi-tool accumulation & SSE drafts", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    jobsRepo.upsert({
      id: "oj-acme",
      title: "Backend Engineer",
      company: "Acme",
      location: "Berlin",
      status: "applied",
      jobDescription: "TypeScript APIs",
      createdDate: new Date().toISOString(),
    });
    jobsRepo.upsert({
      id: "oj-stripe",
      title: "Platform Engineer",
      company: "Stripe",
      location: "Dublin",
      status: "wishlist",
      jobDescription: "Distributed systems",
      createdDate: new Date().toISOString(),
    });
    contactsRepo.upsert({
      id: "ct-hr",
      name: "HR",
      role: "Recruiter",
      company: "Acme",
      email: "hr@acme.example",
      phone: "",
      linkedin: "",
      source: "other",
      relationship: "recruiter",
      notes: "",
      priority: "medium",
      companyIds: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    settingsRepo.set(
      "mail_settings",
      JSON.stringify({
        imapUser: "me@example.com",
        imapPass: "secret",
        smtpUser: "me@example.com",
        smtpPass: "secret",
      })
    );
  });

  it("accumulates toolResult across calls and allows same tool with different args", async () => {
    mocks.generateJSON
      .mockResolvedValueOnce({ action: "tool", tool: "search_jobs", args: { query: "acme" } })
      .mockResolvedValueOnce({ action: "tool", tool: "search_jobs", args: { query: "stripe" } })
      .mockResolvedValueOnce({ action: "answer", message: "Compared both." });

    const res = await runAssistant({ message: "compare acme and stripe", profile: PROFILE });
    expect(res.usedTools).toEqual(["search_jobs", "search_jobs"]);
    const thirdUserPrompt = String(mocks.generateJSON.mock.calls[2][2]);
    expect(thirdUserPrompt).toContain("Acme");
    expect(thirdUserPrompt).toContain("Stripe");
  });

  it("includes pendingEmailDrafts in SSE done frame", async () => {
    const body = "Hello recruiting team, ".repeat(35);
    mocks.generateJSON
      .mockResolvedValueOnce({
        action: "tool",
        tool: "access_email",
        args: { action: "send", to: "hr@acme.example", subject: "Follow-up", body },
      })
      .mockResolvedValueOnce({ action: "answer", message: "Created draft." });

    const req = new NextRequest("http://localhost:3000/api/assistant", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
      body: JSON.stringify({ message: "Email HR at Acme", profile: PROFILE }),
    });
    const res = await POST(req);
    const sse = await res.text();
    const doneFrame = sse
      .split("\n\n")
      .find((f) => f.startsWith("event: done\n"));
    expect(doneFrame).toBeTruthy();
    const dataLine = doneFrame!.split("\n").find((l) => l.startsWith("data: "));
    const payload = JSON.parse(dataLine!.slice(6));
    expect(payload.pendingEmailDrafts).toHaveLength(1);
    expect(payload.pendingEmailDrafts[0].body.length).toBeGreaterThan(500);
    expect(payload.pendingEmailDrafts[0].to).toBe("hr@acme.example");
  });
});
