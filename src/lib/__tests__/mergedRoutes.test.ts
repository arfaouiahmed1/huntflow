import { describe, expect, it } from "vitest";
import nextConfig from "../../../next.config";
import { parsePeopleTab } from "@/components/people/PeopleView";
import { parseHelpTab } from "@/components/help/HelpView";

describe("merged page redirects", () => {
  it("sends old /outreach and /faq links to the merged tabs", async () => {
    const redirects = await nextConfig.redirects!();
    expect(redirects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ source: "/outreach", destination: "/network?tab=outreach" }),
        expect.objectContaining({ source: "/faq", destination: "/guide?tab=faq" }),
      ])
    );
  });

  it("opens the requested tab and falls back to the first", () => {
    expect(parsePeopleTab("outreach")).toBe("outreach");
    expect(parsePeopleTab("companies")).toBe("companies");
    expect(parsePeopleTab(["outreach"])).toBe("contacts");
    expect(parsePeopleTab(undefined)).toBe("contacts");
    expect(parseHelpTab("faq")).toBe("faq");
    expect(parseHelpTab("nope")).toBe("guide");
  });
});
