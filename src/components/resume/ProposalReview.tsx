"use client";

import { useMemo } from "react";
import { Check, Undo2, X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/utils";
import ResumeDiff from "@/components/resume/ResumeDiff";
import { analyzeAts } from "@/lib/ats/analyze";
import { texToText } from "@/lib/pdf/sanitize";

export interface ProposalEvidence {
  docName: string;
  text: string;
}

export interface PendingProposal {
  before: string;
  after: string;
  reply: string;
  actionSummary: string;
  sources: ProposalEvidence[];
}

interface Props {
  proposal: PendingProposal;
  /** e.g. "Title Company description..." — used to show matched requirements. */
  jobText?: string;
  compileNote: string;
  appliedAfter: string | null;
  onAccept: () => void;
  onReject: () => void;
  onUndoApplied: () => void;
}

export default function ProposalReview({
  proposal,
  jobText,
  compileNote,
  appliedAfter,
  onAccept,
  onReject,
  onUndoApplied,
}: Props) {
  const matches = useMemo(() => {
    if (!jobText) return null;
    try {
      const report = analyzeAts(texToText(proposal.after), jobText);
      const matched = report.keywords.filter((k) => k.inResume);
      return { matched: matched.length, total: report.keywords.length, terms: matched.map((k) => k.term) };
    } catch {
      return null;
    }
  }, [proposal.after, jobText]);

  return (
    <div className="space-y-3">
      <div className="rounded-xl border border-[var(--chartreuse)]/30 bg-[var(--chartreuse)]/[0.06] p-3">
        <p className="text-xs font-bold text-[var(--paper)]">Proposed change — review before applying</p>
        <p className="mt-1 text-[11px] leading-relaxed text-dim">{proposal.actionSummary}</p>
        {proposal.sources.length > 0 && (
          <details className="mt-2 text-[11px]">
            <summary className="cursor-pointer font-semibold text-[var(--chartreuse)]">
              Evidence ({proposal.sources.length} vault passage{proposal.sources.length === 1 ? "" : "s"})
            </summary>
            <ul className="mt-1.5 space-y-1.5">
              {proposal.sources.map((s, i) => (
                <li key={i} className="rounded-lg border border-[var(--line)] bg-black/20 px-2 py-1.5">
                  <p className="font-mono text-[10px] font-bold text-[var(--paper)]">{s.docName}</p>
                  <p className="mt-0.5 leading-relaxed text-dim">{s.text}</p>
                </li>
              ))}
            </ul>
          </details>
        )}
        {matches && matches.total > 0 && (
          <p className="mt-2 font-mono text-[10px] text-dim">
            JD requirements matched: {matches.matched}/{matches.total}
            {matches.terms.length > 0 ? ` — ${matches.terms.slice(0, 6).join(", ")}` : ""}
          </p>
        )}
        <p className="mt-1 font-mono text-[10px] text-dim">{compileNote}</p>
        <div className="mt-2.5 flex flex-wrap gap-2">
          <Button size="sm" onClick={onAccept} className="min-h-[36px]">
            <Check className="h-3.5 w-3.5" /> Accept & compile
          </Button>
          <Button size="sm" variant="outline" onClick={onReject} className="min-h-[36px] border-[var(--line)]">
            <X className="h-3.5 w-3.5" /> Reject
          </Button>
          {appliedAfter === proposal.after && (
            <Button size="sm" variant="ghost" onClick={onUndoApplied} className="min-h-[36px] text-dim">
              <Undo2 className="h-3.5 w-3.5" /> Undo this change
            </Button>
          )}
        </div>
      </div>
      <ResumeDiff beforeTex={proposal.before} afterTex={proposal.after} className={cn("mt-1")} />
    </div>
  );
}
