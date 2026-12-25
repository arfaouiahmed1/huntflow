"use client";

import { useEffect, useRef, useState } from "react";
import { Calendar as CalendarIcon, X } from "lucide-react";
import { cn } from "@/lib/utils";
import Calendar from "@/components/ui/Calendar";

/**
 * Date picker field (replaces <input type="date">).
 *
 * A keyboard-focusable button trigger opens the Calendar popover; choosing a
 * day writes an ISO string. A sibling clear button lets users blank the value.
 */
export default function DateField({
  value,
  onChange,
  className,
  placeholder = "Pick a date…",
  minMonth,
  maxMonth,
  ariaLabel,
}: {
  value?: string;
  onChange: (iso: string) => void;
  className?: string;
  placeholder?: string;
  minMonth?: string;
  maxMonth?: string;
  ariaLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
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
  }, [open]);

  const display = value
    ? new Date(`${value}T00:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })
    : "";

  return (
    <div className={cn("relative flex items-center gap-1", className)} ref={ref}>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={ariaLabel}
        onClick={() => setOpen((o) => !o)}
        className={cn(
          "flex min-w-0 flex-1 items-center justify-between gap-2 rounded-lg border border-line bg-white/[0.03] px-2.5 py-1.5 text-left text-xs outline-none transition-colors cursor-pointer select-none",
          "hover:border-line/60 focus-visible:border-chartreuse",
          open && "border-chartreuse"
        )}
      >
        <span className={cn("flex min-w-0 items-center gap-2", value ? "text-paper" : "text-dim")}>
          <CalendarIcon className="h-3.5 w-3.5 shrink-0 text-dim" />
          <span className="truncate">{display || placeholder}</span>
        </span>
      </button>
      {value && (
        <button
          type="button"
          aria-label="Clear date"
          onClick={() => onChange("")}
          className="grid h-6 w-6 shrink-0 cursor-pointer place-items-center rounded-md text-dim transition-colors hover:bg-white/[0.05] hover:text-[var(--coral)]"
        >
          <X className="h-3 w-3" />
        </button>
      )}

      {open && (
        <div role="dialog" aria-label={ariaLabel ? `${ariaLabel} calendar` : "Choose date"} className="absolute left-0 top-full z-50 mt-1.5">
          <Calendar value={value ?? ""} onChange={(iso) => { onChange(iso); setOpen(false); triggerRef.current?.focus(); }} minMonth={minMonth} maxMonth={maxMonth} />
        </div>
      )}
    </div>
  );
}
