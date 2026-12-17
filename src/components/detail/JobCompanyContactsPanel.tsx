"use client";

import { useMemo } from "react";
import Link from "next/link";
import { Users, Mail, Link2, ArrowUpRight } from "lucide-react";
import { useApp } from "@/context/AppContext";
import { normalizeCompanyName } from "@/lib/companyNormalize";
import type { JobApplication } from "@/types";
import { cn } from "@/lib/utils";

interface JobCompanyContactsPanelProps {
  job: JobApplication;
  compact?: boolean;
}

export default function JobCompanyContactsPanel({ job, compact = false }: JobCompanyContactsPanelProps) {
  const { companies, contacts } = useApp();

  const company = useMemo(() => {
    if (job.companyId) {
      const byId = companies.find((c) => c.id === job.companyId);
      if (byId) return byId;
    }
    const norm = normalizeCompanyName(job.company || "");
    if (!norm) return null;
    return companies.find((c) => c.normalizedName === norm) ?? null;
  }, [companies, job.company, job.companyId]);

  const companyContacts = useMemo(() => {
    const targetCompanyId = company?.id ?? job.companyId;
    const norm = normalizeCompanyName(job.company || "");
    return contacts.filter((c) => {
      if (targetCompanyId && c.companyId === targetCompanyId) return true;
      if (!c.companyId && norm && normalizeCompanyName(c.company || "") === norm) return true;
      return false;
    });
  }, [company?.id, contacts, job.company, job.companyId]);

  const peopleHref = company
    ? `/network?tab=companies&company=${encodeURIComponent(company.id)}`
    : "/network";

  return (
    <section
      data-testid="job-company-contacts-panel"
      className={cn(
        "rounded-2xl border border-[var(--line)] bg-[var(--ink-card)]/60",
        compact ? "p-3.5" : "p-5"
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <Users className="h-4 w-4 shrink-0 text-[var(--chartreuse)]" />
          <h2 className="truncate font-display text-sm font-semibold text-[var(--paper)]">
            People at {company?.name || job.company || "this company"}
          </h2>
          {companyContacts.length > 0 && (
            <span className="rounded-full border border-[var(--chartreuse)]/35 bg-[var(--chartreuse)]/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-[var(--chartreuse)]">
              {companyContacts.length}
            </span>
          )}
        </div>
        <Link
          href={peopleHref}
          className="inline-flex shrink-0 items-center gap-1 text-[11px] font-semibold text-[var(--sky)] hover:underline"
        >
          People <ArrowUpRight className="h-3 w-3" />
        </Link>
      </div>

      {companyContacts.length > 0 ? (
        <ul className="mt-3 space-y-2">
          {companyContacts.map((c) => (
            <li
              key={c.id}
              className="rounded-xl border border-[var(--line)] bg-white/[0.02] px-3 py-2"
            >
              <div className="flex items-center justify-between gap-2">
                <p className="truncate text-xs font-semibold text-[var(--paper)]">{c.name}</p>
                <span className="shrink-0 rounded-full border border-[var(--line)] bg-white/[0.03] px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-wider text-dim">
                  {c.relationship.replace(/_/g, " ")}
                </span>
              </div>
              {c.role && <p className="mt-0.5 truncate text-[11px] text-dim">{c.role}</p>}
              {(c.email || c.linkedin) && (
                <div className="mt-1.5 flex flex-wrap items-center gap-2.5 text-[11px]">
                  {c.email && (
                    <a
                      href={`mailto:${c.email}`}
                      className="inline-flex items-center gap-1 truncate text-[var(--sky)] hover:underline"
                    >
                      <Mail className="h-3 w-3 shrink-0" /> {c.email}
                    </a>
                  )}
                  {c.linkedin && (
                    <a
                      href={/^https?:\/\//i.test(c.linkedin) ? c.linkedin : `https://${c.linkedin}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-[var(--sky)] hover:underline"
                    >
                      <Link2 className="h-3 w-3 shrink-0" /> LinkedIn
                    </a>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-3 text-[11px] text-dim">
          No contacts at {company?.name || job.company || "this company"} yet.{" "}
          <Link href="/network" className="font-semibold text-[var(--sky)] hover:underline">
            Add someone on People →
          </Link>
        </p>
      )}
    </section>
  );
}
