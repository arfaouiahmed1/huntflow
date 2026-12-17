"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { motion, AnimatePresence } from "framer-motion";
import {
  Building2,
  Plus,
  Search,
  Globe,
  MapPin,
  Briefcase,
  Users,
  GitMerge,
  Trash2,
  Mail,
  Link2,
  ExternalLink,
} from "lucide-react";
import { useApp } from "@/context/AppContext";
import type { Company, Contact, JobApplication } from "@/types";
import { normalizeCompanyName } from "@/lib/companyNormalize";
import { Button } from "@/components/ui/Button";
import Select from "@/components/ui/Select";
import Modal from "@/components/ui/Modal";
import StatusBadge from "@/components/ui/StatusBadge";
import { useToast } from "@/components/ui/Toaster";
import { palette, tint } from "@/lib/theme";

const AVATAR_TONES = [
  { bg: tint(palette.chartreuse, 0.14), fg: palette.chartreuse },
  { bg: tint(palette.sky, 0.14), fg: palette.sky },
  { bg: tint(palette.amber, 0.14), fg: palette.amber },
  { bg: tint(palette.coral, 0.14), fg: palette.coral },
  { bg: tint(palette.violet, 0.14), fg: palette.violet },
];

function toneFor(name: string) {
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) % 997;
  return AVATAR_TONES[h % AVATAR_TONES.length];
}

function initials(name: string) {
  return name
    .split(/\s+/)
    .map((p) => p[0])
    .filter(Boolean)
    .slice(0, 2)
    .join("")
    .toUpperCase();
}

