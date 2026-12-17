"use client";

import { useMemo, useState } from "react";
import { Bell, Check, Plus, Trash2 } from "lucide-react";
import { useApp } from "@/context/AppContext";
import { Button } from "@/components/ui/Button";
import DateField from "@/components/ui/DateField";
import { dayDiff, formatDateOnly, todayDateOnly } from "@/lib/dateOnly";
import { addDaysDateOnly, formatDueLabel } from "@/lib/dueItems";
import { cn } from "@/lib/utils";

interface JobRemindersPanelProps {
  jobId: string;
  compact?: boolean;
}

export default function JobRemindersPanel({ jobId, compact = false }: JobRemindersPanelProps) {
  const { reminders, addReminder, toggleReminder, deleteReminder } = useApp();
  const [adding, setAdding] = useState(false);
  const [dueAt, setDueAt] = useState(() => addDaysDateOnly(3));
  const [note, setNote] = useState("");

  const jobReminders = useMemo(() => {
    return reminders
      .filter((r) => r.refId === jobId)
      .sort((a, b) => Number(a.done) - Number(b.done) || a.dueAt.localeCompare(b.dueAt));
  }, [reminders, jobId]);

  const openCount = jobReminders.filter((r) => !r.done).length;
  const today = todayDateOnly();

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!dueAt) return;
    addReminder({
      kind: "follow_up",
      refId: jobId,
      dueAt,
      done: false,
      note: note.trim() || "Follow up",
    });
    setNote("");
    setDueAt(addDaysDateOnly(3));
    setAdding(false);
  };

  return (
    <section
      data-testid="job-reminders-panel"
      className={cn(
        "rounded-2xl border border-[var(--line)] bg-[var(--ink-card)]/60",
        compact ? "p-3.5" : "p-5"
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Bell className="h-4 w-4 text-[var(--amber)]" />
          <h2 className="font-display text-sm font-semibold text-[var(--paper)]">Reminders</h2>
          {openCount > 0 && (
            <span className="rounded-full border border-[var(--amber)]/35 bg-[var(--amber)]/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-[var(--amber)]">
              {openCount}
            </span>
          )}
        </div>
        {!adding && (
          <Button type="button" variant="outline" size="sm" onClick={() => setAdding(true)}>
            <Plus className="h-3.5 w-3.5" /> Add reminder
          </Button>
        )}
      </div>

      {adding && (
        <form onSubmit={handleSubmit} className="mt-3 space-y-2.5 rounded-xl border border-[var(--line)] bg-white/[0.02] p-3">
          <label className="block">
            <span className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.14em] text-dim">
              Due date
            </span>
            <DateField value={dueAt} onChange={setDueAt} placeholder="Pick reminder date…" />
          </label>
          <label className="block">
            <span className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.14em] text-dim">
              Note
            </span>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="e.g. Check in with recruiter"
              className="w-full rounded-lg border border-line bg-white/[0.03] px-2.5 py-1.5 text-xs text-paper outline-none placeholder:text-dim/70 focus:border-chartreuse/50"
            />
          </label>
          <div className="flex items-center justify-end gap-1.5 pt-1">
            <Button type="button" variant="ghost" size="sm" onClick={() => setAdding(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" size="sm" disabled={!dueAt}>
              Save reminder
            </Button>
          </div>
        </form>
      )}

      {jobReminders.length > 0 ? (
        <ul className="mt-3 space-y-2">
          {jobReminders.map((r) => {
            const diff = dayDiff(r.dueAt, today);
            const isDue = !r.done && diff !== null && diff >= 0;
            const isOverdue = !r.done && diff !== null && diff > 0;
            return (
              <li
                key={r.id}
                className="flex items-start gap-2.5 rounded-xl border border-[var(--line)] bg-white/[0.02] px-3 py-2"
              >
                <button
                  type="button"
                  aria-label={r.done ? "Reopen reminder" : "Mark reminder done"}
                  onClick={() => toggleReminder(r.id)}
                  className={cn(
                    "mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded border transition-colors cursor-pointer",
                    r.done
                      ? "border-[var(--chartreuse)]/50 bg-[var(--chartreuse)]/15 text-[var(--chartreuse)]"
                      : "border-[var(--line)] text-transparent hover:border-[var(--chartreuse)]/50"
                  )}
                >
                  <Check className="h-3 w-3" />
                </button>
                <div className="min-w-0 flex-1">
                  <p className={cn("text-xs text-[var(--paper)] break-words", r.done && "line-through text-dim")}>
                    {r.note || "Follow up"}
                  </p>
                  <div className="mt-0.5 flex flex-wrap items-center gap-1.5 font-mono text-[10px] text-dim">
                    <span>{formatDateOnly(r.dueAt) || r.dueAt}</span>
                    {isDue && (
                      <span
                        className={cn(
                          "rounded-full border px-1.5 py-0.25 font-bold",
                          isOverdue
                            ? "border-[var(--coral)]/35 bg-[var(--coral)]/10 text-[var(--coral)]"
                            : "border-[var(--amber)]/35 bg-[var(--amber)]/10 text-[var(--amber)]"
                        )}
                      >
                        {formatDueLabel(diff)}
                      </span>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  aria-label="Delete reminder"
                  onClick={() => deleteReminder(r.id)}
                  className="shrink-0 rounded p-1 text-dim transition-colors hover:text-[var(--coral)] cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        !adding && (
          <p className="mt-3 text-[11px] text-dim">No reminders set for this role yet.</p>
        )
      )}
    </section>
  );
}
