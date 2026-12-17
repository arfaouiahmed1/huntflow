import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { addDaysDateOnly, formatDueLabel, selectDueItems } from "@/lib/dueItems";
import type { JobApplication, Reminder } from "@/types";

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
const lateEvening = () =>
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 7, 10, 23, 30) });

const makeJob = (id: string, overrides: Partial<JobApplication> = {}): JobApplication => ({
  id,
  title: "Senior Engineer",
  company: "Acme",
  location: "Remote",
  status: "applied",
  jobDescription: "",
  autoApplyStatus: "idle",
  autoApplyLogs: [],
  createdDate: "2026-07-01",
  ...overrides,
});

const makeReminder = (id: string, overrides: Partial<Reminder> = {}): Reminder => ({
  id,
  kind: "follow_up",
  dueAt: "2026-08-10",
  done: false,
  note: "Send follow-up note",
  createdAt: "2026-08-01T12:00:00.000Z",
  ...overrides,
});

describe("dueItems", () => {
  it("selects overdue and today items from reminders and jobs, excludes future, and sorts oldest first", () => {
    const jobs = [
      makeJob("j-overdue", { title: "Staff Backend", company: "Beta", followUpDue: "2026-08-07" }),
      makeJob("j-today", { title: "Platform Eng", company: "Gamma", followUpDue: "2026-08-10" }),
      makeJob("j-future", { title: "Future Role", company: "Delta", followUpDue: "2026-08-11" }),
      makeJob("j-none", { title: "No Follow-Up", company: "Epsilon" }),
    ];
    const reminders = [
      makeReminder("r-oldest", { refId: "j-today", dueAt: "2026-08-05", note: "Ping recruiter" }),
      makeReminder("r-1d", { refId: "j-overdue", dueAt: "2026-08-09", note: "Share portfolio" }),
      makeReminder("r-today", { dueAt: "2026-08-10", note: "Standalone check-in" }),
      makeReminder("r-future", { dueAt: "2026-08-12", note: "Later reminder" }),
    ];

    const due = selectDueItems(jobs, reminders, "2026-08-10");

    expect(due.map((d) => [d.key, d.daysOverdue, d.label])).toEqual([
      ["reminder:r-oldest", 5, "5 days overdue"],
      ["follow_up:j-overdue", 3, "3 days overdue"],
      ["reminder:r-1d", 1, "1 day overdue"],
      ["follow_up:j-today", 0, "today"],
      ["reminder:r-today", 0, "today"],
    ]);

    expect(due[0]).toMatchObject({
      source: "reminder",
      jobId: "j-today",
      title: "Ping recruiter",
      subtitle: "Platform Eng · Gamma",
    });
    expect(due[4]).toMatchObject({
      source: "reminder",
      jobId: undefined,
      title: "Standalone check-in",
      subtitle: undefined,
    });
  });

  it("excludes done reminders", () => {
    const reminders = [
      makeReminder("r-done", { dueAt: "2026-08-01", done: true, note: "Already handled" }),
      makeReminder("r-open", { dueAt: "2026-08-09", done: false, note: "Still open" }),
    ];

    const due = selectDueItems([], reminders, "2026-08-10");
    expect(due).toHaveLength(1);
    expect(due[0].key).toBe("reminder:r-open");
  });

  it("excludes closed jobs (rejected, offer) and keeps active statuses", () => {
    const jobs = [
      makeJob("j-wishlist", { status: "wishlist", followUpDue: "2026-08-08" }),
      makeJob("j-applied", { status: "applied", followUpDue: "2026-08-08" }),
      makeJob("j-interview", { status: "interviewing", followUpDue: "2026-08-08" }),
      makeJob("j-offer", { status: "offer", followUpDue: "2026-08-08" }),
      makeJob("j-rejected", { status: "rejected", followUpDue: "2026-08-08" }),
    ];

    const due = selectDueItems(jobs, [], "2026-08-10");
    expect(due.map((d) => d.jobId)).toEqual(["j-applied", "j-interview", "j-wishlist"]);
  });

  it("falls back to job title when a linked reminder has a blank note and ignores invalid dates", () => {
    const jobs = [
      makeJob("j-1", { title: "ML Engineer", company: "Nova", followUpDue: "not-a-date" }),
    ];
    const reminders = [
      makeReminder("r-blank", { refId: "j-1", dueAt: "2026-08-10", note: "   " }),
      makeReminder("r-bad", { dueAt: "invalid", note: "Bad date" }),
    ];

    const due = selectDueItems(jobs, reminders, "2026-08-10");
    expect(due).toHaveLength(1);
    expect(due[0]).toMatchObject({
      key: "reminder:r-blank",
      title: "ML Engineer",
      subtitle: "Nova",
    });
  });

  it("uses local calendar day in timezones west of UTC when UTC has already rolled to tomorrow", () => {
    lateEvening();
    expect(new Date().toISOString().slice(0, 10)).toBe("2026-08-11");

    const jobs = [
      makeJob("j-yesterday", { followUpDue: "2026-08-09" }),
      makeJob("j-today", { followUpDue: "2026-08-10" }),
      makeJob("j-tomorrow", { followUpDue: "2026-08-11" }),
    ];
    const reminders = [
      makeReminder("r-today", { dueAt: "2026-08-10", note: "Due tonight local" }),
      makeReminder("r-tomorrow", { dueAt: "2026-08-11", note: "Due tomorrow local" }),
    ];

    const due = selectDueItems(jobs, reminders);
    expect(due.map((d) => [d.key, d.label])).toEqual([
      ["follow_up:j-yesterday", "1 day overdue"],
      ["follow_up:j-today", "today"],
      ["reminder:r-today", "today"],
    ]);

    expect(addDaysDateOnly(3)).toBe("2026-08-13");
    expect(addDaysDateOnly(7)).toBe("2026-08-17");
  });

  it("computes date-only snooze offsets across DST and year boundaries and formats labels", () => {
    expect(addDaysDateOnly(3, "2026-03-07")).toBe("2026-03-10");
    expect(addDaysDateOnly(7, "2026-12-28")).toBe("2027-01-04");
    expect(formatDueLabel(0)).toBe("today");
    expect(formatDueLabel(1)).toBe("1 day overdue");
    expect(formatDueLabel(3)).toBe("3 days overdue");
  });
});
