const STATE_CHANGING = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/** Hostname part of a Host header value: "localhost:3000" -> "localhost", "[::1]:3000" -> "[::1]". */
function hostnameOf(host: string): string {
  const m = host.match(/^(\[[^\]]*\]|[^:]*)(?::\d*)?$/);
  return (m ? m[1] : host).toLowerCase();
}

export function isLoopbackHost(host: string | null): boolean {
  if (!host) return false;
  const name = hostnameOf(host);
  return name === "localhost" || name.endsWith(".localhost") || name === "127.0.0.1" || name === "[::1]";
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function isAuthorizedInternalHost(host: string | null, headers: Headers): boolean {
  if (!host) return false;
  const expectedToken = (process.env.HUNTFLOW_AGENT_TOKEN || "").trim();
  const allowedRaw = (process.env.HUNTFLOW_ALLOWED_INTERNAL_HOSTS || "").trim();
  if (!expectedToken || !allowedRaw) return false;
  const name = hostnameOf(host);
  const allowedHosts = allowedRaw
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  if (!allowedHosts.includes(name)) return false;
  const providedToken = headers.get("x-huntflow-token") || "";
  return Boolean(providedToken) && constantTimeEqual(providedToken, expectedToken);
}

/**
 * Returns a rejection reason, or null when the request may proceed.
 * - The Host must be a loopback name (or an explicitly allowlisted internal Docker host with a valid X-Huntflow-Token).
 * - State-changing requests must not be cross-site (blocks CSRF from other origins).
 *   Requests carrying neither Sec-Fetch-Site nor Origin (curl, local scripts) pass.
 */
export function checkApiRequest(method: string, headers: Headers): string | null {
  const host = headers.get("host");
  if (!isLoopbackHost(host) && !isAuthorizedInternalHost(host, headers)) return "Forbidden host";
  if (!STATE_CHANGING.has(method.toUpperCase())) return null;

  const site = headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") return "Cross-site request blocked";

  const origin = headers.get("origin");
  if (origin) {
    let originHost: string;
    try {
      originHost = new URL(origin).host;
    } catch {
      return "Cross-origin request blocked";
    }
    if (originHost.toLowerCase() !== host!.toLowerCase()) return "Cross-origin request blocked";
  }
  return null;
}
