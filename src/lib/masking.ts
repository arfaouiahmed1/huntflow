/** Mask secrets for client delivery and detect masked values on the way back. */

export const MASK_PREFIX = "••••";

export function maskSecret(secret?: string): string {
  if (!secret) return "";
  if (secret.length <= 6) return MASK_PREFIX;
  return `${MASK_PREFIX}${secret.slice(-4)}`;
}

export function isMasked(value: string | undefined | null): boolean {
  return Boolean(value && value.startsWith(MASK_PREFIX));
}

/** Redact provider API keys and mail passwords in a settings map (for client delivery / export). */
export function redactSettings(all: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(all)) {
    if (k === "llm_providers") {
      try {
        const chain = JSON.parse(v) as { apiKey?: string }[];
        out[k] = JSON.stringify(chain.map((p) => ({ ...p, apiKey: p.apiKey ? maskSecret(p.apiKey) : "" })));
      } catch {
        out[k] = v;
      }
    } else if (k === "mail_settings") {
      try {
        const ms = JSON.parse(v) as { imapPass?: string; smtpPass?: string };
        out[k] = JSON.stringify({
          ...ms,
          imapPass: ms.imapPass ? maskSecret(ms.imapPass) : "",
          smtpPass: ms.smtpPass ? maskSecret(ms.smtpPass) : "",
        });
      } catch {
        out[k] = v;
      }
    } else if (k === "cloudinary_settings") {
      try {
        const cs = JSON.parse(v) as { cloudName?: string; apiKey?: string; apiSecret?: string; concurrency?: number };
        out[k] = JSON.stringify({
          ...cs,
          apiKey: cs.apiKey ? maskSecret(cs.apiKey) : "",
          apiSecret: cs.apiSecret ? maskSecret(cs.apiSecret) : "",
        });
      } catch {
        out[k] = v;
      }
    } else if (k === "gmail_oauth" || k === "gmail_settings") {
      // Gmail OAuth tokens never round-trip through the browser — hand back
      // only a harmless status shape, never the access/refresh tokens.
      try {
        const t = JSON.parse(v) as { email?: string; expiry?: number; expiresAt?: number; connected?: boolean };
        out[k] = JSON.stringify({
          connected: Boolean(t.connected ?? true),
          email: t.email ?? "",
          expiry: t.expiry ?? t.expiresAt ?? 0,
        });
      } catch {
        out[k] = v;
      }
    } else if (k === "crawler_connector_keys" || k.startsWith("connector_key:") || k === "crawler_keys") {
      try {
        const keys = JSON.parse(v) as Record<string, string>;
        const masked: Record<string, string> = {};
        for (const [ck, cv] of Object.entries(keys)) {
          masked[ck] = typeof cv === "string" ? maskSecret(cv) : cv;
        }
        out[k] = JSON.stringify(masked);
      } catch {
        out[k] = maskSecret(v);
      }
    } else {
      out[k] = v;
    }
  }
  return out;
}

function parseJson<T>(raw: string | undefined): T | null {
  if (raw === undefined) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

const isConnectorKeys = (k: string) => k === "crawler_connector_keys" || k.startsWith("connector_key:") || k === "crawler_keys";

/**
 * Inverse of `redactSettings` for one setting on import. A masked or stub value never
 * replaces a real one: the currently stored secret is kept, and when none exists the
 * secret is left unset. Returns `null` when the setting should not be written at all.
 */
export function restoreRedactedSetting(key: string, incoming: string, stored: string | undefined): string | null {
  if (key === "llm_providers") {
    const chain = parseJson<{ id: string; apiKey?: string }[]>(incoming);
    if (!chain) return incoming;
    const keyById = new Map((parseJson<{ id: string; apiKey?: string }[]>(stored) ?? []).map((p) => [p.id, p.apiKey ?? ""]));
    return JSON.stringify(chain.map((p) => (isMasked(p.apiKey) ? { ...p, apiKey: keyById.get(p.id) ?? "" } : p)));
  }
  if (key === "mail_settings" || key === "cloudinary_settings") {
    const fields = key === "mail_settings" ? ["imapPass", "smtpPass"] : ["apiKey", "apiSecret"];
    const value = parseJson<Record<string, unknown>>(incoming);
    if (!value) return incoming;
    const current = parseJson<Record<string, unknown>>(stored) ?? {};
    for (const f of fields) {
      if (isMasked(value[f] as string | undefined)) value[f] = current[f] ?? "";
    }
    return JSON.stringify(value);
  }
  if (key === "gmail_oauth" || key === "gmail_settings") {
    // The export only carries a status stub (no tokens). Real tokens, if present, pass through.
    const t = parseJson<{ accessToken?: string; refreshToken?: string }>(incoming);
    if (t && (t.accessToken || t.refreshToken)) return incoming;
    return stored ?? null;
  }
  if (isConnectorKeys(key)) {
    const keys = parseJson<Record<string, unknown>>(incoming);
    if (!keys) return isMasked(incoming) ? stored ?? null : incoming;
    const current = parseJson<Record<string, unknown>>(stored) ?? {};
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(keys)) {
      if (typeof v === "string" && isMasked(v)) {
        if (typeof current[k] === "string") out[k] = current[k];
      } else {
        out[k] = v;
      }
    }
    return JSON.stringify(out);
  }
  return incoming;
}
