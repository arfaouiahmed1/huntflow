import { settingsRepo } from "@/lib/db";
import { AGENT_BASE_URL, agentHeaders } from "@/lib/agentClient";
import { withEnvFallback } from "@/lib/cloudinaryConfig";
import { invalidateLLMRouterCache } from "@/lib/llm/router";
import { restoreRedactedSetting } from "@/lib/masking";

export const SAFE_SETTING_KEY =
  /^(?:(?:connector_key|browser_session):[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}|[A-Za-z0-9][A-Za-z0-9_.-]{0,127})$/;

const LLM_ROUTER_CACHE_KEYS = new Set(["llm_providers", "llm_agent_routes"]);

interface SideEffects {
  invalidateRouter: boolean;
  cloudinary?: string;
}

function syncSidecarCloudinary(raw: string): void {
  let parsed: { cloudName?: string; apiKey?: string; apiSecret?: string; concurrency?: number };
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== "object" || value === null || Array.isArray(value)) return;
    parsed = value as { cloudName?: string; apiKey?: string; apiSecret?: string; concurrency?: number };
  } catch {
    return;
  }
  // Asynchronously notify Python sidecar of the effective Cloudinary config:
  // Settings-page values win, blanks fall back to CLOUDINARY_* env vars.
  const effective = withEnvFallback(parsed);
  if (effective.cloudName || effective.apiKey || effective.apiSecret || effective.concurrency) {
    void fetch(`${AGENT_BASE_URL}/config`, {
      method: "POST",
      headers: agentHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        cloudinary_cloud_name: effective.cloudName,
        cloudinary_api_key: effective.apiKey,
        cloudinary_api_secret: effective.apiSecret,
        max_concurrency: effective.concurrency || undefined,
      }),
    }).catch(() => {
      /* sidecar offline is non-fatal */
    });
  }
}

export interface ApplySettingsWriteOptions {
  /** Drop keys that do not match SAFE_SETTING_KEY (used by backup import). */
  filterSafeKeys?: boolean;
  /** Invalidate LLM router cache even when no LLM key appears in entries (used by full import). */
  alwaysInvalidateRouter?: boolean;
  /**
   * Optional transactional writer (used by import so SQLite changes commit
   * atomically before cache invalidation and sidecar sync run).
   */
  persist?: (prepared: Record<string, string>) => void;
}

/**
 * Single write path for settings across POST, PUT, PATCH, and backup import.
 * Restores masked/stubbed secrets, writes rows, invalidates router caches, and
 * notifies the sidecar when Cloudinary settings change.
 */
export function applySettingsWrite(
  entries: Record<string, string>,
  opts?: ApplySettingsWriteOptions
): Record<string, string> {
  const prepared = Object.create(null) as Record<string, string>;
  const effects: SideEffects = { invalidateRouter: Boolean(opts?.alwaysInvalidateRouter) };

  for (const [key, incoming] of Object.entries(entries)) {
    if (opts?.filterSafeKeys && !SAFE_SETTING_KEY.test(key)) continue;
    const stored = settingsRepo.get(key) ?? undefined;
    const restored = restoreRedactedSetting(key, incoming, stored);
    if (restored === null) continue;
    Object.defineProperty(prepared, key, {
      value: restored,
      enumerable: true,
      writable: true,
      configurable: true,
    });
    if (LLM_ROUTER_CACHE_KEYS.has(key)) effects.invalidateRouter = true;
    if (key === "cloudinary_settings") effects.cloudinary = restored;
  }

  if (opts?.persist) {
    opts.persist(prepared);
  } else {
    for (const [key, value] of Object.entries(prepared)) {
      settingsRepo.set(key, value);
    }
  }

  if (effects.invalidateRouter) invalidateLLMRouterCache();
  if (effects.cloudinary !== undefined) syncSidecarCloudinary(effects.cloudinary);
  return prepared;
}
