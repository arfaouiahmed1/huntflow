import { describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { extractEmailBodyText } from "../mimeExtract";
import { classifyRecruiterEmail } from "../imapClassifier";
import { syncImapInbox } from "../imapSync";
import { emailsRepo, interviewsRepo, jobsRepo, resetDatabase } from "@/lib/db";
import { GET as GET_SYNC } from "@/app/api/mail/sync/route";

vi.mock("imapflow", () => {
  class MockImapFlow {
    mailbox = { uidValidity: 42 };
    connect = vi.fn().mockResolvedValue(undefined);
    getMailboxLock = vi.fn().mockResolvedValue({ release: vi.fn() });
    status = vi.fn().mockResolvedValue({ messages: 2 });
    fetch = vi.fn().mockImplementation(async function* () {
      const paddingHeaders = Array.from({ length: 40 }, (_, i) => `Received: from relay${i}.example (relay${i}.example [10.0.0.${i}])`).join("\r\n");
      const b64 = Buffer.from(
        "We would love to invite you to an interview! Schedule here: https://calendly.com/acme/intro"
      ).toString("base64");
      yield {
        uid: 501,
        envelope: {
          subject: "Next steps for your application",
          from: [{ address: "recruiting@acme-corp.example", name: "Acme" }],
          date: new Date("2026-12-10T10:00:00Z"),
        },
        source: Buffer.from(
          `${paddingHeaders}\r\nFrom: recruiting@acme-corp.example\r\nContent-Type: multipart/alternative; boundary="bnd"\r\n\r\n--bnd\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64}\r\n--bnd--\r\n`
        ),
      };
      yield {
        uid: 502,
        envelope: {
          subject: "Newsletter update",
          from: [{ address: "news@random.example", name: "Random" }],
          date: new Date("2026-12-11T10:00:00Z"),
        },
        source: Buffer.from("Unfortunately, we are not moving forward with your discount coupon."),
      };
    });
    logout = vi.fn().mockResolvedValue(undefined);
    close = vi.fn();
  }
  return { ImapFlow: MockImapFlow };
});

vi.mock("@/lib/gmailAuth", () => ({
  resolveMailAuth: vi.fn().mockResolvedValue({
    imap: {
      host: "imap.gmail.com",
      port: 993,
      secure: true,
      auth: { user: "candidate@gmail.com", accessToken: "tok" },
    },
    smtp: null,
  }),
}));

describe("Phase 1 mail sync & classifier hardening", () => {
  beforeEach(() => {
    resetDatabase();
    for (const e of emailsRepo.list()) emailsRepo.remove(e.id);
    for (const j of jobsRepo.list()) jobsRepo.remove(j.id);
    jobsRepo.upsert({
      id: "job-arabic",
      title: "Backend Engineer",
      company: "شركة",
      location: "Remote",
      status: "applied",
      appliedDate: "2026-11-01",
      createdDate: "2026-11-01",
      jobDescription: "",
    });
    jobsRepo.upsert({
      id: "job-short",
      title: "AI Engineer",
      company: "AI",
      location: "Remote",
      status: "applied",
      appliedDate: "2026-11-01",
      createdDate: "2026-11-01",
      jobDescription: "",
    });
    jobsRepo.upsert({
      id: "job-acme",
      title: "Staff Engineer",
      company: "Acme Corp",
      location: "Remote",
      status: "applied",
      appliedDate: "2026-11-01",
      createdDate: "2026-11-01",
      jobDescription: "",
    });
  });

  it("extracts readable text from multipart base64 & quoted-printable MIME messages", () => {
    const rawQp = [
      "From: hr@example.com",
      "Content-Type: text/plain; charset=utf-8",
      "Content-Transfer-Encoding: quoted-printable",
      "",
      "Hello,=20unfortunately we are not moving forward with this role.=\r\nBest regards.",
    ].join("\r\n");
    const decoded = extractEmailBodyText(rawQp);
    expect(decoded).toContain("Hello, unfortunately we are not moving forward");
    expect(decoded).not.toContain("Content-Transfer-Encoding");
  });

  it("strictly validates meeting link hostnames", () => {
    const spoofed = classifyRecruiterEmail(
      "Update",
      "Click here: https://evil.example/?x=zoom.us",
      "attacker@evil.example"
    );
    expect(spoofed.interviewMeetingLink).toBeUndefined();
    expect(spoofed.category).toBe("general_update");

    const real = classifyRecruiterEmail(
      "Interview invite",
      "Book a slot: https://calendly.com/team/30min",
      "recruiter@company.com"
    );
    expect(real.interviewMeetingLink).toBe("https://calendly.com/team/30min");
    expect(real.category).toBe("interview_invite");
  });

  it("defaults to opt-in proposals, ignores empty/short slugs, scopes UIDVALIDITY, and never fabricates interviews", async () => {
    const res = await syncImapInbox({ limit: 10 });
    expect(res.success).toBe(true);
    expect(res.updatedJobs).toEqual([]);
    expect(res.proposedUpdates.length).toBe(1);
    expect(res.proposedUpdates[0].jobId).toBe("job-acme");
    expect(res.proposedUpdates[0].suggestedStatus).toBe("interviewing");
    expect(res.proposedUpdates[0].meetingLink).toBe("https://calendly.com/acme/intro");

    // No silent status mutations and no fabricated now+3d interviews.
    expect(jobsRepo.get("job-acme")?.status).toBe("applied");
    expect(jobsRepo.get("job-arabic")?.status).toBe("applied");
    expect(jobsRepo.get("job-short")?.status).toBe("applied");
    expect(interviewsRepo.list().length).toBe(0);

    // Body was MIME-decoded past the 40 Received headers and dedup key includes UIDVALIDITY.
    const saved = emailsRepo.get("imap_42_501");
    expect(saved).not.toBeNull();
    expect(saved?.body).toContain("calendly.com/acme/intro");
    expect(saved?.body).not.toContain("Received:");
  });

  it("serializes GhostingReport metadata cleanly on GET /api/mail/sync", async () => {
    const res = await GET_SYNC();
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.ghostingReport.totalScanned).toBe(3);
    expect(data.ghostingReport.ghostedCount).toBe(3);
    expect(data.ghostingReport.oldestSilentDays).toBeGreaterThan(30);
    expect(Array.isArray(data.ghostingReport.alerts)).toBe(true);
    expect(data.ghostingReport.alerts.length).toBe(3);
    void NextRequest;
  });
});
