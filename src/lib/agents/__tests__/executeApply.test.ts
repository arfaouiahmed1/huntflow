import { describe, it, expect, vi, afterEach } from "vitest";
import { executeApply } from "../executeApply";
import { testProfile } from "@/agents/__tests__/fixtures";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const input = { url: "https://jobs.example.com/1", profile: testProfile, submit: true, matchScore: 80, agentUrl: "http://agent.test" };

describe("executeApply outcome reporting", () => {
  it("reports 'unknown, check before retrying' (not failed/not attempted) when the request times out", async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_u: string, init: RequestInit) =>
          new Promise((_res, rej) => init.signal?.addEventListener("abort", () => rej(new DOMException("aborted", "AbortError")))),
      ),
    );
    const pending = executeApply(input);
    await vi.advanceTimersByTimeAsync(91_000);
    const res = await pending;
    expect(res.status).toBe("manual_required");
    const text = res.logs.map((l) => l.message).join("\n");
    expect(text).toContain("Outcome unknown");
    expect(text).toContain("before retrying");
    expect(text).not.toContain("was not attempted");
  });

  it("reports unknown when the agent replied OK but the body is unreadable", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("not json", { status: 200 })));
    const res = await executeApply(input);
    expect(res.status).toBe("manual_required");
    expect(res.logs.map((l) => l.message).join("\n")).toContain("Outcome unknown");
  });

  it("still reports failed when the sidecar is unreachable (nothing was sent)", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("fetch failed")));
    const res = await executeApply(input);
    expect(res.status).toBe("failed");
  });
});
