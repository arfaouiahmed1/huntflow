"use client";

import { cn } from "@/lib/utils";

interface Props {
  value: string;
  disabled?: boolean;
  placeholder?: string;
  className?: string;
  inputRef?: React.Ref<HTMLTextAreaElement>;
  onChange: (value: string) => void;
  onSend: () => void;
}

/** Multiline composer: Enter sends, Shift+Enter inserts a newline. */
export default function ChatComposer({
  value,
  disabled,
  placeholder,
  className,
  inputRef,
  onChange,
  onSend,
}: Props) {
  return (
    <textarea
      ref={inputRef}
      rows={2}
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter" && !e.shiftKey) {
          e.preventDefault();
          onSend();
        }
      }}
      placeholder={placeholder ?? "Ask Copilot to rewrite, fix bullets, quantify metrics…"}
      aria-label="Ask the AI Copilot to rewrite, enhance metrics, or optimize"
      className={cn(
        "max-h-28 min-h-[44px] flex-1 resize-y rounded-xl border border-[var(--line)] bg-white/[0.04] px-3.5 py-2 text-xs leading-relaxed text-[var(--paper)] outline-none transition-all placeholder:text-dim focus:border-[var(--chartreuse)]/50 focus:bg-white/[0.06]",
        className
      )}
    />
  );
}
