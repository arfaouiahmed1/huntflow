"use client";
import Select from "@/components/ui/Select";

import { useEffect, useState } from "react";
import {
  Bookmark,
  Building,
  Loader2,
  MapPin,
  Sparkles,
  Zap,
  XCircle,
  Camera,
  CheckSquare,
  Square,
  Download,
  Search,
} from "lucide-react";
import { JobApplication } from "@/types";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/utils";
import { agentScreenshotUrl } from "@/lib/agentScreenshot";
import { displayJobCompany, displayJobTitle } from "@/lib/jobDisplay";
import { useToast } from "@/components/ui/Toaster";

interface JobMatrixViewProps {
  jobs: JobApplication[];
  onSave: (job: JobApplication) => void;
  /** Omit both auto-apply handlers to hide every agent-run button. */
  onAutoApply?: (job: JobApplication) => void;
  onTailor: (job: JobApplication) => void;
  onBatchSave: (jobs: JobApplication[]) => void;
  onBatchAutoApply?: (jobs: JobApplication[]) => Promise<void>;
  onBatchMatch: (jobs: JobApplication[]) => Promise<void>;
}

export function JobMatrixView({
  jobs,
  onSave,
  onAutoApply,
  onTailor,
  onBatchSave,
  onBatchAutoApply,
  onBatchMatch,
}: JobMatrixViewProps) {
  const { success } = useToast();
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [filterScore, setFilterScore] = useState<number>(0);
  const [filterDirectFitOnly, setFilterDirectFitOnly] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [batchBusy, setBatchBusy] = useState(false);
  const [activeJobId, setActiveJobId] = useState<string | null>(jobs[0]?.id || null);
  const [activeShot, setActiveShot] = useState<{ src: string; title: string; company: string } | null>(null);

  useEffect(() => {
    if (!activeShot) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setActiveShot(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [activeShot]);

  const filteredJobs = jobs.filter((j) => {
    if (filterDirectFitOnly && (j.matchScore ?? 0) < 75) return false;
    if (filterScore > 0 && (j.matchScore ?? 0) < filterScore) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      const title = displayJobTitle(j).toLowerCase();
      const company = displayJobCompany(j).toLowerCase();
      const location = (j.location || "").toLowerCase();
      if (!title.includes(q) && !company.includes(q) && !location.includes(q)) return false;
    }
    return true;
  });

  const inspectedJob = jobs.find((j) => j.id === activeJobId) || filteredJobs[0] || null;
  const visibleSelectedCount = filteredJobs.filter((j) => selectedIds.has(j.id)).length;
  const allSelected = filteredJobs.length > 0 && visibleSelectedCount === filteredJobs.length;

  const toggleSelectAll = () => {
    if (allSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(filteredJobs.map((j) => j.id)));
    }
  };

  const toggleSelect = (id: string, e?: React.MouseEvent) => {
    e?.stopPropagation();
    const next = new Set(selectedIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelectedIds(next);
  };

  // Batch actions operate only on currently visible (filtered) selected rows.
  const selectedJobs = filteredJobs.filter((j) => selectedIds.has(j.id));

  const handleBatchSave = () => {
    if (selectedJobs.length === 0) return;
    onBatchSave(selectedJobs);
    setSelectedIds(new Set());
    success(`Saved ${selectedJobs.length} jobs to Wishlist!`);
  };

  const handleBatchApply = async () => {
    if (selectedJobs.length === 0) return;
    setBatchBusy(true);
    try {
      await onBatchAutoApply?.(selectedJobs);
      setSelectedIds(new Set());
    } finally {
      setBatchBusy(false);
    }
  };

  const handleBatchMatch = async () => {
    if (selectedJobs.length === 0) return;
    setBatchBusy(true);
    try {
      await onBatchMatch(selectedJobs);
    } finally {
      setBatchBusy(false);
    }
  };

  const exportCsv = () => {
    const listToExport = selectedJobs.length > 0 ? selectedJobs : filteredJobs;
    if (listToExport.length === 0) return;

    const headers = ["Company", "Title", "Location", "Salary", "MatchScore", "Source", "URL", "Status"];
    const rows = listToExport.map((j) => [
      `"${(displayJobCompany(j) || "").replace(/"/g, '""')}"`,
      `"${(displayJobTitle(j) || "").replace(/"/g, '""')}"`,
      `"${(j.location || "").replace(/"/g, '""')}"`,
      `"${(j.salary || "").replace(/"/g, '""')}"`,
      j.matchScore || 0,
      `"${(j.source || "").replace(/"/g, '""')}"`,
      `"${(j.url || "").replace(/"/g, '""')}"`,
      `"${(j.status || "wishlist").replace(/"/g, '""')}"`,
    ]);

    const csvContent = "data:text/csv;charset=utf-8," + [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", `huntflow_jobs_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    success(`Exported ${listToExport.length} jobs to CSV!`);
  };

  return (
    <div className="space-y-4">
      {/* Action Toolbar & Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--line)] bg-[var(--ink-card)]/90 p-3.5 backdrop-blur-md">
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={toggleSelectAll}
            aria-pressed={allSelected}
            className="flex items-center gap-2 rounded-xl border border-[var(--line)] bg-[var(--ink-soft)] px-3 py-1.5 text-xs font-semibold text-[var(--paper)] hover:bg-white/[0.06] transition-colors cursor-pointer"
          >
            {allSelected ? (
              <CheckSquare className="h-4 w-4 text-[var(--chartreuse)]" />
            ) : (
              <Square className="h-4 w-4 text-dim" />
            )}
            {selectedJobs.length > 0 ? `${selectedJobs.length} Selected` : "Select All"}
          </button>

          {/* Search Input */}
          <div className="relative flex items-center">
            <Search className="absolute left-2.5 h-3.5 w-3.5 text-dim" />
            <input
              type="text"
              aria-label="Filter matrix jobs"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search role, company..."
              className="rounded-xl border border-[var(--line)] bg-[var(--ink-soft)] pl-8 pr-3 py-1.5 text-xs text-[var(--paper)] outline-none focus:border-[var(--chartreuse)] placeholder:text-dim w-44 sm:w-56"
            />
          </div>

          {/* Direct Fit Filter Toggle */}
          <button
            type="button"
            aria-pressed={filterDirectFitOnly}
            onClick={() => setFilterDirectFitOnly(!filterDirectFitOnly)}
            className={cn(
              "flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer",
              filterDirectFitOnly
                ? "border-[var(--chartreuse)]/50 bg-[var(--chartreuse)]/15 text-[var(--chartreuse)]"
                : "border-[var(--line)] text-dim hover:text-[var(--paper)]"
            )}
          >
            <Sparkles className="h-3.5 w-3.5" />
            Direct Fit (≥75%)
          </button>

          {/* Min Score Filter */}
          <div className="flex items-center gap-1.5 text-xs text-dim">
            <Select
              value={String(filterScore) as "0" | "60" | "70" | "80" | "90"}
              onChange={(v) => setFilterScore(Number(v))}
              options={[
                { value: "0", label: "All Match Scores" },
                { value: "60", label: "≥ 60% Match" },
                { value: "70", label: "≥ 70% Match" },
                { value: "80", label: "≥ 80% Match" },
                { value: "90", label: "≥ 90% Match" },
              ]}
              ariaLabel="Min Match Score"
              className="w-36"
            />
          </div>
        </div>

        {/* Batch Operations & CSV Export */}
        <div className="flex items-center gap-2">
          {selectedJobs.length > 0 && (
            <>
              <Button
                size="sm"
                variant="outline"
                onClick={handleBatchSave}
                className="border-[var(--sky)]/40 text-[var(--sky)] hover:bg-[var(--sky)]/10"
              >
                <Bookmark className="h-3.5 w-3.5" /> Save ({selectedJobs.length})
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={handleBatchMatch}
                disabled={batchBusy}
                className="border-[var(--violet)]/40 text-[var(--violet)] hover:bg-[var(--violet)]/10"
              >
                <Sparkles className="h-3.5 w-3.5" /> Re-Match
              </Button>
              {onBatchAutoApply && (
                <Button
                  size="sm"
                  onClick={handleBatchApply}
                  disabled={batchBusy}
                  className="bg-[var(--chartreuse)] text-[var(--ink)] hover:bg-[var(--chartreuse-bright)]"
                >
                  {batchBusy ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Zap className="h-3.5 w-3.5" />
                  )}
                  Run Agents ({selectedJobs.length})
                </Button>
              )}
            </>
          )}

          <Button
            size="sm"
            variant="outline"
            onClick={exportCsv}
            className="border-[var(--line)] bg-white/[0.03] hover:bg-white/[0.06] text-xs"
          >
            <Download className="h-3.5 w-3.5" /> Export CSV
          </Button>
        </div>
      </div>

      {/* Full-Width Split Grid (Left: High-Density Table; Right: Sticky Live Inspection) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* LEFT COLUMN: High-Density Table */}
        <div className={cn("space-y-2.5", inspectedJob ? "lg:col-span-8" : "lg:col-span-12")}>
          <div className="rounded-2xl border border-[var(--line)] bg-[var(--ink-card)]/95 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[var(--line)] bg-white/[0.02] text-[11px] font-bold uppercase tracking-wider text-dim">
                  <tr>
                    <th className="px-3 py-3 w-10 text-center">
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={allSelected}
                        aria-label={allSelected ? "Deselect all visible jobs" : "Select all visible jobs"}
                        onClick={toggleSelectAll}
                        className="cursor-pointer"
                      >
                        {allSelected ? <CheckSquare className="h-3.5 w-3.5 text-[var(--chartreuse)]" /> : <Square className="h-3.5 w-3.5" />}
                      </button>
                    </th>
                    <th className="px-3 py-3">Role &amp; Company</th>
                    <th className="px-3 py-3">Location</th>
                    <th className="px-3 py-3">Salary</th>
                    <th className="px-3 py-3 text-center">Match</th>
                    <th className="px-3 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--line)]/60">
                  {filteredJobs.map((job) => {
                    const isSelected = selectedIds.has(job.id);
                    const isActive = inspectedJob?.id === job.id;
                    const hasScore = typeof job.matchScore === "number";
                    const isDirectFit = hasScore && job.matchScore! >= 75;
                    const hasEstimate = typeof job.salaryIntel?.estimateLow === "number" && typeof job.salaryIntel?.estimateHigh === "number";
                    const salaryText = job.salary
                      ? job.salary
                      : job.salaryIntel?.disclosedRange
                      ? job.salaryIntel.disclosedRange
                      : hasEstimate
                      ? `Est. ${job.salaryIntel!.estimateLow.toLocaleString()}–${job.salaryIntel!.estimateHigh.toLocaleString()}`
                      : "Not disclosed";
                    const isDisclosedSalary = Boolean(job.salary || job.salaryIntel?.disclosedRange);
                    const shotSrc = agentScreenshotUrl(job.screenshotUrl, job.cloudinaryUrl);

                    return (
                      <tr
                        key={job.id}
                        tabIndex={0}
                        onClick={() => setActiveJobId(job.id)}
                        onKeyDown={(e) => {
                          if (e.target !== e.currentTarget) return;
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            setActiveJobId(job.id);
                          }
                        }}
                        className={cn(
                          "group transition-colors cursor-pointer focus-visible:bg-[var(--chartreuse)]/5",
                          isActive
                            ? "bg-[var(--chartreuse)]/5 text-[var(--paper)]"
                            : isSelected
                            ? "bg-white/[0.04]"
                            : "hover:bg-white/[0.02]"
                        )}
                      >
                        <td className="px-3 py-3 text-center" onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            role="checkbox"
                            aria-checked={isSelected}
                            aria-label={`Select ${displayJobTitle(job)} at ${displayJobCompany(job)}`}
                            onClick={(e) => toggleSelect(job.id, e)}
                            className="cursor-pointer"
                          >
                            {isSelected ? (
                              <CheckSquare className="h-3.5 w-3.5 text-[var(--chartreuse)]" />
                            ) : (
                              <Square className="h-3.5 w-3.5 text-dim group-hover:text-[var(--paper)]" />
                            )}
                          </button>
                        </td>

                        <td className="px-3 py-3">
                          <div className="font-bold text-[var(--paper)] group-hover:text-[var(--chartreuse)] transition-colors">
                            {displayJobTitle(job)}
                          </div>
                          <div className="flex items-center gap-2 text-[11px] text-dim">
                            <span className="flex items-center gap-1 font-medium text-[var(--paper)]/85">
                              <Building className="h-3 w-3 text-dim" /> {displayJobCompany(job)}
                            </span>
                            {job.source && (
                              <span className="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-[10px]">
                                {job.source}
                              </span>
                            )}
                          </div>
                        </td>

                        <td className="px-3 py-3 text-dim whitespace-nowrap">
                          <div className="flex items-center gap-1">
                            <MapPin className="h-3 w-3 text-dim" />
                            <span>{job.location || "Not specified"}</span>
                          </div>
                        </td>

                        <td className="px-3 py-3 whitespace-nowrap">
                          <span
                            className={cn(
                              "font-mono text-[11px]",
                              isDisclosedSalary ? "text-[var(--sky)]" : hasEstimate ? "text-[var(--amber)]" : "text-dim"
                            )}
                          >
                            {salaryText}
                          </span>
                        </td>

                        <td className="px-3 py-3 text-center whitespace-nowrap">
                          <span
                            className={cn(
                              "rounded-full px-2 py-0.5 text-[11px] font-bold border",
                              !hasScore
                                ? "border-[var(--line)] bg-white/[0.03] text-dim"
                                : isDirectFit
                                ? "border-[var(--chartreuse)]/40 bg-[var(--chartreuse)]/10 text-[var(--chartreuse)]"
                                : "border-[var(--violet)]/40 bg-[var(--violet)]/10 text-[var(--violet)]"
                            )}
                          >
                            {hasScore ? `${job.matchScore}%` : "Not scored"}
                          </span>
                        </td>

                        <td className="px-3 py-3 text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                          <div className="flex items-center justify-end gap-1.5">
                            {shotSrc && (
                              <button
                                type="button"
                                onClick={() =>
                                  setActiveShot({
                                    src: shotSrc,
                                    title: job.title,
                                    company: job.company,
                                  })
                                }
                                className="p-1 rounded text-dim hover:text-[var(--sky)] cursor-pointer"
                                aria-label={`View screenshot for ${displayJobTitle(job)}`}
                                title="Visual Proof"
                              >
                                <Camera className="h-3.5 w-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => onSave(job)}
                              className="p-1 rounded text-dim hover:text-[var(--sky)] cursor-pointer"
                              aria-label={`Save ${displayJobTitle(job)} to Wishlist`}
                              title="Save to Wishlist"
                            >
                              <Bookmark className="h-3.5 w-3.5" />
                            </button>
                            {onAutoApply && (
                              <button
                                type="button"
                                onClick={() => onAutoApply(job)}
                                className="p-1 rounded text-dim hover:text-[var(--chartreuse)] cursor-pointer"
                                aria-label={`Run supervised agent for ${displayJobTitle(job)}`}
                                title="Run Agent"
                              >
                                <Zap className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {/* RIGHT COLUMN: Sticky Live Inspection Panel */}
        {inspectedJob && (
          <div className="lg:col-span-4 space-y-3 sticky top-4 self-start">
            <div className="rounded-2xl border border-[var(--line)] bg-[var(--ink-card)]/95 p-5 shadow-xl backdrop-blur space-y-4">
              <div className="flex items-center justify-between border-b border-[var(--line)] pb-3">
                <span className="text-[11px] font-bold uppercase tracking-wider text-dim">
                  Live Role Inspection
                </span>
                <span
                  className={cn(
                    "rounded-full px-2.5 py-0.5 text-[11px] font-bold border",
                    typeof inspectedJob.matchScore !== "number"
                      ? "border-[var(--line)] bg-white/[0.03] text-dim"
                      : inspectedJob.matchScore >= 75
                      ? "border-[var(--chartreuse)]/40 bg-[var(--chartreuse)]/10 text-[var(--chartreuse)]"
                      : "border-[var(--violet)]/40 bg-[var(--violet)]/10 text-[var(--violet)]"
                  )}
                >
                  {typeof inspectedJob.matchScore === "number" ? `${inspectedJob.matchScore}% Match` : "Not scored"}
                </span>
              </div>

              <div>
                <h3 className="text-base font-bold text-[var(--paper)]">
                  {displayJobTitle(inspectedJob)}
                </h3>
                <p className="text-xs text-dim flex items-center gap-1.5 mt-1">
                  <Building className="h-3.5 w-3.5 text-[var(--chartreuse)]" /> {displayJobCompany(inspectedJob)} · {inspectedJob.location || "Not specified"}
                </p>
              </div>

              {/* Description Snippet */}
              <div className="rounded-xl border border-[var(--line)] bg-[var(--ink-soft)] p-3 space-y-1">
                <span className="text-[11px] font-bold uppercase tracking-wider text-dim">Highlights</span>
                <p className="text-xs text-[var(--paper)]/85 leading-relaxed line-clamp-4">
                  {inspectedJob.jobDescription || "No full job description extracted."}
                </p>
              </div>

              {/* Skills Tags */}
              {inspectedJob.skillsGap?.matchingSkills && inspectedJob.skillsGap.matchingSkills.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {inspectedJob.skillsGap.matchingSkills.map((t: string) => (
                    <span key={t} className="rounded-md border border-[var(--line)] bg-white/[0.03] px-2 py-0.5 text-[11px] text-dim">
                      {t}
                    </span>
                  ))}
                </div>
              )}
              {/* Action Buttons */}
              <div className="pt-2 border-t border-[var(--line)] flex flex-col gap-2">
                {onAutoApply && (
                  <Button
                    size="sm"
                    onClick={() => onAutoApply(inspectedJob)}
                    className="w-full justify-center bg-[var(--chartreuse)] text-[var(--ink)] hover:bg-[var(--chartreuse-bright)] shadow-md"
                  >
                    <Zap className="h-3.5 w-3.5" /> Run Supervised Agent
                  </Button>
                )}
                <div className="grid grid-cols-2 gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => onSave(inspectedJob)}
                    className="justify-center border-[var(--sky)]/40 text-[var(--sky)] hover:bg-[var(--sky)]/10"
                  >
                    <Bookmark className="h-3.5 w-3.5" /> Save Role
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => onTailor(inspectedJob)}
                    className="justify-center border-[var(--violet)]/40 text-[var(--violet)] hover:bg-[var(--violet)]/10"
                  >
                    <Sparkles className="h-3.5 w-3.5" /> Tailor CV
                  </Button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Lightbox for Screenshot Zoom */}
      {activeShot && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Screenshot proof for ${activeShot.company} — ${activeShot.title}`}
          onClick={() => setActiveShot(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 p-4 backdrop-blur-md"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative max-h-[90vh] max-w-5xl overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--ink-card)] p-3"
          >
            <div className="flex items-center justify-between border-b border-[var(--line)] pb-2 mb-2 text-xs">
              <span className="flex items-center gap-1.5 font-bold text-[var(--paper)]">
                <Camera className="h-3.5 w-3.5 text-[var(--chartreuse)]" /> {activeShot.company} — {activeShot.title}
              </span>
              <button
                type="button"
                aria-label="Close screenshot preview"
                onClick={() => setActiveShot(null)}
                className="rounded-lg p-1 text-dim hover:bg-white/10 hover:text-[var(--paper)] cursor-pointer"
              >
                <XCircle className="h-5 w-5" />
              </button>
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={activeShot.src} alt="Snapshot Proof" className="max-h-[80vh] w-auto rounded-lg object-contain" />
          </div>
        </div>
      )}
    </div>
  );
}
