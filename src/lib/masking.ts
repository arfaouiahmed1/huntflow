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
  "crawler_connector_keys",
  "crawler_keys",
] as const;

export const PRESERVED_ON_RESET_SETTING_PREFIXES = ["connector_key:", "browser_session:"] as const;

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
        if (!Array.isArray(chain)) {
          out[k] = "[]";
        } else {
          out[k] = JSON.stringify(chain.map((p) => ({ ...p, apiKey: p.apiKey ? maskSecret(p.apiKey) : "" })));
        }
      } catch {
        out[k] = "[]";
      }
    } else if (k === "mail_settings") {
      try {
        const ms = JSON.parse(v) as { imapPass?: string; smtpPass?: string };
        if (!isPlainObject(ms)) {
          out[k] = "{}";
        } else {
          out[k] = JSON.stringify({
            ...ms,
            imapPass: ms.imapPass ? maskSecret(ms.imapPass) : "",
            smtpPass: ms.smtpPass ? maskSecret(ms.smtpPass) : "",
          });
        }
      } catch {
        out[k] = "{}";
      }
    } else if (k === "cloudinary_settings") {
      try {
        const cs = JSON.parse(v) as { cloudName?: string; apiKey?: string; apiSecret?: string; concurrency?: number };
        if (!isPlainObject(cs)) {
          out[k] = "{}";
        } else {
          out[k] = JSON.stringify({
            ...cs,
            apiKey: cs.apiKey ? maskSecret(cs.apiKey) : "",
            apiSecret: cs.apiSecret ? maskSecret(cs.apiSecret) : "",
          });
        }
      } catch {
        out[k] = "{}";
      }
    } else if (k === "gmail_oauth" || k === "gmail_settings") {
      // Gmail OAuth tokens never round-trip through the browser — hand back
      // only a harmless status shape, never the access/refresh tokens.
      try {
        const t = JSON.parse(v) as { email?: string; expiry?: number; expiresAt?: number; connected?: boolean };
        if (!isPlainObject(t)) {
          out[k] = JSON.stringify({ connected: false, email: "", expiry: 0 });
        } else {
          out[k] = JSON.stringify({
            connected: Boolean(t.connected ?? true),
            email: t.email ?? "",
            expiry: t.expiry ?? t.expiresAt ?? 0,
          });
        }
      } catch {
        out[k] = JSON.stringify({ connected: false, email: "", expiry: 0 });
      }
    } else if (k === "google_client_secret") {
      out[k] = maskSecret(v);
    } else if (k.startsWith("browser_session:")) {
      try {
        const bs = JSON.parse(v) as {
          cookies?: Array<{ name?: string; value?: string; domain?: string }>;
          proxyUrl?: string;
          [key: string]: unknown;
        };
        if (!isPlainObject(bs)) {
          out[k] = maskSecret(v);
        } else {
          const maskedSession: Record<string, unknown> = { ...bs };
          if (Array.isArray(bs.cookies)) {
            maskedSession.cookies = bs.cookies.map((c) =>
              isPlainObject(c)
                ? { ...c, value: typeof c.value === "string" && c.value ? maskSecret(c.value) : "" }
                : c
            );
          }
          if (typeof bs.proxyUrl === "string" && bs.proxyUrl) {
            maskedSession.proxyUrl = maskSecret(bs.proxyUrl);
          }
          out[k] = JSON.stringify(maskedSession);
        }
      } catch {
        out[k] = maskSecret(v);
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
    if (!Array.isArray(chain)) return stored ?? null;
    const storedChain = parseJson<unknown>(stored);
    const storedById = new Map(
      (Array.isArray(storedChain)
        ? (storedChain as { id: string; providerId?: string; baseURL?: string; apiKey?: string }[])
        : []
      ).map((p) => [p.id, p])
    );
    return JSON.stringify(
      (chain as { id: string; providerId?: string; baseURL?: string; apiKey?: string }[]).map((p) => {
        if (!isMasked(p.apiKey)) return p;
        const prev = storedById.get(p.id);
        if (!prev) return { ...p, apiKey: "" };
        const sameProvider = (p.providerId ?? p.id) === (prev.providerId ?? prev.id);
        const sameBaseUrl = (p.baseURL ?? "").trim() === (prev.baseURL ?? "").trim();
        return { ...p, apiKey: sameProvider && sameBaseUrl ? (prev.apiKey ?? "") : "" };
      })
    );
  }
  if (key === "mail_settings" || key === "cloudinary_settings") {
    const value = parseJson<unknown>(incoming);
    if (!isPlainObject(value)) return stored ?? null;
    const storedParsed = parseJson<unknown>(stored);
    const current = isPlainObject(storedParsed) ? storedParsed : {};
    if (key === "mail_settings") {
      if (isMasked(value.imapPass as string | undefined)) {
        const sameImapHost =
          String(value.imapHost ?? "").trim().toLowerCase() === String(current.imapHost ?? "").trim().toLowerCase();
        const sameImapPort = Number(value.imapPort ?? 0) === Number(current.imapPort ?? 0);
        value.imapPass = sameImapHost && sameImapPort ? (current.imapPass ?? "") : "";
      }
      if (isMasked(value.smtpPass as string | undefined)) {
        const sameSmtpHost =
          String(value.smtpHost ?? "").trim().toLowerCase() === String(current.smtpHost ?? "").trim().toLowerCase();
        const sameSmtpPort = Number(value.smtpPort ?? 0) === Number(current.smtpPort ?? 0);
        value.smtpPass = sameSmtpHost && sameSmtpPort ? (current.smtpPass ?? "") : "";
      }
    } else {
      for (const f of ["apiKey", "apiSecret"]) {
        if (isMasked(value[f] as string | undefined)) value[f] = current[f] ?? "";
      }
    }
    return JSON.stringify(value);
  }
  if (key.startsWith("browser_session:")) {
    const value = parseJson<unknown>(incoming);
    if (!isPlainObject(value)) return stored ?? null;
    const storedParsed = parseJson<unknown>(stored);
    const current = isPlainObject(storedParsed) ? storedParsed : {};
    if (typeof value.proxyUrl === "string" && isMasked(value.proxyUrl)) {
      value.proxyUrl = typeof current.proxyUrl === "string" ? current.proxyUrl : "";
    }
    if (Array.isArray(value.cookies)) {
      const storedCookies = new Map<string, string>();
      if (Array.isArray(current.cookies)) {
        for (const c of current.cookies) {
          if (isPlainObject(c) && typeof c.name === "string" && typeof c.domain === "string" && typeof c.value === "string") {
            storedCookies.set(`${c.domain}\0${c.name}`, c.value);
          }
        }
      }
      value.cookies = value.cookies.map((c) => {
        if (!isPlainObject(c) || typeof c.value !== "string" || !isMasked(c.value)) return c;
        const lookup = typeof c.name === "string" && typeof c.domain === "string" ? `${c.domain}\0${c.name}` : "";
        return { ...c, value: storedCookies.get(lookup) ?? "" };
      });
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
