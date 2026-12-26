"use client";

import { useState } from "react";
import { AlertTriangle, CheckCircle2, FileWarning, ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/Button";
import type { ContractScanReport } from "@/lib/agents/contractScanner";
import { cn } from "@/lib/utils";

interface OfferContractPanelProps {
  company: string;
  title: string;
}

export default function OfferContractPanel({ company, title }: OfferContractPanelProps) {
  const [contractText, setContractText] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [report, setReport] = useState<ContractScanReport | null>(null);

  const runScan = async () => {
    setError("");
    if (contractText.trim().length < 20) {
      setError("Paste at least 20 characters from the offer letter or contract.");
      return;
    }
    setLoading(true);
    try {
      const res = await fetch("/api/contract/review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contractText, companyName: company, roleTitle: title }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        success?: boolean;
        report?: ContractScanReport;
        error?: string;
      };
      if (!res.ok || !data.success || !data.report) {
        throw new Error(data.error || `Contract review failed (${res.status})`);
      }
      setReport(data.report);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Contract review failed.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <section
      data-testid="offer-contract-panel"
      className="rounded-2xl border border-[var(--line)] bg-[var(--ink-card)]/60 p-5 space-y-4"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 font-display text-sm font-semibold text-[var(--paper)]">
            <FileWarning className="h-4 w-4 text-[var(--amber)]" /> Offer &amp; Contract Review
          </h3>
          <p className="mt-1 text-xs text-dim">
            Paste offer clauses to flag IP overreach, non-competes, equity exercise traps, or bonus clawbacks.
          </p>
        </div>
      </div>

      <label className="block">
        <span className="mb-1.5 block text-[11px] font-semibold text-dim">Contract or offer text</span>
        <textarea
          rows={5}
          value={contractText}
          onChange={(e) => setContractText(e.target.value)}
          placeholder="Paste relevant clauses from the offer letter or employment agreement…"
          className="w-full resize-y rounded-xl border border-line bg-[var(--ink-soft)] px-3 py-2.5 text-xs leading-relaxed text-[var(--paper)] outline-none placeholder:text-dim focus:border-[var(--chartreuse)]"
        />
      </label>

      {error && <p className="text-xs font-medium text-[var(--coral)]">{error}</p>}

      <div className="flex items-center justify-end">
        <Button size="sm" onClick={runScan} loading={loading}>
          <ShieldAlert className="h-3.5 w-3.5" /> Scan clauses
        </Button>
      </div>

      {report && (
        <div className="space-y-3 border-t border-[var(--line)] pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[var(--paper)]">{report.summary}</span>
            <span
              className={cn(
                "rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-bold uppercase",
                report.riskLevel === "low"
                  ? "border-[var(--chartreuse)]/35 bg-[var(--chartreuse)]/10 text-[var(--chartreuse)]"
                  : report.riskLevel === "medium"
                  ? "border-[var(--amber)]/35 bg-[var(--amber)]/10 text-[var(--amber)]"
                  : "border-[var(--coral)]/35 bg-[var(--coral)]/10 text-[var(--coral)]"
              )}
            >
              Risk {report.overallRiskScore}/100 · {report.riskLevel}
            </span>
          </div>

          {report.findings.length === 0 ? (
            <p className="flex items-center gap-2 text-xs text-[var(--chartreuse)]">
              <CheckCircle2 className="h-4 w-4" /> No matching high-risk clause patterns found.
            </p>
          ) : (
            <ul className="space-y-2">
              {report.findings.map((finding) => (
                <li key={finding.id} className="rounded-xl border border-[var(--line)] bg-[var(--ink-soft)] p-3 text-xs space-y-1.5">
                  <div className="flex items-center gap-2 font-semibold text-[var(--paper)]">
                    <AlertTriangle className="h-3.5 w-3.5 text-[var(--amber)]" />
                    <span>{finding.title}</span>
                  </div>
                  {finding.extractedSnippet && (
                    <blockquote className="border-l-2 border-[var(--amber)]/50 pl-2.5 font-mono text-[11px] text-dim">
                      “{finding.extractedSnippet}”
                    </blockquote>
                  )}
                  <p className="text-dim">{finding.explanation}</p>
                  <p className="text-[var(--paper)]">
                    <span className="font-semibold">Suggested ask:</span> {finding.suggestedCounterClause}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
