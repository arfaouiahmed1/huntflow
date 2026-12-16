"use client";

import { useState } from "react";
import { BookOpen, GraduationCap } from "lucide-react";
import GuidePanel from "@/components/help/GuidePanel";
import FaqPanel from "@/components/help/FaqPanel";
import PageTabs from "@/components/ui/PageTabs";

export const HELP_TABS = [
  { id: "guide", label: "Guide & Demo", icon: GraduationCap },
  { id: "faq", label: "FAQ", icon: BookOpen },
] as const;

export type HelpTab = (typeof HELP_TABS)[number]["id"];

export function parseHelpTab(value: string | string[] | undefined): HelpTab {
  return value === "faq" ? "faq" : "guide";
}

export default function HelpView({ initialTab }: { initialTab?: string | string[] }) {
  const [tab, setTab] = useState<HelpTab>(() => parseHelpTab(initialTab));

  const select = (next: HelpTab) => {
    setTab(next);
    window.history.replaceState(null, "", next === "guide" ? "/guide" : `/guide?tab=${next}`);
  };

  return (
    <div className="mx-auto w-full max-w-5xl space-y-6">
      <div>
        <p className="mb-1 font-mono text-[10px] uppercase tracking-[0.3em] text-[var(--chartreuse)]">/guide</p>
        <h1 className="font-display text-2xl font-bold tracking-tight text-[var(--paper)]">Help</h1>
      </div>
      <PageTabs label="Help" tabs={HELP_TABS} value={tab} onChange={select} />
      {tab === "guide" ? <GuidePanel /> : <FaqPanel />}
    </div>
  );
}
