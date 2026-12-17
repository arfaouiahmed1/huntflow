"use client";

import { useState } from "react";
import { Building2, Mail, Users } from "lucide-react";
import ContactsPanel from "@/components/people/ContactsPanel";
import CompaniesPanel from "@/components/people/CompaniesPanel";
import OutreachPanel from "@/components/people/OutreachPanel";
import PageTabs from "@/components/ui/PageTabs";

export const PEOPLE_TABS = [
  { id: "contacts", label: "Contacts", icon: Users },
  { id: "companies", label: "Companies", icon: Building2 },
  { id: "outreach", label: "Outreach", icon: Mail },
] as const;

export type PeopleTab = (typeof PEOPLE_TABS)[number]["id"];

export function parsePeopleTab(value: string | string[] | undefined): PeopleTab {
  if (value === "outreach" || value === "companies") return value;
  return "contacts";
}

export default function PeopleView({
  initialTab,
  initialCompanyId,
}: {
  initialTab?: string | string[];
  initialCompanyId?: string;
}) {
  const [tab, setTab] = useState<PeopleTab>(() => parsePeopleTab(initialTab));

  const select = (next: PeopleTab) => {
    setTab(next);
    window.history.replaceState(null, "", next === "contacts" ? "/network" : `/network?tab=${next}`);
  };

  return (
    <div className="space-y-6">
      <div>
        <p className="mb-1 font-mono text-[10px] uppercase tracking-[0.3em] text-[var(--chartreuse)]">/network</p>
        <h1 className="font-display text-2xl font-bold tracking-tight text-[var(--paper)]">People</h1>
        <p className="mt-1 text-sm text-dim">Everyone who can open a door, the companies they belong to, and every email that moves your pipeline.</p>
      </div>
      <PageTabs label="People" tabs={PEOPLE_TABS} value={tab} onChange={select} />
      {tab === "contacts" ? (
        <ContactsPanel />
      ) : tab === "companies" ? (
        <CompaniesPanel initialCompanyId={initialCompanyId} />
      ) : (
        <OutreachPanel />
      )}
    </div>
  );
}
