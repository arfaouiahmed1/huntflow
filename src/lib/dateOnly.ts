/**
 * Calendar-date helpers. Date-only values ("YYYY-MM-DD", e.g. applied date, deadline,
 * follow-up due) name a day, not an instant. `new Date("2026-08-10")` parses them as UTC
 * midnight, which is the previous evening in timezones west of UTC, so dates shifted and
 * overdue flags flipped. Everything here works on the local calendar day instead.
 */

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Local calendar day of a date-only string, or of a full timestamp. `null` when unparseable. */
export function parseDateOnly(value: string | Date): Date | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  const m = DATE_ONLY.exec(value);
  const d = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Local "YYYY-MM-DD" for a date (default: now). */
export function localDateString(date: Date = new Date()): string {
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${mm}-${dd}`;
}

/** Today's local calendar day as "YYYY-MM-DD". */
export const todayDateOnly = (): string => localDateString();

/** Whole calendar days from `from` to `to` (positive when `to` is later). `null` when either is unparseable. */
export function dayDiff(from: string | Date, to: string | Date): number | null {
  const a = parseDateOnly(from);
  const b = parseDateOnly(to);
  if (!a || !b) return null;
  const utcDay = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  return Math.round((utcDay(b) - utcDay(a)) / 86_400_000);
}

/** Locale-formatted calendar day, without the timezone shift. Empty string when unparseable. */
export function formatDateOnly(value: string | Date, locale?: string): string {
  return parseDateOnly(value)?.toLocaleDateString(locale) ?? "";
}

/** Local "YYYY-MM-DDTHH:mm" value for `<input type="datetime-local">`, avoiding UTC slicing drift. */
export function toLocalDateTimeInput(value: string | Date): string {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
