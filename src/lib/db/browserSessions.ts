import { getDb } from "./connection";
import { settingsRepo } from "./settings";

export interface BrowserSessionConfig {
  id: string;
  name: string;
  cookies?: Array<{ name: string; value: string; domain: string }>;
  userAgent?: string;
  proxyUrl?: string;
  visionEnabled?: boolean;
  createdAt: string;
  lastUsedAt?: string;
}

export const browserSessionsRepo = {
  get(id = "default"): BrowserSessionConfig | null {
    try {
      const raw = settingsRepo.get(`browser_session:${id}`);
      return raw ? (JSON.parse(raw) as BrowserSessionConfig) : null;
    } catch {
      return null;
    }
  },
  set(session: BrowserSessionConfig): void {
    settingsRepo.set(`browser_session:${session.id}`, JSON.stringify(session));
  },
  list(): BrowserSessionConfig[] {
    try {
      const db = getDb();
      const rows = db.prepare("SELECT key, value FROM settings WHERE key LIKE 'browser_session:%'").all() as Array<{ key: string; value: string }>;
      return rows.map((r) => JSON.parse(r.value) as BrowserSessionConfig);
    } catch {
      return [];
    }
  },
  delete(id: string): void {
    settingsRepo.remove(`browser_session:${id}`);
  },
};
