/**
 * Per-ATS checks. These are conservative parsing guidance, not published vendor scoring:
 * no ATS documents its ranking, so nothing here claims to predict it.
 */

export type AtsVendor =
  | "greenhouse"
  | "lever"
  | "ashby"
  | "workday"
  | "taleo"
  | "successfactors"
  | "icims"
  | "smartrecruiters"
  | "workable"
  | "generic";

export interface VendorCheck {
  id: "single-column" | "standard-headings" | "plain-characters" | "dated-roles";
  label: string;
  ok: boolean;
  hint: string;
}

interface VendorProfile {
  name: string;
  hosts: string[];
  /** Portals that autofill a form from the file, where layout and headings matter most. */
  strictParsing: boolean;
}

const VENDORS: Record<Exclude<AtsVendor, "generic">, VendorProfile> = {
  greenhouse: { name: "Greenhouse", hosts: ["greenhouse.io"], strictParsing: false },
  lever: { name: "Lever", hosts: ["lever.co"], strictParsing: false },
  ashby: { name: "Ashby", hosts: ["ashbyhq.com"], strictParsing: false },
  workday: { name: "Workday", hosts: ["myworkdayjobs.com", "myworkdaysite.com", "workday.com"], strictParsing: true },
  taleo: { name: "Taleo", hosts: ["taleo.net"], strictParsing: true },
  successfactors: { name: "SuccessFactors", hosts: ["successfactors.com", "successfactors.eu"], strictParsing: true },
  icims: { name: "iCIMS", hosts: ["icims.com"], strictParsing: true },
  smartrecruiters: { name: "SmartRecruiters", hosts: ["smartrecruiters.com"], strictParsing: false },
  workable: { name: "Workable", hosts: ["workable.com"], strictParsing: false },
};

const MULTI_COLUMN_TEMPLATES = new Set(["creative-sidebar", "creative-portfolio", "developer-dashboard"]);
const HEADINGS = ["experience", "education", "skills"];

/** The posting's host is the reliable signal. Text only counts when it links to the vendor. */
export function detectAtsVendor(jobUrl?: string, jobDescription = ""): AtsVendor {
  const entries = Object.entries(VENDORS) as [Exclude<AtsVendor, "generic">, VendorProfile][];
  let host = "";
  try {
    host = jobUrl ? new URL(jobUrl).hostname.toLowerCase() : "";
  } catch {
    host = "";
  }
  const byHost = entries.find(([, v]) => v.hosts.some((h) => host === h || host.endsWith(`.${h}`)));
  if (byHost) return byHost[0];
  const text = jobDescription.toLowerCase();
  const byLink = entries.find(([, v]) => v.hosts.some((h) => text.includes(h)));
  return byLink ? byLink[0] : "generic";
}

export function atsVendorName(vendor: AtsVendor): string {
  return vendor === "generic" ? "Unknown ATS" : VENDORS[vendor].name;
}

export function runVendorChecks(vendor: AtsVendor, resume: { text: string; templateId: string }): VendorCheck[] {
  const strict = vendor !== "generic" && VENDORS[vendor].strictParsing;
  const lower = resume.text.toLowerCase();
  const missing = HEADINGS.filter((heading) => !new RegExp(`(^|\\n)\\s*${heading}\\b`).test(lower));
  const checks: VendorCheck[] = [
    {
      id: "standard-headings",
      label: "Standard section headings",
      ok: missing.length === 0,
      hint: missing.length ? `Add a heading for: ${missing.join(", ")}.` : "Experience, Education and Skills are present.",
    },
    {
      id: "plain-characters",
      label: "Plain text characters",
      // Private-use and emoji code points are icon glyphs that extract as noise.
      ok: !/[\u{E000}-\u{F8FF}\p{Extended_Pictographic}]/u.test(resume.text.replace(/[©®™]/g, "")),
      hint: "Replace icons and emoji with words.",
    },
  ];
  if (strict) {
    checks.push(
      {
        id: "single-column",
        label: "Single-column template",
        ok: !MULTI_COLUMN_TEMPLATES.has(resume.templateId),
        hint: `${atsVendorName(vendor)} fills a form from the file; columns can be read out of order. Use classic-ats.`,
      },
      {
        id: "dated-roles",
        label: "Roles have years",
        ok: /(19|20)\d{2}/.test(resume.text),
        hint: "Give each role a start and end year so the dates autofill.",
      },
    );
  }
  return checks;
}
