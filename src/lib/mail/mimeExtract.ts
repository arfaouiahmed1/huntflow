/**
 * Lightweight RFC 822 / MIME body extractor for inbound IMAP messages.
 * Strips headers, walks multipart containers, decodes base64 / quoted-printable,
 * prefers text/plain, and falls back to stripped text/html.
 */

function decodeQuotedPrintable(input: string): string {
  const unfolded = input.replace(/=\r?\n/g, "");
  const bytes: number[] = [];
  for (let i = 0; i < unfolded.length; i++) {
    if (unfolded[i] === "=" && /^[0-9a-fA-F]{2}$/.test(unfolded.slice(i + 1, i + 3))) {
      bytes.push(parseInt(unfolded.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      bytes.push(unfolded.charCodeAt(i));
    }
  }
  return Buffer.from(bytes).toString("utf-8");
}

function decodeTransferEncoding(body: string, encoding: string): string {
  const enc = encoding.trim().toLowerCase();
  if (enc === "base64") {
    try {
      return Buffer.from(body.replace(/\s+/g, ""), "base64").toString("utf-8");
    } catch {
      return body;
    }
  }
  if (enc === "quoted-printable") {
    return decodeQuotedPrintable(body);
  }
  return body;
}

function stripHtml(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

function parseHeaders(headerBlock: string): Map<string, string> {
  const unfolded = headerBlock.replace(/\r?\n[ \t]+/g, " ");
  const map = new Map<string, string>();
  for (const line of unfolded.split(/\r?\n/)) {
    const idx = line.indexOf(":");
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const val = line.slice(idx + 1).trim();
    map.set(key, val);
  }
  return map;
}

function extractBoundary(contentType: string): string | null {
  const match = contentType.match(/boundary=(?:"([^"]+)"|([^;\s]+))/i);
  return match ? (match[1] ?? match[2] ?? "").trim() || null : null;
}

function extractFromEntity(rawEntity: string, depth = 0): { plain?: string; html?: string } {
  if (depth > 5) return {};
  const split = rawEntity.match(/\r?\n\r?\n/);
  if (!split || split.index === undefined) {
    return { plain: rawEntity.trim() };
  }
  const headerBlock = rawEntity.slice(0, split.index);
  const bodyBlock = rawEntity.slice(split.index + split[0].length);
  const headers = parseHeaders(headerBlock);
  const contentType = headers.get("content-type") || "text/plain";
  const encoding = headers.get("content-transfer-encoding") || "";

  if (/^multipart\//i.test(contentType)) {
    const boundary = extractBoundary(contentType);
    if (!boundary) return {};
    const marker = `--${boundary}`;
    const segments = bodyBlock.split(marker);
    let plain: string | undefined;
    let html: string | undefined;
    for (let i = 1; i < segments.length; i++) {
      const seg = segments[i];
      if (seg.startsWith("--")) break;
      const trimmedSeg = seg.replace(/^\r?\n/, "");
      if (!trimmedSeg.trim()) continue;
      const extracted = extractFromEntity(trimmedSeg, depth + 1);
      if (!plain && extracted.plain) plain = extracted.plain;
      if (!html && extracted.html) html = extracted.html;
      if (plain) break;
    }
    return { plain, html };
  }

  const decoded = decodeTransferEncoding(bodyBlock, encoding);
  if (/^text\/html/i.test(contentType)) {
    return { html: stripHtml(decoded) };
  }
  if (/^text\/plain/i.test(contentType) || !contentType) {
    return { plain: decoded.trim() };
  }
  return {};
}

function looksLikeRfc822(raw: string): boolean {
  const split = raw.match(/\r?\n\r?\n/);
  if (!split || split.index === undefined) return false;
  const headLines = raw.slice(0, split.index).split(/\r?\n/);
  if (headLines.length === 0) return false;
  return headLines.some((l) => /^(content-type|from|to|subject|date|received|mime-version|return-path):/i.test(l));
}

/** Extract readable body text from raw RFC 822 source (or pass through plain text). */
export function extractEmailBodyText(raw: string, maxChars = 8000): string {
  if (!raw) return "";
  if (!looksLikeRfc822(raw)) {
    return raw.trim().slice(0, maxChars);
  }
  const { plain, html } = extractFromEntity(raw);
  const chosen = (plain && plain.trim()) || (html && html.trim()) || "";
  return chosen.slice(0, maxChars);
}
