"use client";

import { useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  X,
  Award,
  ShieldAlert,
  Sparkles,
  CheckCircle2,
  FileText,
  ArrowRight,
  Building2,
  ExternalLink,
  Newspaper,
} from "lucide-react";
import { JobApplication, EmployerReview } from "@/types";
import { Button } from "@/components/ui/Button";

interface EmployerReviewModalProps {
  open: boolean;
  job: JobApplication | null;
  review: EmployerReview | null;
  onClose: () => void;
  onTailor: (job: JobApplication) => void;
}

export function EmployerReviewModal({ open, job, review, onClose, onTailor }: EmployerReviewModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const research = review?.companyIntel?.research;

  const scoreColor =
    !review
      ? "text-dim border-[var(--line)] bg-white/[0.03]"
      : review.acceptanceProbability >= 80
      ? "text-[var(--chartreuse)] border-[var(--chartreuse)]/30 bg-[var(--chartreuse)]/10"
      : review.acceptanceProbability >= 55
      ? "text-[var(--amber)] border-[var(--amber)]/30 bg-[var(--amber)]/10"
      : "text-[var(--coral)] border-[var(--coral)]/30 bg-[var(--coral)]/10";

  return (
    <AnimatePresence>
      {open && job && review && (
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Employer review for ${job.title} at ${job.company}`}
        onClick={onClose}
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4"
      >
        <motion.div
          onClick={(e) => e.stopPropagation()}
          initial={{ scale: 0.95, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          exit={{ scale: 0.95, opacity: 0 }}
          className="relative w-full max-w-3xl overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--ink-card)] p-6 shadow-2xl"
        >
          {/* Header */}
          <div className="flex items-start justify-between border-b border-[var(--line)] pb-4">
            <div>
              <div className="flex items-center gap-2 text-xs font-semibold text-dim uppercase tracking-wider">
                <FileText className="h-3.5 w-3.5 text-[var(--chartreuse)]" /> Evidence-backed employer lens
              </div>
              <h2 className="text-xl font-bold text-[var(--paper)] mt-1">
                {job.title} <span className="text-dim font-normal">at {job.company}</span>
              </h2>
            </div>
            <button
              type="button"
              aria-label="Close employer review"
              onClick={onClose}
              className="cursor-pointer rounded-lg p-1.5 text-dim hover:bg-white/10 hover:text-[var(--paper)] transition-colors"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          {/* Scores Overview */}
          <div className="my-6 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className={`flex flex-col items-center justify-center rounded-xl border p-4 text-center ${scoreColor}`}>
              <span className="text-4xl font-extrabold tracking-tight">{review.acceptanceProbability}%</span>
              <span className="text-xs font-medium uppercase tracking-wider mt-1 opacity-90">
                Estimated callback fit
              </span>
              <span className="mt-2 rounded-full bg-[var(--ink-soft)] px-2.5 py-0.5 text-[11px] font-semibold">
                Verdict: {review.verdict.replace("_", " ").toUpperCase()}
              </span>
            </div>

            <div className="flex flex-col items-center justify-center rounded-xl border border-[var(--sky)]/30 bg-[var(--sky)]/10 p-4 text-center text-[var(--sky)]">
              <span className="text-4xl font-extrabold tracking-tight">{review.atsPassScore}%</span>
              <span className="text-xs font-medium uppercase tracking-wider mt-1 opacity-90">
                ATS Screen Pass Score
              </span>
              <span className="mt-2 text-[11px] opacity-85">Keyword &amp; Format Match</span>
            </div>
          </div>

          {/* Review and research evidence */}
          <div className="space-y-4 max-h-[50vh] overflow-y-auto pr-1">
            <div className="rounded-xl border border-[var(--sky)]/20 bg-[var(--sky)]/[0.04] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-[var(--sky)]">
                  <Building2 className="h-4 w-4" /> Verified company context
                </h4>
                <span className="rounded-full border border-[var(--line)] px-2 py-0.5 font-mono text-[9px] uppercase text-dim">
                  {research ? `${research.sources.length} sources · ${research.news.length} news` : "No sources captured"}
                </span>
              </div>
              {research?.summary ? (
                <p className="mt-2 text-xs leading-relaxed text-[var(--paper)]/85">{research.summary}</p>
              ) : (
                <p className="mt-2 text-xs leading-relaxed text-dim">
                  No verified company overview is stored for this role. Company claims are intentionally withheld.
                </p>
              )}

              {research && research.facts.length > 0 && (
                <div className="mt-3 grid gap-2 sm:grid-cols-2">
                  {research.facts
                    .filter((fact) => fact.label !== "Company overview")
                    .map((fact) => (
                      <div key={`${fact.label}:${fact.value}`} className="rounded-lg border border-white/5 bg-black/20 p-2.5">
                        <p className="text-[9px] font-bold uppercase tracking-[0.14em] text-dim">{fact.label}</p>
                        <p className="mt-1 text-[11px] leading-relaxed text-[var(--paper)]">{fact.value}</p>
                        <p className="mt-1 font-mono text-[8px] uppercase text-[var(--sky)]/80">
                          {fact.confidence === "verified" ? "External source" : "Job-posting signal"} · {fact.sourceIds.join(", ")}
                        </p>
                      </div>
                    ))}
                </div>
              )}

              {research && research.news.length > 0 && (
                <div className="mt-3 border-t border-white/5 pt-3">
                  <p className="mb-2 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.14em] text-dim">
                    <Newspaper className="h-3.5 w-3.5" /> Recent coverage
                  </p>
                  <div className="space-y-1.5">
                    {research.news.slice(0, 4).map((item) => (
                      <a
                        key={item.url}
                        href={item.url}
                        target="_blank"
                        rel="noreferrer"
                        className="flex items-start justify-between gap-3 rounded-lg border border-white/5 bg-black/20 p-2.5 text-[11px] text-[var(--paper)] transition-colors hover:border-[var(--sky)]/30"
                      >
                        <span>
                          <span className="block leading-relaxed">{item.title}</span>
                          <span className="mt-0.5 block text-[9px] text-dim">
                            {item.publisher}{item.publishedAt ? ` · ${new Date(item.publishedAt).toLocaleDateString()}` : ""}
                          </span>
                        </span>
                        <ExternalLink className="mt-0.5 h-3 w-3 shrink-0 text-[var(--sky)]" />
                      </a>
                    ))}
                  </div>
                </div>
              )}

              {research && research.sources.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {research.sources.slice(0, 8).map((source) => (
                    <a
                      key={source.id}
                      href={source.url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 rounded-full border border-[var(--line)] bg-black/20 px-2 py-1 font-mono text-[8px] text-dim hover:text-[var(--paper)]"
                    >
                      [{source.id}] {source.publisher} <ExternalLink className="h-2.5 w-2.5" />
                    </a>
                  ))}
                </div>
              )}
            </div>

            {/* Strengths */}
            <div>
              <h4 className="flex items-center gap-2 text-xs font-bold text-emerald-400 uppercase tracking-wide mb-2">
                <Award className="h-4 w-4" /> Recruiter Highlights & Strengths
              </h4>
              <ul className="space-y-1.5 text-sm text-[var(--paper)]/90">
                {review.strengths.map((s, i) => (
                  <li key={i} className="flex items-start gap-2 rounded-lg bg-white/5 p-2 text-xs">
                    <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0 mt-0.5" />
                    <span>{s}</span>
                  </li>
                ))}
              </ul>
            </div>

            {/* Risk Factors */}
            <div>
              <h4 className="flex items-center gap-2 text-xs font-bold text-amber-400 uppercase tracking-wide mb-2">
                <ShieldAlert className="h-4 w-4" /> ATS Red Flags & Risk Factors
              </h4>
              <ul className="space-y-1.5 text-sm text-[var(--paper)]/90">
                {review.riskFactors.map((r, i) => (
                  <li key={i} className="flex items-start gap-2 rounded-lg bg-white/5 p-2 text-xs">
                    <span className="text-amber-400 font-bold shrink-0">!</span>
                    <span>{r}</span>
                  </li>
                ))}
              </ul>
            </div>

            {/* Actionable Fixes */}
            <div>
              <h4 className="flex items-center gap-2 text-xs font-bold text-[var(--violet)] uppercase tracking-wide mb-2">
                <Sparkles className="h-4 w-4" /> Step-by-step document fixes
              </h4>
              <ul className="space-y-1.5 text-sm text-[var(--paper)]/90">
                {review.actionableFixes.map((fix, i) => (
                  <li key={i} className="flex items-start gap-2 rounded-lg bg-[var(--violet)]/10 border border-[var(--violet)]/25 p-2 text-xs text-[var(--paper)]">
                    <ArrowRight className="h-4 w-4 text-[var(--violet)] shrink-0 mt-0.5" />
                    <span>{fix}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          {/* Footer Actions */}
          <div className="mt-6 flex items-center justify-between border-t border-[var(--line)] pt-4">
            <Button variant="ghost" onClick={onClose}>
              Close
            </Button>
            <Button
              onClick={() => {
                onClose();
                onTailor(job);
              }}
              className="flex items-center gap-2 bg-[var(--chartreuse)] text-[var(--ink)] hover:bg-[var(--chartreuse-bright)]"
            >
              <Sparkles className="h-4 w-4" /> Open Document Studio
            </Button>
          </div>
        </motion.div>
      </div>
      )}
    </AnimatePresence>
  );
}
