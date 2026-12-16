import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from "vitest";
import { dayDiff, formatDateOnly, localDateString, parseDateOnly, todayDateOnly } from "@/lib/dateOnly";
import { buildBoardGuidance } from "@/lib/boardGuidance";
import { scanGhostingRadar } from "@/lib/mail/ghostingRadar";
import { computeStats, jobsRepo } from "@/lib/db";
import { relativeDays } from "@/lib/utils";
import type { EmailMessage, JobApplication } from "@/types";

/* A timezone west of UTC is where date-only strings used to shift to the previous evening. */
const ORIGINAL_TZ = process.env.TZ;
beforeAll(() => {
  process.env.TZ = "America/Los_Angeles";
});
afterAll(() => {
  if (ORIGINAL_TZ === undefined) delete process.env.TZ;
  else process.env.TZ = ORIGINAL_TZ;
});
afterEach(() => vi.useRealTimers());

/** 23:30 on 10 Aug 2026 in Los Angeles, which is already 11 Aug in UTC. */
const lateEvening = () => vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 7, 10, 23, 30) });

const job = (id: string, over: Partial<JobApplication> = {}): JobApplication => ({
  id, title: "Role", company: "Acme", location: "Remote", status: "applied", jobDescription: "",
  autoApplyStatus: "idle", autoApplyLogs: [], createdDate: "2026-07-01", ...over,
});

describe("date-only helpers", () => {
  it("parses a calendar day as that local day, not UTC midnight", () => {
    const d = parseDateOnly("2026-08-10")!;
    expect([d.getFullYear(), d.getMonth(), d.getDate()]).toEqual([2026, 7, 10]);
    expect(formatDateOnly("2026-08-10", "en-US")).toBe("8/10/2026");
  });

  it("reports today as the local day even when UTC is already tomorrow", () => {
    lateEvening();
    expect(todayDateOnly()).toBe("2026-08-10");
    expect(new Date().toISOString().slice(0, 10)).toBe("2026-08-11");
    expect(localDateString(new Date(2026, 0, 5))).toBe("2026-01-05");
  });

  it("counts whole calendar days across a DST change and rejects garbage", () => {
    expect(dayDiff("2026-03-07", "2026-03-10")).toBe(3);
    expect(dayDiff("2026-08-10", "2026-08-10")).toBe(0);
    expect(dayDiff("2026-08-10", "not a date")).toBeNull();
  });

  it("labels a deadline due today as Today, not a day ago", () => {
    lateEvening();
    expect(relativeDays("2026-08-10")).toBe("Today");
    expect(relativeDays("2026-08-09")).toBe("1d ago");
    expect(relativeDays("2026-08-12")).toBe("2d left");
  });
});

describe("date-only consumers use the local day", () => {
  it("board guidance does not flag a follow-up due today as overdue", () => {
    lateEvening();
    const due = buildBoardGuidance([job("a", { followUpDue: "2026-08-10" })]);
    expect(due.applied.summary).toMatch(/due soon/);
    const late = buildBoardGuidance([job("a", { followUpDue: "2026-08-09" })]);
    expect(late.applied.summary).toMatch(/overdue/);
  });

  it("ghosting radar counts days from the local day and honours recent emails", () => {
    lateEvening();
    const applied = job("g", { appliedDate: "2026-07-27" });
    expect(scanGhostingRadar([applied], 14)).toHaveLength(1);
    expect(scanGhostingRadar([job("g", { appliedDate: "2026-07-28" })], 14)).toHaveLength(0);

    const reply = { id: "e", direction: "received", subject: "Re: Acme application", body: "", sentAt: new Date(2026, 7, 9).toISOString(), threadId: "t", status: "sent", read: false } as EmailMessage;
    expect(scanGhostingRadar([applied], 14, "Me", [reply])).toHaveLength(0);
  });

  it("stats count a follow-up due today as not overdue", () => {
    lateEvening();
    jobsRepo.upsert(job("stat-today", { followUpDue: "2026-08-10" }));
    jobsRepo.upsert(job("stat-yesterday", { followUpDue: "2026-08-09" }));
    const overdue = computeStats().overdueFollowUps;
    jobsRepo.remove("stat-today");
    const withoutToday = computeStats().overdueFollowUps;
    expect(overdue).toBe(withoutToday);
    jobsRepo.remove("stat-yesterday");
    expect(computeStats().overdueFollowUps).toBe(withoutToday - 1);
  });
});
