"use client";

import { useMemo } from "react";
import Link from "next/link";
import { ArrowUpRight, Bell, CalendarClock, Check, Clock, X } from "lucide-react";
import { useApp } from "@/context/AppContext";
import { Button } from "@/components/ui/Button";
import { addDaysDateOnly, selectDueItems } from "@/lib/dueItems";
import { cn } from "@/lib/utils";

interface DuePanelProps {
  className?: string;
}

export default function DuePanel({ className }: DuePanelProps) {
  const { applications, reminders, interviews, toggleReminder, updateApplication, updateInterview } = useApp();

  const items = useMemo(
    () => selectDueItems(applications, reminders, undefined, interviews),
    [applications, reminders, interviews]
  );

  if (items.length === 0) return null;

  const overdueCount = items.filter((item) => item.daysOverdue > 0).length;

  return (
    <section
      data-testid="due-panel"
      aria-label="Due follow-ups and reminders"
      className={cn(
        "rounded-2xl border border-[var(--amber)]/30 bg-[var(--ink-card)]/80 p-4 sm:p-5 space-y-3",
        className
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-[var(--amber)]/35 bg-[var(--amber)]/10 text-[var(--amber)]">
            <Bell className="h-4 w-4" />
          </span>
          <div>
            <h2 className="flex items-center gap-2 text-sm font-bold text-[var(--paper)]">
              Due
              <span className="rounded-full border border-[var(--amber)]/35 bg-[var(--amber)]/15 px-2 py-0.5 font-mono text-[10px] font-bold text-[var(--amber)]">
                {items.length}
              </span>
              {overdueCount > 0 && (
                <span className="rounded-full border border-[var(--coral)]/35 bg-[var(--coral)]/10 px-2 py-0.5 font-mono text-[10px] font-bold text-[var(--coral)]">
                  {overdueCount} overdue
                </span>
              )}
            </h2>
            <p className="text-[11px] text-dim">
              Open reminders and active follow-ups due today or earlier, oldest first.
            </p>
          </div>
        </div>
      </div>

      <ul className="divide-y divide-[var(--line)] rounded-xl border border-[var(--line)] bg-white/[0.02]">
        {items.map((item) => {
          const isOverdue = item.daysOverdue > 0;
          return (
            <li
              key={item.key}
              className="flex flex-col gap-3 px-3.5 py-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="flex min-w-0 items-start gap-3">
                <span
                  className={cn(
                    "mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-lg border",
                    item.source === "reminder"
                      ? "border-[var(--violet)]/30 bg-[var(--violet)]/10 text-[var(--violet)]"
                      : "border-[var(--sky)]/30 bg-[var(--sky)]/10 text-[var(--sky)]"
                  )}
                  title={item.source === "reminder" ? "Reminder" : "Follow-up"}
                >
                  {item.source === "reminder" ? (
                    <Bell className="h-3.5 w-3.5" />
                  ) : (
                    <CalendarClock className="h-3.5 w-3.5" />
                  )}
                </span>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    {item.source === "interview" ? (
                      <Link
                        href="/interviews"
                        className="truncate text-xs font-semibold text-[var(--paper)] hover:text-[var(--chartreuse)] transition-colors"
                      >
                        {item.title}
                      </Link>
                    ) : item.jobId ? (
                      <Link
                        href={`/jobs/${item.jobId}`}
                        className="truncate text-xs font-semibold text-[var(--paper)] hover:text-[var(--chartreuse)] transition-colors"
                      >
                        {item.title}
                      </Link>
                    ) : (
                      <span className="truncate text-xs font-semibold text-[var(--paper)]">
                        {item.title}
                      </span>
                    )}
                    <span
                      className={cn(
                        "shrink-0 rounded-full border px-2 py-0.5 font-mono text-[10px] font-bold",
                        isOverdue
                          ? "border-[var(--coral)]/35 bg-[var(--coral)]/10 text-[var(--coral)]"
                          : "border-[var(--amber)]/35 bg-[var(--amber)]/10 text-[var(--amber)]"
                      )}
                    >
                      {item.label}
                    </span>
                    <span className="shrink-0 rounded-full border border-[var(--line)] px-1.5 py-0.5 text-[10px] text-dim">
                      {item.source === "reminder" ? "Reminder" : item.source === "interview" ? "Interview" : "Follow-up"}
                    </span>
                  </div>
                  {item.subtitle && (
                    <p className="mt-0.5 truncate text-[11px] text-dim">{item.subtitle}</p>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 sm:shrink-0">
                {item.source === "interview" ? (
                  <>
                    <Link
                      href="/interviews"
                      className="inline-flex items-center gap-1 rounded-lg border border-[var(--line)] px-2.5 py-1.5 text-xs font-semibold text-[var(--paper)] transition-colors hover:border-[var(--chartreuse)]/50 hover:text-[var(--chartreuse)]"
                    >
                      Open <ArrowUpRight className="h-3 w-3" />
                    </Link>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => updateInterview(item.interview.id, { status: "done" })}
                    >
                      <Check className="h-3.5 w-3.5" /> Done
                    </Button>
                  </>
                ) : (
                  <>
                {item.jobId && (
                  <Link
                    href={`/jobs/${item.jobId}`}
                    className="inline-flex items-center gap-1 rounded-lg border border-[var(--line)] px-2.5 py-1.5 text-xs font-semibold text-[var(--paper)] transition-colors hover:border-[var(--chartreuse)]/50 hover:text-[var(--chartreuse)]"
                  >
                    Open <ArrowUpRight className="h-3 w-3" />
                  </Link>
                )}

                {item.source === "reminder" ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => toggleReminder(item.reminder.id)}
                  >
                    <Check className="h-3.5 w-3.5" /> Done
                  </Button>
                ) : (
                  <>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        updateApplication(item.job.id, { followUpDue: addDaysDateOnly(3) })
                      }
                      title="Snooze follow-up by 3 days"
                    >
                      <Clock className="h-3 w-3" /> +3d
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        updateApplication(item.job.id, { followUpDue: addDaysDateOnly(7) })
                      }
                      title="Snooze follow-up by 7 days"
                    >
                      <Clock className="h-3 w-3" /> +7d
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        updateApplication(item.job.id, { followUpDue: undefined })
                      }
                      title="Clear follow-up date"
                    >
                      <X className="h-3.5 w-3.5" /> Clear
                    </Button>
                  </>
                )}
                  </>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
