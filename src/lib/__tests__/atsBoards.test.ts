import { describe, expect, it } from "vitest";
import { boardFromUrl, boardsFromJobs } from "../ats/boards";

describe("boardFromUrl", () => {
  it.each([
    ["https://boards.greenhouse.io/Acme/jobs/123", "greenhouse", "acme"],
    ["https://boards.greenhouse.io/embed/job_app?for=acme&token=1", "greenhouse", "acme"],
    ["https://jobs.lever.co/acme/abc-def", "lever", "acme"],
    ["https://jobs.ashbyhq.com/acme", "ashby", "acme"],
    ["https://apply.workable.com/acme/j/XYZ/", "workable", "acme"],
    ["https://acme.recruitee.com/o/dev", "recruitee", "acme"],
    ["https://acme.jobs.personio.de/job/1", "personio", "acme"],
  ])("reads %s", (url, provider, token) => {
    expect(boardFromUrl(url)).toEqual({ provider, token });
  });

  it.each([
    "",
    "not a url",
    "https://example.com/?next=https://jobs.lever.co/acme",
    "https://jobs.lever.co.evil.test/acme",
    "https://apply.workable.com/j/XYZ",
    "https://recruitee.com/pricing",
  ])("ignores %j", (url) => {
    expect(boardFromUrl(url)).toBeNull();
  });

  it("reads a Pinpoint subdomain board", () => {
    expect(boardFromUrl("https://acme.pinpointhq.com/en/postings/5")).toEqual({ provider: "pinpoint", token: "acme" });
  });

  it("lists each company once", () => {
    const boards = boardsFromJobs([
      { url: "https://jobs.lever.co/acme/1", company: "Acme" },
      { url: "https://jobs.lever.co/acme/2", company: "Acme" },
      { url: "https://example.com/3", company: "Other" },
    ]);
    expect(boards).toEqual([{ provider: "lever", token: "acme", companyName: "Acme" }]);
  });
});