function websiteHref(url: string): string {
  const trimmed = url.trim();
  if (!trimmed) return "";
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

interface CompanyDraft {
  name: string;
  website: string;
  location: string;
  notes: string;
}

const EMPTY_DRAFT: CompanyDraft = { name: "", website: "", location: "", notes: "" };

export default function CompaniesPanel({ initialCompanyId }: { initialCompanyId?: string }) {
  const {
    companies,
    applications,
    contacts,
    addCompany,
    updateCompany,
    deleteCompany,
    mergeCompanies,
  } = useApp();
  const { success, error } = useToast();

  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<"jobs" | "name" | "contacts" | "newest">("jobs");
  const [selectedId, setSelectedId] = useState<string | null>(() => initialCompanyId ?? null);
  const [editDraft, setEditDraft] = useState<CompanyDraft | null>(null);
  const [mergeTargetId, setMergeTargetId] = useState<string>("");
  const [merging, setMerging] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [newForm, setNewForm] = useState<CompanyDraft>(EMPTY_DRAFT);

  const jobsByCompany = useMemo(() => {
    const map = new Map<string, JobApplication[]>();
    for (const job of applications) {
      if (!job.companyId) continue;
      const list = map.get(job.companyId) ?? [];
      list.push(job);
      map.set(job.companyId, list);
    }
    return map;
  }, [applications]);

  const contactsByCompany = useMemo(() => {
    const map = new Map<string, Contact[]>();
    for (const c of contacts) {
      if (!c.companyId) continue;
      const list = map.get(c.companyId) ?? [];
      list.push(c);
      map.set(c.companyId, list);
    }
    return map;
  }, [contacts]);

  const selected = useMemo(
    () => (selectedId ? companies.find((c) => c.id === selectedId) ?? null : null),
    [companies, selectedId]
  );

  const activeDraft: CompanyDraft = editDraft ?? {
    name: selected?.name ?? "",
    website: selected?.website ?? "",
    location: selected?.location ?? "",
    notes: selected?.notes ?? "",
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return companies;
    return companies.filter((c) =>
      [c.name, c.location ?? "", c.website ?? "", c.notes ?? ""].join(" ").toLowerCase().includes(q)
    );
  }, [companies, query]);

  const sorted = useMemo(() => {
    const arr = [...filtered];
    arr.sort((a, b) => {
      if (sort === "name") return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
      if (sort === "contacts") {
        const diff = (contactsByCompany.get(b.id)?.length ?? 0) - (contactsByCompany.get(a.id)?.length ?? 0);
        return diff !== 0 ? diff : a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
      }
      if (sort === "newest") return (b.createdAt || "").localeCompare(a.createdAt || "");
      const diff = (jobsByCompany.get(b.id)?.length ?? 0) - (jobsByCompany.get(a.id)?.length ?? 0);
      return diff !== 0 ? diff : a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
    });
    return arr;
  }, [filtered, sort, jobsByCompany, contactsByCompany]);

  const linkedJobsTotal = useMemo(() => applications.filter((a) => Boolean(a.companyId)).length, [applications]);
  const linkedContactsTotal = useMemo(() => contacts.filter((c) => Boolean(c.companyId)).length, [contacts]);

  const openCompany = (company: Company) => {
    setSelectedId(company.id);
    setEditDraft({
      name: company.name,
      website: company.website ?? "",
      location: company.location ?? "",
      notes: company.notes ?? "",
    });
    setMergeTargetId("");
    setConfirmDelete(false);
  };

  const closeDetail = () => {
    setSelectedId(null);
    setEditDraft(null);
    setMergeTargetId("");
    setConfirmDelete(false);
  };

  const handleSaveDetails = () => {
    if (!selected) return;
    const trimmedName = activeDraft.name.trim();
    if (!trimmedName) {
      error("Company name is required.");
      return;
    }
    const nextNorm = normalizeCompanyName(trimmedName);
    const conflict = companies.find((c) => c.id !== selected.id && c.normalizedName === nextNorm);
    if (conflict) {
      error(`"${conflict.name}" already exists. Use Merge below to combine them.`);
      return;
    }
    updateCompany(selected.id, {
      name: trimmedName,
      website: activeDraft.website.trim(),
      location: activeDraft.location.trim(),
      notes: activeDraft.notes.trim(),
    });
    success(`Updated ${trimmedName}.`);
  };

  const handleMerge = async () => {
    if (!selected || !mergeTargetId) return;
    const target = companies.find((c) => c.id === mergeTargetId);
    if (!target) return;
    setMerging(true);
    try {
      const ok = await mergeCompanies(selected.id, target.id);
      if (ok) {
        success(`Merged "${selected.name}" into "${target.name}".`);
        setSelectedId(target.id);
        setEditDraft(null);
        setMergeTargetId("");
        setConfirmDelete(false);
      }
    } finally {
      setMerging(false);
    }
  };

  const handleDelete = () => {
    if (!selected) return;
    const name = selected.name;
    deleteCompany(selected.id);
    success(`Deleted "${name}". Linked jobs and contacts were kept.`);
    closeDetail();
  };

  const handleCreate = () => {
    const trimmed = newForm.name.trim();
    if (!trimmed) {
      error("Company name is required.");
      return;
    }
    const norm = normalizeCompanyName(trimmed);
    const existing = companies.find((c) => c.normalizedName === norm);
    if (existing) {
      error(`"${existing.name}" is already tracked.`);
      return;
    }
    addCompany({
      name: trimmed,
      website: newForm.website.trim(),
      location: newForm.location.trim(),
      notes: newForm.notes.trim(),
    });
    success(`Added ${trimmed}.`);
    setNewForm(EMPTY_DRAFT);
    setAddOpen(false);
  };

  const selectedJobs = selected ? jobsByCompany.get(selected.id) ?? [] : [];
  const selectedContacts = selected ? contactsByCompany.get(selected.id) ?? [] : [];
  const mergeTargets = selected ? companies.filter((c) => c.id !== selected.id) : [];
  const chosenMergeTarget = mergeTargets.find((c) => c.id === mergeTargetId) ?? null;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="font-display text-xl font-bold tracking-tight text-[var(--paper)]">Companies</h2>
          <p className="mt-1 text-sm text-dim">
            Shared company records linking your job applications and network contacts.
          </p>
        </div>
        <Button
          onClick={() => {
            setNewForm(EMPTY_DRAFT);
            setAddOpen(true);
          }}
        >
          <Plus className="h-4 w-4" /> Add Company
        </Button>
      </div>

      {/* Stats */}
      <div className="grid gap-4 md:grid-cols-3">
        {[
          { label: "Companies tracked", value: companies.length, icon: Building2, color: "var(--chartreuse)" },
          { label: "Linked applications", value: linkedJobsTotal, icon: Briefcase, color: "var(--sky)" },
          { label: "Linked contacts", value: linkedContactsTotal, icon: Users, color: "var(--amber)" },
        ].map(({ label, value, icon: Icon, color }) => (
          <div key={label} className="rounded-2xl border border-[var(--line)] bg-[var(--ink-card)]/70 p-5">
            <Icon className="h-5 w-5" style={{ color }} />
            <p className="mt-3 font-mono text-3xl font-bold tabular-nums" style={{ color }}>
              {String(value).padStart(2, "0")}
            </p>
            <p className="mt-1 text-xs text-dim">{label}</p>
          </div>
        ))}
      </div>

      {/* Search + sort */}
      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="relative flex-1">
          <Search className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-dim" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search companies by name, location, website, notes…"
            className="w-full rounded-xl border border-[var(--line)] bg-white/[0.03] py-2.5 pl-10 pr-4 text-sm text-[var(--paper)] placeholder:text-dim/60 focus:border-[var(--chartreuse)]/50 focus:outline-none focus:ring-2 focus:ring-[var(--chartreuse)]/20"
          />
        </div>
        <div className="sm:w-48">
          <Select
            value={sort}
            onChange={(v) => setSort(v)}
            className="w-full"
            options={[
              { value: "jobs", label: "Most jobs" },
              { value: "contacts", label: "Most contacts" },
              { value: "name", label: "Name A–Z" },
              { value: "newest", label: "Recently added" },
            ]}
          />
        </div>
      </div>

      {/* Company grid */}
      {sorted.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[var(--line)] p-12 text-center">
          <Building2 className="mx-auto h-8 w-8 text-dim" />
          <p className="mt-3 text-sm font-semibold text-[var(--paper)]">
            {companies.length === 0 ? "No companies yet" : "No companies match"}
          </p>
          <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-dim">
            {companies.length === 0
              ? "Companies are created automatically as you add jobs or contacts, or you can add one directly."
              : "Try a different search."}
          </p>
          {companies.length === 0 && (
            <Button
              className="mt-4"
              onClick={() => {
                setNewForm(EMPTY_DRAFT);
                setAddOpen(true);
              }}
            >
              <Plus className="h-4 w-4" /> Add your first company
            </Button>
          )}
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          <AnimatePresence>
            {sorted.map((company) => {
              const tone = toneFor(company.name);
              const jobCount = jobsByCompany.get(company.id)?.length ?? 0;
              const contactCount = contactsByCompany.get(company.id)?.length ?? 0;
              return (
                <motion.div
                  key={company.id}
                  layout
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.97 }}
                  onClick={() => openCompany(company)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      openCompany(company);
                    }
                  }}
                  className="group cursor-pointer rounded-2xl border border-[var(--line)] bg-[var(--ink-card)]/70 p-5 text-left transition-all hover:-translate-y-0.5 hover:border-[var(--chartreuse)]/30 hover:shadow-lg hover:shadow-black/20"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-3">
                      <div
                        className="grid h-11 w-11 shrink-0 place-items-center rounded-xl font-display text-sm font-bold"
                        style={{ background: tone.bg, color: tone.fg }}
                      >
                        {initials(company.name)}
                      </div>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-[var(--paper)] group-hover:text-[var(--chartreuse)]">
                          {company.name}
                        </p>
                        <p className="truncate text-xs text-dim">
                          {company.location || "No location set"}
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="mt-4 flex flex-wrap gap-2">
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--sky)]/25 bg-[var(--sky)]/10 px-2.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--sky)]">
                      <Briefcase className="h-3 w-3" /> {jobCount} {jobCount === 1 ? "job" : "jobs"}
                    </span>
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--amber)]/25 bg-[var(--amber)]/10 px-2.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--amber)]">
                      <Users className="h-3 w-3" /> {contactCount} {contactCount === 1 ? "contact" : "contacts"}
                    </span>
                  </div>

                  {company.website && (
                    <p className="mt-3 flex items-center gap-1.5 text-xs text-dim">
                      <Globe className="h-3.5 w-3.5 shrink-0" />
                      <a
                        href={websiteHref(company.website)}
                        target="_blank"
                        rel="noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        className="truncate text-[var(--sky)] hover:underline"
                      >
                        {company.website}
                      </a>
                    </p>
                  )}

                  {company.notes && (
                    <p className="mt-2 line-clamp-2 text-[11px] leading-relaxed text-dim">{company.notes}</p>
                  )}
                </motion.div>
              );
            })}
          </AnimatePresence>
        </div>
      )}

      {/* Company Detail Modal */}
      <Modal
        open={Boolean(selected)}
        onClose={closeDetail}
        title={
          selected ? (
            <div className="flex items-center gap-2">
              <Building2 className="h-4 w-4 text-[var(--chartreuse)]" />
              <span>{selected.name}</span>
            </div>
          ) : undefined
        }
        wide
      >
        {selected && (
          <div className="space-y-6">
            {/* Linked Jobs */}
            <section className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.16em] text-dim">
                  <Briefcase className="h-3.5 w-3.5 text-[var(--sky)]" /> Jobs ({selectedJobs.length})
                </h3>
              </div>
              {selectedJobs.length > 0 ? (
                <ul className="space-y-2">
                  {selectedJobs.map((job) => (
                    <li
                      key={job.id}
                      className="flex items-center justify-between gap-3 rounded-xl border border-[var(--line)] bg-white/[0.02] px-3.5 py-2.5"
                    >
                      <div className="min-w-0">
                        <Link
                          href={`/jobs/${job.id}`}
                          className="block truncate text-xs font-semibold text-[var(--paper)] hover:text-[var(--chartreuse)] hover:underline"
                        >
                          {job.title}
                        </Link>
                        {job.location && (
                          <p className="mt-0.5 flex items-center gap-1 truncate text-[11px] text-dim">
                            <MapPin className="h-3 w-3 shrink-0" /> {job.location}
                          </p>
                        )}
                      </div>
                      <StatusBadge status={job.status} size="sm" />
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="rounded-xl border border-dashed border-[var(--line)] p-3 text-center text-xs text-dim">
                  No jobs linked to this company yet.
                </p>
              )}
            </section>

            {/* Linked Contacts */}
            <section className="space-y-2.5">
              <h3 className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.16em] text-dim">
                <Users className="h-3.5 w-3.5 text-[var(--amber)]" /> Contacts ({selectedContacts.length})
              </h3>
              {selectedContacts.length > 0 ? (
                <ul className="space-y-2">
                  {selectedContacts.map((c) => (
                    <li
                      key={c.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--line)] bg-white/[0.02] px-3.5 py-2.5"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-[var(--paper)]">
                          {c.name}
                          {c.role && <span className="font-normal text-dim"> · {c.role}</span>}
                        </p>
                        <div className="mt-0.5 flex flex-wrap items-center gap-3 text-[11px] text-dim">
                          {c.email && (
                            <a
                              href={`mailto:${c.email}`}
                              className="inline-flex items-center gap-1 text-[var(--sky)] hover:underline"
                            >
                              <Mail className="h-3 w-3" /> {c.email}
                            </a>
                          )}
                          {c.linkedin && (
                            <a
                              href={websiteHref(c.linkedin)}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 text-[var(--sky)] hover:underline"
                            >
                              <Link2 className="h-3 w-3" /> LinkedIn <ExternalLink className="h-2.5 w-2.5" />
                            </a>
                          )}
                        </div>
                      </div>
                      <span className="rounded-full border border-[var(--line)] bg-white/[0.03] px-2 py-0.5 font-mono text-[9px] uppercase tracking-wider text-dim">
                        {c.relationship.replace(/_/g, " ")}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="rounded-xl border border-dashed border-[var(--line)] p-3 text-center text-xs text-dim">
                  No contacts linked to this company yet.
                </p>
              )}
            </section>

            {/* Edit details */}
            <section className="space-y-3 border-t border-[var(--line)] pt-5">
              <h3 className="text-[10px] font-bold uppercase tracking-[0.16em] text-dim">Company details</h3>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block sm:col-span-2">
                  <span className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.15em] text-dim">
                    Name
                  </span>
                  <input
                    value={activeDraft.name}
                    onChange={(e) => setEditDraft({ ...activeDraft, name: e.target.value })}
                    className="w-full rounded-lg border border-[var(--line)] bg-white/[0.03] px-3 py-2 text-sm text-[var(--paper)] focus:border-[var(--chartreuse)]/50 focus:outline-none"
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.15em] text-dim">
                    Website
                  </span>
                  <input
                    value={activeDraft.website}
                    onChange={(e) => setEditDraft({ ...activeDraft, website: e.target.value })}
                    placeholder="https://company.com"
                    className="w-full rounded-lg border border-[var(--line)] bg-white/[0.03] px-3 py-2 text-sm text-[var(--paper)] focus:border-[var(--chartreuse)]/50 focus:outline-none"
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.15em] text-dim">
                    Location
                  </span>
                  <input
                    value={activeDraft.location}
                    onChange={(e) => setEditDraft({ ...activeDraft, location: e.target.value })}
                    placeholder="Paris, France / Remote"
                    className="w-full rounded-lg border border-[var(--line)] bg-white/[0.03] px-3 py-2 text-sm text-[var(--paper)] focus:border-[var(--chartreuse)]/50 focus:outline-none"
                  />
                </label>
                <label className="block sm:col-span-2">
                  <span className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.15em] text-dim">
                    Notes
                  </span>
                  <textarea
                    rows={3}
                    value={activeDraft.notes}
                    onChange={(e) => setEditDraft({ ...activeDraft, notes: e.target.value })}
                    placeholder="Culture notes, hiring bar, interview process, tech stack…"
                    className="w-full resize-none rounded-lg border border-[var(--line)] bg-white/[0.03] px-3 py-2 text-sm text-[var(--paper)] focus:border-[var(--chartreuse)]/50 focus:outline-none"
                  />
                </label>
              </div>
              <div className="flex justify-end">
                <Button size="sm" onClick={handleSaveDetails}>
                  Save changes
                </Button>
              </div>
            </section>

            {/* Merge duplicate */}
            {mergeTargets.length > 0 && (
              <section className="space-y-3 rounded-xl border border-[var(--line)] bg-white/[0.02] p-4">
                <div className="flex items-center gap-2">
                  <GitMerge className="h-4 w-4 text-[var(--amber)]" />
                  <h3 className="text-xs font-semibold text-[var(--paper)]">Merge duplicate company</h3>
                </div>
                <p className="text-[11px] leading-relaxed text-dim">
                  Move all jobs and contacts from <span className="font-semibold text-[var(--paper)]">{selected.name}</span>{" "}
                  into another company and delete this duplicate record.
                </p>
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                  <div className="flex-1">
                    <Select
                      ariaLabel="Target company to merge into"
                      value={mergeTargetId}
                      onChange={setMergeTargetId}
                      placeholder="Select target company…"
                      className="w-full"
                      options={mergeTargets.map((c) => ({
                        value: c.id,
                        label: `${c.name} (${jobsByCompany.get(c.id)?.length ?? 0} jobs, ${contactsByCompany.get(c.id)?.length ?? 0} contacts)`,
                      }))}
                    />
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!chosenMergeTarget}
                    loading={merging}
                    onClick={handleMerge}
                  >
                    <GitMerge className="h-3.5 w-3.5" /> Merge into target
                  </Button>
                </div>
                {chosenMergeTarget && (
                  <p className="text-[11px] text-[var(--amber)]">
                    Will move {selectedJobs.length} {selectedJobs.length === 1 ? "job" : "jobs"} and{" "}
                    {selectedContacts.length} {selectedContacts.length === 1 ? "contact" : "contacts"} into{" "}
                    <span className="font-semibold">{chosenMergeTarget.name}</span> and remove{" "}
                    <span className="font-semibold">{selected.name}</span>.
                  </p>
                )}
              </section>
            )}

            {/* Footer actions */}
            <div className="flex items-center justify-between border-t border-[var(--line)] pt-4">
              {confirmDelete ? (
                <div className="flex items-center gap-2 text-xs">
                  <span className="text-dim">Delete company? Linked jobs & contacts stay intact.</span>
                  <Button variant="danger" size="sm" onClick={handleDelete}>
                    Yes, delete
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => setConfirmDelete(false)}>
                    Cancel
                  </Button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-semibold text-[var(--coral)] hover:opacity-80"
                >
                  <Trash2 className="h-3.5 w-3.5" /> Delete company
                </button>
              )}
              <Button variant="outline" size="sm" onClick={closeDetail}>
                Close
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Add Company Modal */}
      <Modal open={addOpen} onClose={() => setAddOpen(false)} title="New company">
        <div className="space-y-3">
          <label className="block">
            <span className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.15em] text-dim">Name *</span>
            <input
              value={newForm.name}
              onChange={(e) => setNewForm({ ...newForm, name: e.target.value })}
              placeholder="Acme"
              className="w-full rounded-lg border border-[var(--line)] bg-white/[0.03] px-3 py-2 text-sm text-[var(--paper)] focus:border-[var(--chartreuse)]/50 focus:outline-none"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.15em] text-dim">Website</span>
            <input
              value={newForm.website}
              onChange={(e) => setNewForm({ ...newForm, website: e.target.value })}
              placeholder="https://acme.com"
              className="w-full rounded-lg border border-[var(--line)] bg-white/[0.03] px-3 py-2 text-sm text-[var(--paper)] focus:border-[var(--chartreuse)]/50 focus:outline-none"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.15em] text-dim">Location</span>
            <input
              value={newForm.location}
              onChange={(e) => setNewForm({ ...newForm, location: e.target.value })}
              placeholder="Berlin, Germany"
              className="w-full rounded-lg border border-[var(--line)] bg-white/[0.03] px-3 py-2 text-sm text-[var(--paper)] focus:border-[var(--chartreuse)]/50 focus:outline-none"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.15em] text-dim">Notes</span>
            <textarea
              rows={3}
              value={newForm.notes}
              onChange={(e) => setNewForm({ ...newForm, notes: e.target.value })}
              placeholder="Why this company is interesting…"
              className="w-full resize-none rounded-lg border border-[var(--line)] bg-white/[0.03] px-3 py-2 text-sm text-[var(--paper)] focus:border-[var(--chartreuse)]/50 focus:outline-none"
            />
          </label>
        </div>
        <div className="mt-5 flex justify-end gap-2 border-t border-[var(--line)] pt-4">
          <Button variant="outline" onClick={() => setAddOpen(false)}>
            Cancel
          </Button>
          <Button onClick={handleCreate}>Add company</Button>
        </div>
      </Modal>
    </div>
  );
}
