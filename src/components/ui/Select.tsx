"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ChevronDown, Check } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Reusable, theme-consistent select dropdown (replaces native <select>).
 *
 * Matches the visual language of StatusSelect with full keyboard navigation:
 * ArrowDown/ArrowUp/Home/End move focus, Enter/Space select, Escape closes.
 */
export interface SelectOption<T extends string = string> {
  value: T;
  label: string;
  hint?: string;
  /** Render a colored dot ahead of the label (like StatusSelect). */
  dot?: string;
  disabled?: boolean;
}

export default function Select<T extends string = string>({
  value,
  onChange,
  options,
  className,
  menuClassName,
  placeholder = "Select…",
  disabled = false,
  ariaLabel,
  align = "left",
}: {
  value: T | undefined;
  onChange: (value: T) => void;
  options: SelectOption<T>[];
  className?: string;
  menuClassName?: string;
  placeholder?: string;
  disabled?: boolean;
  ariaLabel?: string;
  align?: "left" | "right";
}) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const ref = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const id = useId();
  const active = options.find((o) => o.value === value);

  const enabledIndices = useMemo(
    () => options.map((o, idx) => (o.disabled ? -1 : idx)).filter((idx) => idx >= 0),
    [options]
  );

  const openMenu = () => {
    if (disabled) return;
    const selectedIdx = options.findIndex((o) => o.value === value && !o.disabled);
    setActiveIndex(selectedIdx >= 0 ? selectedIdx : (enabledIndices[0] ?? -1));
    setOpen(true);
  };

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
        return;
      }
      if (enabledIndices.length === 0) return;
      const pos = enabledIndices.indexOf(activeIndex);
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setActiveIndex(enabledIndices[(pos + 1) % enabledIndices.length]);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setActiveIndex(enabledIndices[(pos - 1 + enabledIndices.length) % enabledIndices.length]);
      } else if (e.key === "Home") {
        e.preventDefault();
        setActiveIndex(enabledIndices[0]);
      } else if (e.key === "End") {
        e.preventDefault();
        setActiveIndex(enabledIndices[enabledIndices.length - 1]);
      } else if ((e.key === "Enter" || e.key === " ") && activeIndex >= 0 && options[activeIndex] && !options[activeIndex].disabled) {
        e.preventDefault();
        onChange(options[activeIndex].value);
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
  }, [activeIndex, enabledIndices, onChange, open, options]);

  return (
    <div className={cn("relative", className)} ref={ref}>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? `${id}-menu` : undefined}
        aria-activedescendant={open && activeIndex >= 0 ? `${id}-opt-${activeIndex}` : undefined}
        aria-label={ariaLabel}
        onClick={() => (open ? setOpen(false) : openMenu())}
        onKeyDown={(e) => {
          if (!open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
            e.preventDefault();
            openMenu();
          }
        }}
        className={cn(
          "flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg border border-line bg-white/[0.03] px-2.5 py-1.5 text-xs text-paper outline-none transition-colors",
          "hover:border-line/60 focus-visible:border-chartreuse",
          disabled && "cursor-not-allowed opacity-50",
          open && "border-chartreuse"
        )}
      >
        <span className="flex min-w-0 items-center gap-2">
          {active?.dot && <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: active.dot }} />}
          <span className={cn("truncate", active ? "text-paper" : "text-dim")}>
            {active ? active.label : placeholder}
          </span>
        </span>
        <ChevronDown className={cn("h-3.5 w-3.5 shrink-0 text-dim transition-transform", open && "rotate-180")} />
      </button>

      {open && (
        <div
          role="listbox"
          id={`${id}-menu`}
          className={cn(
            "absolute top-full z-50 mt-1.5 max-h-64 w-full min-w-[10rem] overflow-auto rounded-xl border border-[var(--line)] bg-[var(--ink-soft)] p-1 shadow-2xl",
            align === "right" ? "right-0" : "left-0",
            menuClassName
          )}
        >
          {options.map((o, idx) => {
            const activeOpt = o.value === value;
            const highlighted = idx === activeIndex;
            return (
              <button
                key={o.value}
                id={`${id}-opt-${idx}`}
                type="button"
                role="option"
                aria-selected={activeOpt}
                aria-disabled={o.disabled}
                disabled={o.disabled}
                onMouseEnter={() => !o.disabled && setActiveIndex(idx)}
                onClick={() => {
                  if (o.disabled) return;
                  onChange(o.value);
                  setOpen(false);
                  triggerRef.current?.focus();
                }}
                className={cn(
                  "flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium transition-colors",
                  o.disabled ? "cursor-not-allowed opacity-40" : "hover:bg-white/[0.05]",
                  highlighted && "bg-white/[0.06]",
                  activeOpt ? "text-[var(--paper)]" : "text-dim hover:text-[var(--paper)]"
                )}
              >
                {o.dot && <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: o.dot }} />}
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{o.label}</span>
                  {o.hint && <span className="block truncate text-[11px] text-dim">{o.hint}</span>}
                </span>
                {activeOpt && <Check className="h-3 w-3 shrink-0 text-[var(--chartreuse)]" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
