import type { UserProfile } from "@/types";

export const SSN_REGEX = /\b\d{3}-\d{2}-\d{4}\b/g;
const SIN_REGEX = /\b\d{3}[ -]\d{3}[ -]\d{3}\b/g;
const NINO_REGEX = /\b[A-CEGHJ-PR-TW-Z][A-CEGHJ-NPR-TW-Z]\s*\d{2}\s*\d{2}\s*\d{2}\s*[A-D]\b/gi;
const NIR_REGEX = /\b[12]\s*\d{2}\s*(?:0[1-9]|1[0-2])\s*\d{2}\s*\d{3}\s*\d{3}(?:\s*\d{2})?\b/g;
const TAX_ID_REGEX = /\b\d{2}\s*\d{3}\s*\d{3}\s*\d{3}\b|\bDE\d{9}\b/gi;
export const DOB_REGEX =
  /\b((?:19|20)\d{2}[-/.](?:0[1-9]|1[0-2])[-/.](?:0[1-9]|[12]\d|3[01])|(?:0[1-9]|[12]\d|3[01])[-/.](?:0[1-9]|1[0-2])[-/.](?:19|20)\d{2}|(?:0[1-9]|1[0-2])[-/.](?:0[1-9]|[12]\d|3[01])[-/.](?:19|20)\d{2})\b/g;
const EMAIL_REGEX = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const PHONE_REGEX = /\b(?:\+\d{1,3}[\s.-]?)?\(?\d{2,4}\)?[\s.-]?\d{3,4}[\s.-]?\d{3,4}\b/g;

export interface PiiPatternRedaction {
  sanitized: string;
  hasRedactions: boolean;
  ssnHits: number;
  dobHits: number;
  sinHits: number;
  taxIdHits: number;
}

export function redactPiiPatterns(raw: string): PiiPatternRedaction {
  const ssnHits = (raw.match(SSN_REGEX) ?? []).length;
  const dobHits = (raw.match(DOB_REGEX) ?? []).length;
  const sinHits = (raw.match(SIN_REGEX) ?? []).length;
  const taxIdHits = (raw.match(TAX_ID_REGEX) ?? []).length;

  const sanitized = raw
    .replace(SSN_REGEX, "[REDACTED-SSN]")
    .replace(SIN_REGEX, "[REDACTED-SIN]")
    .replace(NINO_REGEX, "[REDACTED-NINO]")
    .replace(NIR_REGEX, "[REDACTED-NIR]")
    .replace(TAX_ID_REGEX, "[REDACTED-TAXID]")
    .replace(DOB_REGEX, "[REDACTED-DOB]")
    .replace(EMAIL_REGEX, "[REDACTED-EMAIL]")
    .replace(PHONE_REGEX, "[REDACTED-PHONE]");

  return {
    sanitized,
    hasRedactions: sanitized !== raw,
    ssnHits,
    dobHits,
    sinHits,
    taxIdHits,
  };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function redactLiteralValues(text: string, literals: Array<[string, string]>): { text: string; changed: boolean } {
  let out = text;
  for (const [value, placeholder] of literals) {
    const trimmed = value.trim();
    if (trimmed.length < 4) continue;
    out = out.replace(new RegExp(escapeRegExp(trimmed), "gi"), placeholder);
  }
  return { text: out, changed: out !== text };
}

export interface SanitizedProfileResult {
  sanitizedProfile: UserProfile;
  redactedFields: string[];
  hasRedactions: boolean;
}

/**
 * Strip PII fields that LLMs do not need and redact any matching or patterned
 * PII embedded in free-text profile fields. Keep the original profile for the
 * final application payload that the user reviews and approves.
 */
export function sanitizeProfileForLLM(profile: UserProfile): SanitizedProfileResult {
  const redactedFields: string[] = [];
  const literals: Array<[string, string]> = [];

  const recordField = (field: string, value: unknown, placeholder?: string) => {
    if (typeof value === "string" && value.trim()) {
      redactedFields.push(field);
      if (placeholder) literals.push([value, placeholder]);
    }
  };

  recordField("email", profile.email, "[REDACTED-EMAIL]");
  recordField("phone", profile.phone, "[REDACTED-PHONE]");
  recordField("address", profile.address, "[REDACTED-ADDRESS]");
  recordField("postalCode", profile.postalCode);
  recordField("dateOfBirth", profile.dateOfBirth, "[REDACTED-DOB]");
  recordField("gender", profile.gender);
  recordField("genderDiversity", profile.genderDiversity);
  recordField("maritalStatus", profile.maritalStatus);
  recordField("nationality", profile.nationality);
  recordField("citizenship", profile.citizenship);
  recordField("visaStatus", profile.visaStatus, "[REDACTED-VISA]");
  recordField("disabilityStatus", profile.disabilityStatus);
  recordField("veteranStatus", profile.veteranStatus);
  recordField("clearanceLevel", profile.clearanceLevel);
  recordField("driversLicense", profile.driversLicense);
  recordField("references", profile.references);
  recordField("geminiApiKey", profile.geminiApiKey, "[REDACTED-KEY]");

  let textRedacted = false;
  const scrub = (value: string): string => {
    const lit = redactLiteralValues(value, literals);
    const pat = redactPiiPatterns(lit.text);
    if (lit.changed || pat.hasRedactions) textRedacted = true;
    return pat.sanitized;
  };

  const sanitizedProfile: UserProfile = {
    ...profile,
    email: "",
    phone: "",
    address: undefined,
    postalCode: undefined,
    dateOfBirth: undefined,
    gender: undefined,
    genderDiversity: undefined,
    maritalStatus: undefined,
    nationality: undefined,
    citizenship: undefined,
    visaStatus: undefined,
    disabilityStatus: undefined,
    veteranStatus: undefined,
    clearanceLevel: undefined,
    driversLicense: undefined,
    references: undefined,
    geminiApiKey: undefined,
    summary: typeof profile.summary === "string" ? scrub(profile.summary) : "",
    experience: Array.isArray(profile.experience)
      ? profile.experience.map((exp) => ({
          ...exp,
          role: scrub(exp.role ?? ""),
          company: scrub(exp.company ?? ""),
          bulletPoints: Array.isArray(exp.bulletPoints) ? exp.bulletPoints.map(scrub) : [],
        }))
      : [],
    education: Array.isArray(profile.education)
      ? profile.education.map((edu) => ({
          ...edu,
          degree: scrub(edu.degree ?? ""),
          school: scrub(edu.school ?? ""),
        }))
      : [],
  };

  return {
    sanitizedProfile,
    redactedFields,
    hasRedactions: redactedFields.length > 0 || textRedacted,
  };
}
