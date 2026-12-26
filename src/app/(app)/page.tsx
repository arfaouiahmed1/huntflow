"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { CheckCircle2, Circle, Radar } from "lucide-react";
import { useApp } from "@/context/AppContext";
import StatusBadge from "@/components/ui/StatusBadge";
import UsagePanel from "@/components/UsagePanel";
import StatsPanel from "@/components/StatsPanel";
import DuePanel from "@/components/DuePanel";
import { cn, scoreColor } from "@/lib/utils";
import { useFeatures } from "@/lib/workspacePrefs";
import { displayJobCompany, displayJobTitle } from "@/lib/jobDisplay";

interface AgentRun {
  run_id: string;
  label: string;
  kind: string;
  status: string;
  events: number;
  started: string;
}

interface AgentPulse {
  online: boolean | null;
  active: AgentRun[];
  latest: AgentRun | null;
}

export default function DashboardPage() {
  const { applications, emails, profile, providers, dataReady } = useApp();
  const features = useFeatures();
  const agentOn = features.agent;
  const [agent, setAgent] = useState<AgentPulse>({ online: null, active: [], latest: null });
  const [checklistDismissed, setChecklistDismissed] = useState(() => {
    if (typeof window === "undefined") return false;
    return window.localStorage.getItem("huntflow_onboarding_dismissed") === "1";
  });

  useEffect(() => {
    if (!agentOn) return;
    let cancelled = false;
    const poll = async () => {
      if (typeof document !== "undefined" && document.hidden) return;
      try {
        const response = await fetch("/api/agent/activity?since=0", { cache: "no-store" });
        if (!response.ok) throw new Error(`Agent activity ${response.status}`);
        const payload = await response.json();
        if (!cancelled) {
          setAgent({
            online: true,
            active: payload.active_runs || [],
            latest: payload.runs?.[0] || null,
          });
        }
      } catch {
        if (!cancelled) {
          setAgent({ online: false, active: [], latest: null });
        }
      }
    };
    const onVisibility = () => {
      if (!document.hidden) void poll();
    };
    void poll();
    const timer = setInterval(poll, 5_000);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      cancelled = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [agentOn]);

  const counts = useMemo(() => ({
    wishlist: applications.filter((job) => job.status === "wishlist").length,
    applied: applications.filter((job) => job.status === "applied").length,
    interviews: applications.filter((job) => job.status === "interviewing").length,
  }), [applications]);

  const scored = applications.filter((job) => typeof job.matchScore === "number");
  const bestMatches = [...scored]
    .sort((a, b) => (b.matchScore || 0) - (a.matchScore || 0))
    .slice(0, 4);
  const recent = [...applications]
    .sort((a, b) => (b.createdDate || "").localeCompare(a.createdDate || ""))
    .slice(0, 5);
  const attention = applications
    .filter((job) => job.autoApplyStatus === "failed" || job.autoApplyStatus === "manual_required" || (!job.url && job.status === "wishlist"))
    .slice(0, 4);

  const received = emails.filter((email) => email.direction === "received").length;

  const setupSteps = useMemo(
    () => [
      {
        label: "Import CV or confirm profile facts",
        done: Boolean(profile.name?.trim() && (profile.skills.length > 0 || profile.experience.length > 0)),
        href: "/vault",
      },
      {
        label: "Set target role and location",
        done: Boolean(profile.targetTitle?.trim()),
        href: "/vault",
      },
      {
        label: "Enable at least one AI provider",
        done: providers.some((p) => p.enabled),
        href: "/settings?tab=agents",
      },
      {
        label: "Discover and shortlist your first role",
        done: applications.length > 0,
        href: "/jobs",
      },
    ],
    [applications.length, profile.experience.length, profile.name, profile.skills.length, profile.targetTitle, providers]
  );
  const setupComplete = setupSteps.every((s) => s.done);
  const showChecklist = dataReady && !checklistDismissed && !setupComplete;

  const summary = [
    `${applications.length} tracked`,
    `${counts.wishlist} shortlisted`,
    `${counts.applied} applied`,
    `${counts.interviews} interviewing`,
    `${received} replies`,
  ].join(" · ");

  const row = "flex items-center gap-3 px-1 py-3 transition-colors hover:bg-white/[0.03]";
  const list = "divide-y divide-[var(--line)] border-y border-[var(--line)]";

  return (
    <div className="min-w-0 space-y-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight">Today</h1>
          <p className="mt-1 text-sm text-dim">{dataReady ? summary : "Loading your workspace…"}</p>
        </div>
        <Link href="/jobs" className="inline-flex items-center gap-2 rounded-lg bg-[var(--chartreuse)] px-4 py-2 text-sm font-bold text-[var(--ink)]">
          <Radar className="h-4 w-4" /> Find jobs
        </Link>
      </header>

      <DuePanel />

      {showChecklist && (
        <section data-testid="day0-checklist">
          <div className="flex items-baseline justify-between gap-3 pb-2">
            <h2 className="text-sm font-semibold">
              Set up <span className="font-normal text-dim">{setupSteps.filter((s) => s.done).length} of {setupSteps.length}</span>
            </h2>
            <button
              type="button"
              onClick={() => {
                setChecklistDismissed(true);
                window.localStorage.setItem("huntflow_onboarding_dismissed", "1");
              }}
              className="cursor-pointer text-xs text-dim hover:text-[var(--paper)]"
            >
              Dismiss
            </button>
          </div>
          <ul className={list}>
            {setupSteps.map((step) => (
              <li key={step.label}>
                <Link href={step.href} className={cn(row, "text-sm", step.done && "text-dim")}>
                  {step.done ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--chartreuse)]" />
                  ) : (
                    <Circle className="h-4 w-4 shrink-0 text-dim" />
                  )}
                  {step.label}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {attention.length > 0 && (
        <section>
          <h2 className="pb-2 text-sm font-semibold">Needs you</h2>
          <ul className={list}>
            {attention.map((job) => (
              <li key={job.id}>
                <Link href={agentOn && job.autoApplyStatus ? "/agent" : "/tracker"} className={row}>
                  <span className="min-w-0 flex-1 truncate text-sm">
                    {displayJobTitle(job)} <span className="text-dim">· {displayJobCompany(job)}</span>
                  </span>
                  <span className="shrink-0 text-xs text-[var(--amber)]">
                    {job.autoApplyStatus === "failed" ? "Run failed" : job.autoApplyStatus === "manual_required" ? "Needs a manual step" : "No link"}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {agentOn && agent.active.length > 0 && (
        <p className="text-sm">
          <Link href="/agent" className="font-semibold text-[var(--chartreuse)]">
            {agent.active.length} agent run{agent.active.length === 1 ? "" : "s"} in progress
          </Link>
        </p>
      )}

      <div className="grid min-w-0 gap-8 lg:grid-cols-2">
        <section className="min-w-0">
          <h2 className="pb-2 text-sm font-semibold">Best matches</h2>
          {!dataReady ? (
            <div className="skeleton h-24 rounded-lg" />
          ) : bestMatches.length === 0 ? (
            <p className="border-t border-[var(--line)] py-3 text-sm text-dim">Score a tracked role to see your strongest ones here.</p>
          ) : (
            <ul className={list}>
              {bestMatches.map((job) => (
                <li key={job.id}>
                  <Link href="/tracker" className={row}>
                    <span className="w-10 shrink-0 font-mono text-sm font-bold" style={{ color: scoreColor(job.matchScore || 0) }}>{job.matchScore}%</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold">{displayJobTitle(job)}</span>
                      <span className="block truncate text-xs text-dim">{displayJobCompany(job)} · {job.location}</span>
                    </span>
                    <StatusBadge status={job.status} size="sm" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="min-w-0">
          <h2 className="pb-2 text-sm font-semibold">Recently added</h2>
          {!dataReady ? (
            <div className="skeleton h-24 rounded-lg" />
          ) : recent.length === 0 ? (
            <p className="border-t border-[var(--line)] py-3 text-sm text-dim">No roles yet. Find jobs, or add one from Applications.</p>
          ) : (
            <ul className={list}>
              {recent.map((job) => (
                <li key={job.id}>
                  <Link href="/tracker" className={row}>
                    <span className="min-w-0 flex-1 truncate text-sm">
                      {displayJobTitle(job)} <span className="text-dim">· {displayJobCompany(job)}</span>
                    </span>
                    <span className="shrink-0 font-mono text-xs text-dim">{job.createdDate?.slice(5, 10)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <StatsPanel />
      <UsagePanel />
    </div>
  );
}
