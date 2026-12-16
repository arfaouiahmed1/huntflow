import { describe, it, expect } from "vitest";
import { NextRequest } from "next/server";
import { GET, POST } from "@/app/api/crawl/saved-searches/route";
import { savedSearchesRepo } from "@/lib/db";

const post = (body: unknown) =>
  new NextRequest("http://localhost/api/crawl/saved-searches", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

describe("/api/crawl/saved-searches", () => {
  it("stores a saved search that the worker can read back", async () => {
    const res = await POST(post({ name: "ML (ats)", channel: "ats", query: { keyword: "ml", facets: {} }, cadenceMinutes: 180 }));
    expect(res.status).toBe(201);
    const { savedSearch } = await res.json();
    expect(savedSearchesRepo.get(savedSearch.id)?.name).toBe("ML (ats)");
    expect(JSON.parse(savedSearchesRepo.get(savedSearch.id)!.queryJson).keyword).toBe("ml");

    const list = await (await GET()).json();
    expect(list.savedSearches.some((s: { id: string }) => s.id === savedSearch.id)).toBe(true);
  });

  it("rejects an invalid body with a readable error instead of storing it", async () => {
    const before = savedSearchesRepo.list().length;
    const res = await POST(post({ name: "   ", channel: "nonsense" }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/name is required/);
    expect(savedSearchesRepo.list()).toHaveLength(before);
  });
});
