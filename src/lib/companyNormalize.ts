const COMPANY_SUFFIXES = new Set([
  "inc",
  "incorporated",
  "ltd",
  "limited",
  "llc",
  "llp",
  "lp",
  "corp",
  "corporation",
  "co",
  "company",
  "plc",
  "pty",
  "pte",
  "gmbh",
  "ag",
  "kg",
  "ug",
  "sarl",
  "sas",
  "sasu",
  "sa",
  "eurl",
  "srl",
  "spa",
  "sl",
  "bv",
  "nv",
  "ab",
  "oy",
]);

/**
 * Normalize a company name for deduplication and matching:
 * trim, lowercase, collapse spaces, and strip common legal suffixes
 * (Inc, Ltd, GmbH, SARL, SA, etc.) while keeping the original display name untouched.
 */
export function normalizeCompanyName(raw: string): string {
  let s = raw.trim().toLowerCase().replace(/\s+/g, " ");
  if (!s) return "";

  while (true) {
    const cleaned = s.replace(/,+$/, "").trim();
    const match = cleaned.match(/^(.*?)[\s,]+([^\s,]+)$/);
    if (!match) break;
    const prefix = match[1].replace(/[,\s]+$/, "").trim();
    const token = match[2].replace(/\./g, "");
    if (!prefix || !COMPANY_SUFFIXES.has(token)) break;
    if ((token === "co" || token === "company") && prefix.endsWith("&")) break;
    s = prefix;
  }

  return s;
}
