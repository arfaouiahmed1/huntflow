/**
 * Shared client for talking to the Scrapling sidecar.
 *
 * Centralizes the base URL resolution and the shared-secret auth header so
 * every proxy route (scrape/crawl/apply/linkedin/*) sends the same token the
 * sidecar enforces. When no token is configured both sides stay open for
 * local dev; setting HUNTFLOW_AGENT_TOKEN on both sides locks them down.
 */

export const AGENT_BASE_URL = process.env.SCRAPLING_AGENT_URL || "http://127.0.0.1:8001";

export function agentHeaders(extra: Record<string, string> = {}): Record<string, string> {
  const token = process.env.HUNTFLOW_AGENT_TOKEN || "";
  return {
    ...(token ? { "X-Huntflow-Token": token } : {}),
    ...extra,
  };
}

const UNREACHABLE_ERROR_CODES = new Set([
  "ECONNREFUSED",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ENOTFOUND",
  "EAI_AGAIN",
]);

function hasUnreachableCode(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const record = value as { code?: unknown; errors?: unknown };
  if (typeof record.code === "string" && UNREACHABLE_ERROR_CODES.has(record.code)) {
    return true;
  }
  // Node 22 localhost fetches can wrap dual-stack ECONNREFUSED errors in AggregateError.
  if (Array.isArray(record.errors) && record.errors.length > 0) {
    return record.errors.every((inner) => hasUnreachableCode(inner));
  }
  return false;
}

export function isSidecarTimeoutError(err: unknown): boolean {
  return err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
}

export function isSidecarUnreachable(err: unknown): boolean {
  if (isSidecarTimeoutError(err)) return false;
  if (!(err instanceof Error)) return false;
  const cause = (err as Error & { cause?: unknown }).cause;
  if (hasUnreachableCode(err) || hasUnreachableCode(cause)) return true;
  if (cause !== undefined) return false;
  return err instanceof TypeError && /^fetch failed$/i.test(err.message);
}
