"use client";

import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

interface PageTabsProps<T extends string> {
  label: string;
  tabs: readonly { id: T; label: string; icon: LucideIcon }[];
  value: T;
  onChange: (id: T) => void;
}

export default function PageTabs<T extends string>({ label, tabs, value, onChange }: PageTabsProps<T>) {
  return (
    <div role="tablist" aria-label={label} className="flex gap-1 overflow-x-auto border-b border-[var(--line)]">
      {tabs.map(({ id, label: text, icon: Icon }) => (
        <button
          key={id}
          type="button"
          role="tab"
          aria-selected={value === id}
          onClick={() => onChange(id)}
          className={cn(
            "-mb-px inline-flex shrink-0 items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-semibold transition-colors",
            value === id
              ? "border-[var(--chartreuse)] text-[var(--chartreuse)]"
              : "border-transparent text-dim hover:text-[var(--paper)]",
          )}
        >
          <Icon className="h-4 w-4" aria-hidden="true" /> {text}
        </button>
      ))}
    </div>
  );
}
