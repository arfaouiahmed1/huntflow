"use client";

import {
  Sparkles,
  DollarSign,
  Globe2,
  ShieldAlert,
} from "lucide-react";
import { JobApplication } from "@/types";
import { cn } from "@/lib/utils";

interface JobSwipeHudProps {
  job: JobApplication;
  viewTab: "summary" | "screenshot";
  onToggleTab: () => void;
  /** Show the ↑ auto-apply shortcut hint. */
  autoApply?: boolean;
}

export function JobSwipeHud({ job, viewTab, onToggleTab }: JobSwipeHudProps) {
  const matchScore = typeof job.matchScore === "number" ? job.matchScore : null;
  const salaryIntel = job.salaryIntel;
  const dealbreakers = job.skillsGap?.dealbreakers || [];

  const visaLabel =
    job.visaSignal === "explicit"
      ? "Visa sponsorship disclosed"
      : job.visaSignal === "likely"
      ? "Visa signal likely (verify)"
      : job.workMode === "remote" || /\bremote\b/i.test(job.location || "")
      ? "Remote (visa not stated)"
      : "Visa status not disclosed";

  const visaTone =
    job.visaSignal === "explicit"
      ? "border-[var(--chartreuse)]/35 bg-[var(--chartreuse)]/10 text-[var(--chartreuse)]"
      : "border-[var(--line)] bg-white/[0.03] text-dim";

  const hasEstimate =
    typeof salaryIntel?.estimateLow === "number" && typeof salaryIntel?.estimateHigh === "number";
  const salaryLabel = salaryIntel?.disclosedRange
    ? `Disclosed: ${salaryIntel.disclosedRange}`
    : job.salary
    ? `Disclosed: ${job.salary}`
    : hasEstimate
    ? `Est: ${salaryIntel!.estimateLow.toLocaleString()}–${salaryIntel!.estimateHigh.toLocaleString()}`
    : null;

  // Score color ring
  const scoreColor =
    matchScore === null
      ? "text-dim border-[var(--line)]"
      : matchScore >= 80
      ? "text-[var(--chartreuse)] border-[var(--chartreuse)]"
      : matchScore >= 65
      ? "text-[var(--amber)] border-[var(--amber)]"
      : "text-[var(--coral)] border-[var(--coral)]";

  return (
    <div className="flex flex-col gap-2.5">
      {/* Top Floating HUD Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--line)] bg-[var(--ink-card)]/90 px-4 py-2.5 backdrop-blur-xl shadow-lg">
        <div className="flex items-center gap-3">
          {/* Circular Score Ring */}
          <div className={cn("grid h-10 w-10 place-items-center rounded-full border-2 bg-[var(--ink-soft)] font-mono text-xs font-black shadow-inner", scoreColor)}>
            {matchScore === null ? "—" : `${matchScore}%`}
          </div>

          <div className="flex flex-col">
            <div className="flex items-center gap-1.5 text-xs font-bold text-[var(--paper)]">
              <Sparkles className="h-3.5 w-3.5 text-[var(--chartreuse)]" />
              <span>Match Signal</span>
            </div>
            <span className="text-[11px] text-dim">
              {matchScore === null
                ? "Not scored yet"
                : matchScore >= 80
                ? "Strong match"
                : matchScore >= 65
                ? "Partial match"
                : "Low match"}
            </span>
          </div>
        </div>

        {/* Salary & Visa Provenance Pills */}
        <div className="flex flex-wrap items-center gap-2">
          {salaryLabel && (
            <div
              className={cn(
                "flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium",
                salaryIntel?.disclosedRange || job.salary
                  ? "border-[var(--sky)]/30 bg-[var(--sky)]/10 text-[var(--sky)]"
                  : "border-[var(--amber)]/30 bg-[var(--amber)]/10 text-[var(--amber)]"
              )}
            >
              <DollarSign className="h-3.5 w-3.5" />
              <span>{salaryLabel}</span>
            </div>
          )}

          <div className={cn("flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium", visaTone)}>
            <Globe2 className="h-3.5 w-3.5" />
            <span>{visaLabel}</span>
          </div>

          {dealbreakers.length > 0 && (
            <div className="flex items-center gap-1.5 rounded-full border border-[var(--coral)]/30 bg-[var(--coral)]/10 px-3 py-1 text-xs font-medium text-[var(--coral)]">
              <ShieldAlert className="h-3.5 w-3.5" />
              <span>{dealbreakers.length} Dealbreaker Alert</span>
            </div>
          )}
        </div>
      </div>

      {/* Keyboard Hotkey Guidance Bar */}
      <div className="flex flex-wrap items-center justify-between gap-1.5 px-2 text-[11px] text-dim">
        <div className="flex items-center gap-3">
          <span className="flex items-center gap-1">
            <kbd className="rounded border border-line bg-white/[0.06] px-1.5 py-0.5 font-mono text-[10px] text-[var(--paper)]">←</kbd> Skip
          </span>
          <span className="flex items-center gap-1">
            <kbd className="rounded border border-line bg-white/[0.06] px-1.5 py-0.5 font-mono text-[10px] text-[var(--paper)]">→</kbd> Save Wishlist
          </span>
          <span className="flex items-center gap-1">
            <kbd className="rounded border border-line bg-white/[0.06] px-1.5 py-0.5 font-mono text-[10px] text-[var(--paper)]">↓</kbd> Details
          </span>
        </div>
        <button
          type="button"
          onClick={onToggleTab}
          className="flex items-center gap-1 hover:text-[var(--paper)] transition-colors cursor-pointer"
        >
          <kbd className="rounded border border-line bg-white/[0.06] px-1.5 py-0.5 font-mono text-[10px] text-[var(--paper)]">Space</kbd>
          <span>{viewTab === "summary" ? "Show Screenshot" : "Show Summary"}</span>
        </button>
      </div>
    </div>
  );
}
