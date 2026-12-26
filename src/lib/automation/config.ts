/** What runs on its own, how often, and the limits on the one task that costs money. */

export const TASK_IDS = ["crawl", "boards", "mail", "followups", "prepare"] as const;
export type TaskId = (typeof TASK_IDS)[number];

export interface TaskConfig {
  enabled: boolean;
  everyMinutes: number;
}

export interface AutomationConfig {
  crawl: TaskConfig;
  boards: TaskConfig;
  mail: TaskConfig;
  followups: TaskConfig;
  prepare: TaskConfig & { perDay: number; minMatch: number };
}

export const AUTOMATION_SETTING_KEY = "automation";

export const DEFAULT_AUTOMATION: AutomationConfig = {
  crawl: { enabled: true, everyMinutes: 15 },
  boards: { enabled: true, everyMinutes: 6 * 60 },
  mail: { enabled: true, everyMinutes: 15 },
  followups: { enabled: true, everyMinutes: 60 },
  // Off until switched on: it is the only task that spends on a model.
  prepare: { enabled: false, everyMinutes: 60, perDay: 3, minMatch: 75 },
};

const clamp = (value: unknown, fallback: number, min: number, max: number) =>
  typeof value === "number" && Number.isFinite(value) ? Math.min(Math.max(Math.round(value), min), max) : fallback;

/** Reads the stored setting, keeping the default for anything missing or out of range. */
export function parseAutomationConfig(raw: string | null | undefined): AutomationConfig {
  let stored: Partial<Record<TaskId, Record<string, unknown>>> = {};
  try {
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    if (parsed && typeof parsed === "object") stored = parsed as typeof stored;
  } catch {
    stored = {};
  }
  const config = structuredClone(DEFAULT_AUTOMATION);
  for (const id of TASK_IDS) {
    const task = config[id];
    const saved = stored[id] ?? {};
    if (typeof saved.enabled === "boolean") task.enabled = saved.enabled;
    task.everyMinutes = clamp(saved.everyMinutes, task.everyMinutes, 5, 24 * 60);
  }
  config.prepare.perDay = clamp(stored.prepare?.perDay, config.prepare.perDay, 1, 25);
  config.prepare.minMatch = clamp(stored.prepare?.minMatch, config.prepare.minMatch, 0, 100);
  return config;
}
