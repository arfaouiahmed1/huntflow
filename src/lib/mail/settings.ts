import { settingsRepo } from "@/lib/db";
import type { MailSettings } from "@/types";

export const MAIL_SOCKET_TIMEOUTS = {
  connectionTimeout: 10_000,
  greetingTimeout: 10_000,
  socketTimeout: 20_000,
} as const;

export function loadMailSettings(): MailSettings {
  const raw = settingsRepo.get("mail_settings");
  let parsed: Partial<MailSettings> = {};
  if (raw) {
    try {
      const value: unknown = JSON.parse(raw);
      if (value && typeof value === "object" && !Array.isArray(value)) {
        parsed = value as Partial<MailSettings>;
      }
    } catch {
      parsed = {};
    }
  }
  return {
    imapHost: String(parsed.imapHost ?? ""),
    imapPort: Number(parsed.imapPort) || 993,
    imapUser: String(parsed.imapUser ?? ""),
    imapPass: String(parsed.imapPass ?? ""),
    smtpHost: String(parsed.smtpHost ?? ""),
    smtpPort: Number(parsed.smtpPort) || 587,
    smtpUser: String(parsed.smtpUser ?? ""),
    smtpPass: String(parsed.smtpPass ?? ""),
    fromName: String(parsed.fromName ?? ""),
    fromEmail: String(parsed.fromEmail ?? ""),
  };
}

export function sanitizeHeaderDisplayName(name: string): string {
  return name.replace(/[\r\n"]/g, " ").trim();
}

export function isValidSingleEmailAddress(address: unknown): address is string {
  if (typeof address !== "string") return false;
  const trimmed = address.trim();
  if (!trimmed || /[\r\n]/.test(trimmed)) return false;
  return /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(trimmed);
}
