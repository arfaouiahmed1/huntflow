import { describe, expect, it } from "vitest";
import { detectAtsVendor, runVendorChecks } from "@/lib/ats/vendors";

const GOOD = "Ada\n\nExperience\nEngineer (2021 - 2024)\n\nEducation\nBSc, 2020\n\nSkills\nTypeScript";

const failing = (checks: ReturnType<typeof runVendorChecks>) => checks.filter((c) => !c.ok).map((c) => c.id);

describe("ATS vendor detection", () => {
  it.each([
    ["https://boards.greenhouse.io/acme/jobs/1", "greenhouse"],
    ["https://jobs.lever.co/acme/1", "lever"],
    ["https://jobs.ashbyhq.com/acme/1", "ashby"],
    ["https://acme.wd3.myworkdayjobs.com/careers/job/1", "workday"],
    ["https://acme.taleo.net/careersection/1", "taleo"],
    ["https://careers-acme.icims.com/jobs/1", "icims"],
    ["https://jobs.smartrecruiters.com/acme/1", "smartrecruiters"],
    ["https://apply.workable.com/acme/j/1", "workable"],
    ["https://career5.successfactors.eu/career?company=acme", "successfactors"],
    ["https://acme.com/careers/1", "generic"],
    ["https://notlever.co.example.com/1", "generic"],
  ])("reads %s as %s", (url, vendor) => {
    expect(detectAtsVendor(url)).toBe(vendor);
  });

  it("does not take ordinary words for a vendor, but follows a vendor link", () => {
    expect(detectAtsVendor(undefined, "You will lever our workday tooling.")).toBe("generic");
    expect(detectAtsVendor("", "Apply at https://jobs.lever.co/acme/1")).toBe("lever");
    expect(detectAtsVendor("not a url", "")).toBe("generic");
  });
});

describe("ATS vendor checks", () => {
  it("passes a plain single-column resume everywhere", () => {
    expect(failing(runVendorChecks("workday", { text: GOOD, templateId: "classic-ats" }))).toEqual([]);
    expect(failing(runVendorChecks("greenhouse", { text: GOOD, templateId: "classic-ats" }))).toEqual([]);
  });

  it("holds form-filling portals to a single column and dated roles", () => {
    const undated = GOOD.replace(/\d{4}/g, "");
    const resume = { text: undated, templateId: "creative-sidebar" };
    expect(failing(runVendorChecks("workday", resume))).toEqual(["single-column", "dated-roles"]);
    expect(failing(runVendorChecks("greenhouse", resume))).toEqual([]);
  });

  it("flags missing headings and icon glyphs", () => {
    const resume = { text: "Ada 📧\n\nI have experience and skills.", templateId: "classic-ats" };
    expect(failing(runVendorChecks("generic", resume))).toEqual(["standard-headings", "plain-characters"]);
  });
});
