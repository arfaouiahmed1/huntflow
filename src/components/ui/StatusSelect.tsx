"use client";

import { useEffect, useId, useRef, useState } from "react";
import { ChevronDown, Check } from "lucide-react";
import { ApplicationStatus } from "@/types";
import { cn } from "@/lib/utils";
import { statusConfig, STATUS_ORDER } from "@/components/ui/StatusBadge";

export default function StatusSelect({
  status,
  onChange,
  size = "md",
  align = "left",
}: {
  status: ApplicationStatus;
  onChange: (s: ApplicationStatus) => void;
  size?: "sm" | "md";
  align?: "left" | "right";
}) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(() => Math.max(0, STATUS_ORDER.indexOf(status)));
  const ref = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        setActiveIndex((i) => (i + 1) % STATUS_ORDER.length);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setActiveIndex((i) => (i - 1 + STATUS_ORDER.length) % STATUS_ORDER.length);
      } else if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        e.stopPropagation();
        const chosen = STATUS_ORDER[activeIndex];
        if (chosen) onChange(chosen);
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", onKey);
    };
  }, [activeIndex, onChange, open]);

  const c = statusConfig[status];

  return (
    <div className="relative" ref={ref}>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? `${id}-menu` : undefined}
        aria-label={`Status: ${c.label}. Change status`}
        onClick={(e) => {
          e.stopPropagation();
          if (!open) setActiveIndex(Math.max(0, STATUS_ORDER.indexOf(status)));
          setOpen((o) => !o);
        }}
        onKeyDown={(e) => {
          if (!open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
            e.preventDefault();
            e.stopPropagation();
            setActiveIndex(Math.max(0, STATUS_ORDER.indexOf(status)));
            setOpen(true);
          }
        }}
        title="Change status"
        className={cn(
          "inline-flex cursor-pointer items-center gap-1.5 rounded-full border font-medium transition-[filter,transform] hover:brightness-115 active:scale-95",
          c.bg,
          c.text,
          size === "md" ? "px-2.5 py-1 text-xs" : "px-2 py-0.5 text-[11px]"
        )}
      >
        <span className="h-1.5 w-1.5 rounded-full" style={{ background: c.dot }} />
        {c.label}
        <ChevronDown className={cn("h-3 w-3 transition-transform", open && "rotate-180")} />
      </button>

      {open && (
        <div
          id={`${id}-menu`}
          role="listbox"
          aria-label="Application status"
          className={cn(
            "absolute top-full z-50 mt-1.5 w-44 overflow-hidden rounded-xl border border-[var(--line)] bg-[var(--ink-soft)] p-1 shadow-2xl",
            align === "right" ? "right-0" : "left-0"
          )}
        >
          {STATUS_ORDER.map((s, idx) => {
            const o = statusConfig[s];
            const active = s === status;
            const highlighted = idx === activeIndex;
            return (
              <button
                key={s}
                type="button"
                role="option"
                aria-selected={active}
                onMouseEnter={() => setActiveIndex(idx)}
                onClick={(e) => {
                  e.stopPropagation();
                  onChange(s);
                  setOpen(false);
                  triggerRef.current?.focus();
                }}
                className={cn(
                  "flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-semibold transition-colors hover:bg-white/[0.05]",
                  highlighted && "bg-white/[0.06]",
                  active ? "text-[var(--paper)]" : "text-dim hover:text-[var(--paper)]"
                )}
              >
                <span className="h-1.5 w-1.5 rounded-full" style={{ background: o.dot }} />
                <span className="flex-1">{o.label}</span>
                {active && <Check className="h-3 w-3 text-[var(--chartreuse)]" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
