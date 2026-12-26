import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { selectDueItems } from "@/lib/dueItems";
import { scanGhostingRadar } from "@/lib/mail/ghostingRadar";
import { generateOutreachSequence } from "@/lib/mail/outreachSequence";
import { scanEmploymentContract } from "@/lib/agents/contractScanner";
import { toLocalDateTimeInput } from "@/lib/dateOnly";
import type { EmailMessage, InterviewEvent, JobApplication } from "@/types";

function readSrc(rel: string): string {
  return fs.readFileSync(path.join(process.cwd(), rel), "utf-8");
}

function makeJob(overrides: Partial<JobApplication> = {}): JobApplication {
  return {
    id: "job-1",
    title: "Senior Engineer",
    company: "Acme Corp",
    location: "Remote",
    url: "https://acme.example/jobs/1",
    salary: "",
    status: "applied",
    jobDescription: "Build systems",
    createdDate: "2026-01-01",
    ...overrides,
  };
}

describe("Phase 4 — career-funnel cohesion & truthful UX", () => {
  it("selectDueItems includes scheduled interviews due today/overdue/tomorrow and stays backwards-compatible", () => {
    const job = makeJob({ id: "j-int", status: "interviewing" });
    const todayNoon = new Date(2026, 4, 10, 12, 0, 0);
    const tomorrow = new Date(2026, 4, 11, 14, 30, 0);
    const later = new Date(2026, 4, 15, 10, 0, 0);
    const interviews: InterviewEvent[] = [
      {
        id: "int-1",
        jobId: "j-int",
        title: "Technical Screen",
        type: "video",
        scheduledAt: todayNoon.toISOString(),
        durationMin: 45,
        location: "Meet",
        notes: "",
        status: "scheduled",
        createdAt: todayNoon.toISOString(),
      },
      {
        id: "int-2",
        jobId: "j-int",
        title: "Panel Round",
        type: "technical",
        scheduledAt: tomorrow.toISOString(),
        durationMin: 60,
        location: "Zoom",
        notes: "",
        status: "scheduled",
        createdAt: todayNoon.toISOString(),
      },
      {
        id: "int-3",
        jobId: "j-int",
        title: "Future Final",
        type: "onsite",
        scheduledAt: later.toISOString(),
        durationMin: 60,
        location: "Office",
        notes: "",
        status: "scheduled",
        createdAt: todayNoon.toISOString(),
      },
      {
        id: "int-4",
        jobId: "j-int",
        title: "Done Screen",
        type: "phone",
        scheduledAt: todayNoon.toISOString(),
        durationMin: 30,
        location: "Phone",
        notes: "",
        status: "done",
        createdAt: todayNoon.toISOString(),
      },
    ];

    expect(selectDueItems([job], [], "2026-05-10")).toHaveLength(0);
    const due = selectDueItems([job], [], "2026-05-10", interviews);
    expect(due.map((item) => item.key)).toEqual(["interview:int-1", "interview:int-2"]);
    expect(due[0].source).toBe("interview");
    expect(due[1].label.startsWith("tomorrow")).toBe(true);
  });

  it("scanGhostingRadar does not misquote createdDate and suppresses future followUpDue or recent jobId email", () => {
    const noAppliedDate = makeJob({ id: "j-no-date", appliedDate: undefined, createdDate: "2020-01-01" });
    const report = scanGhostingRadar([noAppliedDate], 14, "Ada");
    expect(report).toHaveLength(1);
    expect(report[0].appliedDate).toBe("");
    expect(report[0].suggestedFollowUp.body).toContain("submitted recently");
    expect(report[0].suggestedFollowUp.body).not.toContain("2020-01-01");

    const futureFollowUp = makeJob({ id: "j-snoozed", appliedDate: "2020-01-01", followUpDue: "2099-12-31" });
    expect(scanGhostingRadar([futureFollowUp], 14, "Ada")).toHaveLength(0);

    const recentEmail: EmailMessage = {
      id: "em-1",
      jobId: "j-emailed",
      threadId: "thr-1",
      direction: "sent",
      status: "sent",
      read: true,
      subject: "Checking in",
      body: "Hi",
      sentAt: new Date().toISOString(),
    };
    const emailedJob = makeJob({ id: "j-emailed", appliedDate: "2020-01-01" });
    expect(scanGhostingRadar([emailedJob], 14, "Ada", [recentEmail])).toHaveLength(0);
  });

  it("generateOutreachSequence avoids fabricated experience claims while keeping role context", () => {
    const plan = generateOutreachSequence(
      { company: "Stripe", title: "Backend Engineer", jobDescription: "API systems" },
      { name: "Ada", topSkills: ["Go", "PostgreSQL"] },
      "EU expansion"
    );
    const combined = plan.stages.map((s) => s.body).join("\n");
    expect(combined).not.toContain("Over the past several years");
    expect(combined).not.toContain("streamline throughput");
    expect(combined).toContain("Stripe");
    expect(combined).toContain("Backend Engineer");
    expect(combined).toContain("Go, PostgreSQL");
    expect(combined).toContain("EU expansion");
  });

  it("scanEmploymentContract extracts real quote snippets from the supplied contract text", () => {
    const uniqueClause = "All inventions created during employment at Nebula Widgets Ltd belong to the firm.";
    const report = scanEmploymentContract(uniqueClause);
    const ip = report.findings.find((f) => f.category === "ip_assignment");
    expect(ip?.extractedSnippet).toContain("Nebula Widgets Ltd");
  });

  it("toLocalDateTimeInput preserves local wall-clock time without UTC slicing drift", () => {
    const localDate = new Date(2026, 7, 14, 9, 5, 0);
    expect(toLocalDateTimeInput(localDate.toISOString())).toBe("2026-08-14T09:05");
    expect(toLocalDateTimeInput("not-a-date")).toBe("");
  });

  it("keeps light-mode, truthfulness, dialog, keyboard, and motion safeguards intact", () => {
    const matrix = readSrc("src/components/crawler/JobMatrixView.tsx");
    const hud = readSrc("src/components/crawler/JobSwipeHud.tsx");
    const deck = readSrc("src/components/crawler/JobSwipeDeck.tsx");
    const review = readSrc("src/components/crawler/EmployerReviewModal.tsx");
    const card = readSrc("src/components/JobCard.tsx");
    const modal = readSrc("src/components/ui/Modal.tsx");
    const layout = readSrc("src/app/(app)/layout.tsx");

    for (const [name, source] of [
      ["JobMatrixView", matrix],
      ["JobSwipeDeck", deck],
      ["EmployerReviewModal", review],
    ] as const) {
      expect(source, `${name} should not hardcode #12141a`).not.toContain("#12141a");
    }

    expect(matrix).not.toContain("Est. $120k+");
    expect(matrix).not.toContain("matchScore ?? 75");
    expect(hud).not.toContain("matchScore ?? 75");
    expect(hud).not.toContain("Sponsorship Feasible");
    expect(card).toContain("e.target !== e.currentTarget");
    expect(modal).toContain("previousFocusRef");
    expect(modal).toContain("getFocusable");
    expect(layout).toContain("MotionConfig");
    expect(layout).toContain("Skip to main content");
  });
});
