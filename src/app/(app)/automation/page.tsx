"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/Button";
import Checkbox from "@/components/ui/Checkbox";
import Select from "@/components/ui/Select";
import { useToast } from "@/components/ui/Toaster";
import type { AutomationConfig, TaskId } from "@/lib/automation/config";
import type { BgJob } from "@/lib/db";
import { toErrorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";

interface Overview {
  config: AutomationConfig;
  jobs: BgJob[];
  workerSeenAt: string | null;
  budget: { capUsd: number; spentUsd: number; exhausted: boolean };
}

const TASKS: { id: TaskId; name: string; what: string }[] = [
  { id: "crawl", name: "Find jobs", what: "Runs your saved searches and puts new roles in the inbox." },
  { id: "boards", name: "Follow companies", what: "Reads the job boards of companies behind the roles you saved." },
  { id: "mail", name: "Read mail", what: "Matches recruiter replies to your applications." },
  { id: "followups", name: "Remind me", what: "Announces follow-ups, reminders and interviews when they fall due." },
  { id: "prepare", name: "Draft applications", what: "Writes the letter for your best matches. You review every one; nothing is sent." },
];

const INTERVALS = [15, 30, 60, 180, 360, 720, 1440];
const intervalLabel = (minutes: number) =>
  minutes < 60 ? `Every ${minutes} min` : minutes === 60 ? "Hourly" : minutes === 1440 ? "Daily" : `Every ${minutes / 60} hours`;

/** A worker that has not been heard from for this long is treated as stopped. */
const WORKER_SILENCE_MS = 5 * 60_000;
const POLL_MS = 10_000;

// SQLite stamps are UTC without a zone.
const when = (stamp: string) =>
  new Date(stamp.includes("T") ? stamp : `${stamp.replace(" ", "T")}Z`).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

const STATUS: Record<BgJob["status"], { label: string; tone: string }> = {
  queued: { label: "Waiting", tone: "text-dim" },
  running: { label: "Running", tone: "text-sky" },
  done: { label: "Done", tone: "text-chartreuse" },
  failed: { label: "Failed", tone: "text-coral" },
};

export default function AutomationPage() {
  const [data, setData] = useState<Overview | null>(null);
  const [failed, setFailed] = useState("");
  const [now, setNow] = useState(0);
  const [running, setRunning] = useState<TaskId | null>(null);
  const { error: toastError } = useToast();

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/automation", { cache: "no-store" });
      if (!res.ok) throw new Error(`The app answered ${res.status}.`);
      setData(await res.json());
      setNow(Date.now());
      setFailed("");
    } catch (err) {
      setFailed(toErrorMessage(err));
    }
  }, []);

  useEffect(() => {
    const first = setTimeout(load, 0);
    const poll = setInterval(load, POLL_MS);
    return () => {
      clearTimeout(first);
      clearInterval(poll);
    };
  }, [load]);

  const save = async (config: AutomationConfig) => {
    setData((current) => current && { ...current, config });
    try {
      const res = await fetch("/api/data/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ automation: JSON.stringify(config) }),
      });
      if (!res.ok) throw new Error(`Saving failed (${res.status}).`);
    } catch (err) {
      toastError(toErrorMessage(err));
      load();
    }
  };

  const runNow = async (task: TaskId) => {
    setRunning(task);
    try {
      const res = await fetch("/api/automation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "run", task }),
      });
      if (!res.ok) throw new Error((await res.json()).error ?? `Run failed (${res.status}).`);
    } catch (err) {
      toastError(toErrorMessage(err));
    }
    setRunning(null);
    load();
  };

  if (!data) {
    return <p className="p-6 text-sm text-dim">{failed ? `Automation is unavailable. ${failed}` : "Loading automation…"}</p>;
  }

  const { config, jobs, workerSeenAt, budget } = data;
  const workerAlive = Boolean(workerSeenAt) && now - Date.parse(workerSeenAt!) < WORKER_SILENCE_MS;

  return (
    <div className="mx-auto max-w-3xl space-y-10 p-4 sm:p-6">
      <header className="space-y-2">
        <h1 className="text-2xl font-semibold text-paper">Automation</h1>
        <p className={cn("text-sm", workerAlive ? "text-dim" : "text-amber")}>
          {workerAlive
            ? "Running while this app is open on your computer."
            : "Nothing runs on its own right now: the worker is stopped. Start it with npm run worker."}
        </p>
      </header>

      <ul className="divide-y divide-line border-y border-line">
        {TASKS.map((task) => {
          const settings = config[task.id];
          const last = jobs.find((job) => job.task === task.id);
          const update = (patch: Partial<AutomationConfig[TaskId]>) =>
            save({ ...config, [task.id]: { ...settings, ...patch } });
          return (
            <li key={task.id} className="space-y-3 py-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <Checkbox
                  checked={settings.enabled}
                  onChange={(enabled) => update({ enabled })}
                  aria-label={task.name}
                  className="min-w-0 flex-1 basis-80"
                >
                  <span className="block">
                    <span className="block text-sm font-semibold text-paper">{task.name}</span>
                    <span className="block text-sm text-dim">{task.what}</span>
                  </span>
                </Checkbox>
                <div className="flex items-center gap-2">
                  <Select
                    ariaLabel={`How often: ${task.name}`}
                    value={String(settings.everyMinutes)}
                    onChange={(value) => update({ everyMinutes: Number(value) })}
                    options={[...new Set([...INTERVALS, settings.everyMinutes])]
                      .sort((a, b) => a - b)
                      .map((minutes) => ({ value: String(minutes), label: intervalLabel(minutes) }))}
                    className="w-36"
                  />
                  <Button variant="outline" size="sm" loading={running === task.id} onClick={() => runNow(task.id)}>
                    Run now
                  </Button>
                </div>
              </div>

              {task.id === "prepare" && (
                <div className="flex flex-wrap gap-4 pl-7 text-sm text-dim">
                  {(
                    [
                      { key: "perDay", label: "At most per day", min: 1, max: 25 },
                      { key: "minMatch", label: "Minimum match %", min: 0, max: 100 },
                    ] as const
                  ).map((field) => (
                    <label key={field.key} className="flex items-center gap-2">
                      {field.label}
                      <input
                        type="number"
                        min={field.min}
                        max={field.max}
                        defaultValue={config.prepare[field.key]}
                        onBlur={(e) => {
                          const value = Number(e.target.value);
                          if (e.target.value && value !== config.prepare[field.key]) update({ [field.key]: value });
                        }}
                        className="w-20 rounded-lg border border-line bg-white/[0.03] px-2 py-1 text-paper"
                      />
                    </label>
                  ))}
                  <span className={budget.exhausted ? "text-coral" : undefined}>
                    ${budget.spentUsd.toFixed(2)} of ${budget.capUsd.toFixed(2)} used this month
                  </span>
                </div>
              )}

              {last && (
                <p className="pl-7 text-xs text-dim">
                  <span className={STATUS[last.status].tone}>{STATUS[last.status].label}</span> · {when(last.createdAt)}
                  {(last.status === "done" ? last.summary : last.error) && ` · ${last.status === "done" ? last.summary : last.error}`}
                </p>
              )}
            </li>
          );
        })}
      </ul>

      <section className="space-y-3">
        <h2 className="text-base font-semibold text-paper">Activity</h2>
        {jobs.length === 0 ? (
          <p className="text-sm text-dim">
            Nothing has run yet. Add a saved search in <Link href="/jobs" className="text-sky underline">Jobs</Link>, then run Find jobs.
          </p>
        ) : (
          <ul className="space-y-1 text-sm">
            {jobs.map((job) => (
              <li key={job.id} className="grid grid-cols-[7rem_1fr] gap-x-3 sm:grid-cols-[7rem_9rem_1fr]">
                <span className={STATUS[job.status].tone}>{STATUS[job.status].label}</span>
                <span className="hidden text-dim sm:block">{when(job.createdAt)}</span>
                <span className="min-w-0 break-words text-paper">
                  {TASKS.find((task) => task.id === job.task)?.name ?? job.task}
                  <span className="text-dim"> {job.status === "done" ? job.summary : job.error}</span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
