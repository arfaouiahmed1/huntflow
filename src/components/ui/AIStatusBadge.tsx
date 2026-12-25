"use client";

import { Sparkles, Cpu } from "lucide-react";
import { cn } from "@/lib/utils";
import { AISourceType } from "@/types";

export interface AIStatusBadgeProps {
  source?: AISourceType;
  provider?: string;
  model?: string;
  timestamp?: string;
  size?: "sm" | "md";
  className?: string;
}

export default function AIStatusBadge({
  source = "heuristic_fallback",
  provider,
  model,
  timestamp,
  size = "md",
  className,
}: AIStatusBadgeProps) {
  const isLive = source === "live_llm";

  const formattedDate = timestamp
    ? new Date(timestamp).toLocaleDateString([], {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : null;

  return (
    <div
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border font-mono transition-all select-none",
        size === "sm" ? "px-2.5 py-0.5 text-[10px]" : "px-3 py-1 text-xs",
        isLive
          ? "border-[var(--chartreuse)]/35 bg-[var(--chartreuse)]/10 text-[var(--chartreuse)]"
          : "border-[var(--amber)]/35 bg-[var(--amber)]/10 text-[var(--amber)]",
        className
      )}
      title={
        isLive
          ? `Generated with live LLM (${provider ? `${provider}/` : ""}${model || "configured model"})${
              formattedDate ? ` at ${formattedDate}` : ""
            }`
          : "Calculated with local deterministic rules, not an LLM. Configure an AI provider in Settings and re-run to generate a live-AI result."
      }
    >
      {isLive ? (
        <>
          <span className="h-2 w-2 rounded-full bg-[var(--chartreuse)]" />
          <Sparkles className="h-3 w-3 text-[var(--chartreuse)]" />
          <span className="font-semibold tracking-wide">
            Live AI{model ? ` · ${model.split("/").pop()}` : ""}
          </span>
        </>
      ) : (
        <>
          <Cpu className="h-3 w-3 text-[var(--amber)]" />
          <span className="font-semibold tracking-wide">Deterministic rules</span>
          <span className="rounded bg-[var(--amber)]/20 px-1 py-0.5 text-[10px] font-bold uppercase text-[var(--amber)]">
            Local
          </span>
        </>
      )}
    </div>
  );
}
