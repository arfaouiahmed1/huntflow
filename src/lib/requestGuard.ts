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

/**
 * Returns a rejection reason, or null when the request may proceed.
 * - The Host must be a loopback name (blocks DNS rebinding).
 * - State-changing requests must not be cross-site (blocks CSRF from other origins).
 *   Requests carrying neither Sec-Fetch-Site nor Origin (curl, local scripts) pass.
 */
export function checkApiRequest(method: string, headers: Headers): string | null {
  const host = headers.get("host");
  if (!isLoopbackHost(host)) return "Forbidden host";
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
