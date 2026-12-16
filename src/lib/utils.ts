import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import { palette } from "./theme";
import { dayDiff, parseDateOnly } from "./dateOnly";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatDate(iso?: string) {
  if (!iso) return "—";
  const d = parseDateOnly(iso);
  if (!d) return "—";
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

export function relativeDays(iso?: string) {
  if (!iso) return null;
  const diff = dayDiff(new Date(), iso);
  if (diff === null) return null;
  if (diff === 0) return "Today";
  if (diff < 0) return `${Math.abs(diff)}d ago`;
  return `${diff}d left`;
}

export function scoreColor(score: number) {
  if (score >= 85) return palette.chartreuse;
  if (score >= 70) return palette.amber;
  return palette.coral;
}
