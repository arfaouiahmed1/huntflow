/** Mask secrets for client delivery and detect masked values on the way back. */

export const MASK_PREFIX = "••••";

export const PRESERVED_ON_RESET_SETTING_KEYS = [
  "llm_providers",
  "llm_agent_routes",
  "mail_settings",
  "cloudinary_settings",
  "gmail_oauth",
  "gmail_settings",
  "google_client_id",
  "google_client_secret",
] as const;

export const PRESERVED_ON_RESET_SETTING_PREFIXES = ["connector_key:"] as const;

const PRESERVED_ON_RESET_SET: ReadonlySet<string> = new Set(PRESERVED_ON_RESET_SETTING_KEYS);

export function isPreservedOnResetSettingKey(key: string): boolean {
  return (
    PRESERVED_ON_RESET_SET.has(key) ||
    PRESERVED_ON_RESET_SETTING_PREFIXES.some((prefix) => key.startsWith(prefix))
  );
}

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
    } else if (k === "google_client_secret") {
      out[k] = maskSecret(v);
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

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const isConnectorKeys = (k: string) => k === "crawler_connector_keys" || k.startsWith("connector_key:") || k === "crawler_keys";

/**
 * Inverse of `redactSettings` for one setting on write or import. A masked or stub value never
 * replaces a real one: the currently stored secret is kept, and when none exists the
 * secret is left unset. Returns `null` when the setting should not be written at all.
 */
export function restoreRedactedSetting(key: string, incoming: string, stored: string | undefined): string | null {
  if (key === "llm_providers") {
    const chain = parseJson<unknown>(incoming);
    if (!Array.isArray(chain)) return incoming;
    const storedChain = parseJson<unknown>(stored);
    const keyById = new Map(
      (Array.isArray(storedChain) ? (storedChain as { id: string; apiKey?: string }[]) : []).map((p) => [
        p.id,
        p.apiKey ?? "",
      ])
    );
    return JSON.stringify(
      (chain as { id: string; apiKey?: string }[]).map((p) =>
        isMasked(p.apiKey) ? { ...p, apiKey: keyById.get(p.id) ?? "" } : p
      )
    );
  }
  if (key === "mail_settings" || key === "cloudinary_settings") {
    const fields = key === "mail_settings" ? ["imapPass", "smtpPass"] : ["apiKey", "apiSecret"];
    const value = parseJson<unknown>(incoming);
    if (!isPlainObject(value)) return incoming;
    const storedParsed = parseJson<unknown>(stored);
    const current = isPlainObject(storedParsed) ? storedParsed : {};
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
  if (key === "google_client_secret") {
    return isMasked(incoming) ? stored ?? null : incoming;
  }
  if (isConnectorKeys(key)) {
    const keys = parseJson<unknown>(incoming);
    if (!isPlainObject(keys)) return isMasked(incoming) ? stored ?? null : incoming;
    const storedParsed = parseJson<unknown>(stored);
    const current = isPlainObject(storedParsed) ? storedParsed : {};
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
