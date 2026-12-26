/** The monthly spending cap. Free providers (local, custom, subscription CLI) are never blocked. */

import { settingsRepo, usageRepo } from "@/lib/db";
import { estimateCost } from "./costs";
import type { LLMProvider } from "./providers";

export const BUDGET_SETTING_KEY = "llm_monthly_budget_usd";
export const DEFAULT_MONTHLY_BUDGET_USD = 10;

export interface BudgetStatus {
  capUsd: number;
  spentUsd: number;
  exhausted: boolean;
}

export function budgetStatus(): BudgetStatus {
  const raw = settingsRepo.get(BUDGET_SETTING_KEY);
  const parsed = raw === null || raw === undefined || raw.trim() === "" ? NaN : Number(raw);
  const capUsd = Number.isFinite(parsed) && parsed >= 0 ? parsed : DEFAULT_MONTHLY_BUDGET_USD;
  const spentUsd = usageRepo.spentThisMonth();
  return { capUsd, spentUsd, exhausted: spentUsd >= capUsd };
}

function isPaid(provider: LLMProvider): boolean {
  return (estimateCost(provider.providerId || provider.id, 1_000_000, 1_000_000) ?? 0) > 0;
}

/** Once the cap is reached, only providers that cost nothing stay in the chain. */
export function withinBudget(providers: LLMProvider[]): LLMProvider[] {
  return providers.some(isPaid) && budgetStatus().exhausted ? providers.filter((p) => !isPaid(p)) : providers;
}
