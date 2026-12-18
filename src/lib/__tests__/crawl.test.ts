import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { POST } from "@/app/api/crawl/route";
import { GET as GET_AGENT_HEALTH } from "@/app/api/agent/health/route";
import { AGENT_BASE_URL } from "@/lib/agentClient";
import { dedupKey } from "@/lib/dedup";
import { discoveryQueueRepo, jobsRepo, settingsRepo } from "@/lib/db";
import { NextRequest } from "next/server";

function post(body: unknown) {
  return new NextRequest("http://localhost/api/crawl", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function makeTracked(id: string, overrides: Record<string, unknown> = {}) {
  jobsRepo.upsert({
    id,
    title: "Tracked Role",
    company: "TrackCo",
    location: "Remote",
    status: "wishlist",
    jobDescription: "desc",
    autoApplyStatus: "idle",
    autoApplyLogs: [],
    createdDate: "2026-08-01",
    ...overrides,
  } as never);
}

const crawledJobs = [
  {
    id: "c1",
    title: "Senior React Engineer",
    company: "Acme",
    location: "Remote",
    url: "https://acme.io/jobs/1",
    jobDescription: "React, TypeScript, Node.js, GraphQL and AWS role for a senior full-stack engineer.",
  },
  {
    id: "c2",
    title: "Frontend Engineer",
    company: "Globex",
    location: "Remote",
    url: "https://globex.io/jobs/2",
    jobDescription: "React and TypeScript experience required. Tailwind CSS and Docker are a plus.",
  },
];

describe("POST /api/crawl — offline sidecar", () => {
  beforeEach(() => {
    jobsRepo.removeAll();
    discoveryQueueRepo.deleteAll();
    settingsRepo.wipe();
    makeTracked("seed-1");
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("fetch failed")));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("reports offline with zero jobs and writes nothing to the DB", async () => {
    const res = await POST(post({ category: "all", keyword: "developer", limit: 10 }));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data).toMatchObject({ success: true, count: 0, jobs: [], offline: true });
    const jobs = jobsRepo.list();
    expect(jobs.length).toBe(1); // only the pre-seeded row survived
    expect(jobs[0].id).toBe("seed-1");
    expect(discoveryQueueRepo.counts().total).toBe(0);
  });
});

describe("POST /api/crawl — online sidecar", () => {
  beforeEach(() => {
    jobsRepo.removeAll();
    discoveryQueueRepo.deleteAll();
    settingsRepo.wipe();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response(JSON.stringify({ jobs: crawledJobs }), { status: 200 }))
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("scores every crawled job and queues it in the inbox without touching the tracker", async () => {
    const res = await POST(post({ category: "all", keyword: "developer", limit: 20 }));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.offline).toBe(false);
    expect(data.count).toBe(2);
    expect(data.jobs).toHaveLength(2);

    for (const job of data.jobs) {
      expect(typeof job.matchScore).toBe("number");
      expect(job.matchScore).toBeGreaterThanOrEqual(0);
      expect(job.matchScore).toBeLessThanOrEqual(100);
      expect(["direct_fit", "tailored_fit"]).toContain(job.fitCategory);
      expect(Array.isArray(job.skillsGap?.matchingSkills)).toBe(true);
      expect(job.status).toBe("wishlist");
      expect(job.jobDescription).toBeTruthy();
    }

    // Intended contract: fresh discoveries land in the Discovery Inbox;
    // the tracker (manual listings) stays untouched until swipe-right saves.
    expect(jobsRepo.list()).toHaveLength(0);
    expect(data.queued).toBe(2);
    const queued = discoveryQueueRepo.list({ statuses: ["new", "seen"], limit: 50 });
    expect(queued).toHaveLength(2);
    for (const q of queued) {
      const job = JSON.parse(q.payloadJson) as { id: string; status: string; matchScore: number };
      expect(job.status).toBe("wishlist");
      expect(typeof job.matchScore).toBe("number");
      expect(job.matchScore).toBe(data.jobs.find((j: { id: string }) => j.id === job.id)?.matchScore);
    }
  });

  it("sorts by match score descending", async () => {
    const res = await POST(post({ category: "all", keyword: "developer", limit: 20 }));
    const data = await res.json();
    const scores = data.jobs.map((j: { matchScore: number }) => j.matchScore);
    expect([...scores].sort((a, b) => b - a)).toEqual(scores);
  });

  it("drops jobs already tracked in the DB", async () => {
    makeTracked("seed-dup", {
      title: "Senior React Engineer",
      company: "Acme",
      url: "https://acme.io/jobs/1",
    });
    const res = await POST(post({ category: "all", keyword: "developer", limit: 20 }));
    const data = await res.json();
    expect(data.count).toBe(1);
    expect(data.jobs[0].url).toBe("https://globex.io/jobs/2");
  });

  it("drops jobs already decided on in crawl_decisions", async () => {
    settingsRepo.set(
      "crawl_decisions",
      JSON.stringify({ "https://acme.io/jobs/1": "skipped" })
    );
    const res = await POST(post({ category: "all", keyword: "developer", limit: 20 }));
    const data = await res.json();
    expect(data.count).toBe(1);
    expect(data.jobs[0].url).toBe("https://globex.io/jobs/2");
  });

  it("dedups within a single batch", async () => {
    const batch = [
      ...crawledJobs,
      { ...crawledJobs[0], id: "c1-dup" }, // same url, different id
    ];
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response(JSON.stringify({ jobs: batch }), { status: 200 }))
    );
    const res = await POST(post({ category: "all", keyword: "developer", limit: 20 }));
    const data = await res.json();
    expect(data.count).toBe(2);
  });

  it("never overwrites tracker rows: same-id crawls queue while manual rows survive", async () => {
    // Different url than the crawled job → passes dedupKey; crawl must queue
    // without touching the pre-existing tracker row.
    makeTracked("c1", {
      title: "Stale Leftover Row",
      company: "GhostCo",
      url: "https://ghostco.io/old",
    });
    const res = await POST(post({ category: "all", keyword: "developer", limit: 20 }));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.count).toBe(2);

    const c1 = jobsRepo.get("c1");
    expect(c1).not.toBeNull();
    expect(c1?.title).toBe("Stale Leftover Row");
    expect(discoveryQueueRepo.counts().pending).toBe(2);
  });

  it("surfaces runId and per-board sourceResults from the sidecar response", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            jobs: crawledJobs,
            run_id: "abc123def456",
            boards_crawled: 7,
            concurrency: 1,
            source_results: [
              {
                id: "weworkremotely",
                name: "WeWorkRemotely",
                category: "remote",
                status: "success",
                found: 5,
                matched: 2,
                error: null,
              },
            ],
          }),
          { status: 200 }
        )
      )
    );
    const res = await POST(post({ category: "all", keyword: "developer", limit: 20 }));
    const data = await res.json();
    expect(data.runId).toBe("abc123def456");
    expect(data.boardsCrawled).toBe(7);
    expect(data.concurrency).toBe(1);
    expect(data.sourceResults).toHaveLength(1);
    expect(data.sourceResults[0]).toMatchObject({
      id: "weworkremotely",
      name: "WeWorkRemotely",
      found: 5,
      matched: 2,
      status: "success",
    });
  });
});

describe("POST /api/crawl — honest error and status mapping", () => {
  beforeEach(() => {
    jobsRepo.removeAll();
    discoveryQueueRepo.deleteAll();
    settingsRepo.wipe();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("surfaces 401 auth errors instead of collapsing to offline", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ detail: "Missing or invalid X-Huntflow-Token" }), { status: 401 })
      )
    );
    const res = await POST(post({ category: "all", keyword: "developer", limit: 10 }));
    expect(res.status).toBe(401);
    const data = await res.json();
    expect(data).toMatchObject({
      success: false,
      offline: false,
      status: "failed",
      error: "Missing or invalid X-Huntflow-Token",
      count: 0,
      jobs: [],
    });
  });

  it("surfaces 422 FastAPI validation errors with detail array flattened", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({ detail: [{ loc: ["body", "limit"], msg: "Input should be a valid integer" }] }),
          { status: 422 }
        )
      )
    );
    const res = await POST(post({ category: "all", keyword: "developer", limit: 10 }));
    expect(res.status).toBe(422);
    const data = await res.json();
    expect(data.success).toBe(false);
    expect(data.offline).toBe(false);
    expect(data.error).toBe("body.limit: Input should be a valid integer");
  });

  it("surfaces 500 and 502 errors and preserves normalized sourceResults", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            run_id: "fail-run-1",
            status: "failed",
            error: "upstream 503",
            boards_crawled: 1,
            source_results: [
              { source_id: "arbeitnow", source_name: "Arbeitnow", status: "failed", found: 0, matched: 0, error: "upstream 503" },
            ],
          }),
          { status: 502 }
        )
      )
    );
    const res = await POST(post({ category: "all", keyword: "developer", limit: 10 }));
    expect(res.status).toBe(502);
    const data = await res.json();
    expect(data).toMatchObject({
      success: false,
      offline: false,
      status: "failed",
      runId: "fail-run-1",
      error: "upstream 503",
    });
    expect(data.sourceResults).toEqual([
      { id: "arbeitnow", name: "Arbeitnow", status: "failed", found: 0, matched: 0, error: "upstream 503" },
    ]);

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: "Failed to load sources" }), { status: 500 }))
    );
    const res500 = await POST(post({ category: "all", keyword: "developer", limit: 10 }));
    expect(res500.status).toBe(500);
    expect((await res500.json()).offline).toBe(false);
  });

  it("returns 504 on sidecar timeout instead of offline", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockRejectedValue(new DOMException("The operation was aborted due to timeout", "TimeoutError"))
    );
    const res = await POST(post({ category: "all", keyword: "developer", limit: 10 }));
    expect(res.status).toBe(504);
    const data = await res.json();
    expect(data.success).toBe(false);
    expect(data.offline).toBe(false);
    expect(data.error).toMatch(/timed out/i);
  });

  it("treats ECONNREFUSED AggregateError as offline but ECONNRESET as 502", async () => {
    const connRefused = new TypeError("fetch failed", {
      cause: new AggregateError([Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" })]),
    });
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(connRefused));
    const offlineRes = await POST(post({ category: "all", keyword: "developer", limit: 10 }));
    expect(offlineRes.status).toBe(200);
    expect(await offlineRes.json()).toMatchObject({ success: true, offline: true, count: 0 });

    const connReset = new TypeError("fetch failed", {
      cause: Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" }),
    });
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(connReset));
    const resetRes = await POST(post({ category: "all", keyword: "developer", limit: 10 }));
    expect(resetRes.status).toBe(502);
    expect(await resetRes.json()).toMatchObject({ success: false, offline: false });
  });

  it("returns 502 on invalid JSON or 200 payload reporting failure", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("{bad json", { status: 200 })));
    const badJsonRes = await POST(post({ category: "all", keyword: "developer", limit: 10 }));
    expect(badJsonRes.status).toBe(502);
    expect((await badJsonRes.json()).offline).toBe(false);

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: false, error: "connector boom" }), { status: 200 }))
    );
    const failedOkRes = await POST(post({ category: "all", keyword: "developer", limit: 10 }));
    expect(failedOkRes.status).toBe(502);
    expect(await failedOkRes.json()).toMatchObject({ success: false, offline: false, error: "connector boom" });
  });

  it("preserves runId and unified sourceResults from /ats/crawl", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            ok: true,
            status: "success",
            runId: "ats-run-789",
            jobs: crawledJobs,
            source_results: [
              { id: "acme", name: "Acme", category: "ats", status: "success", found: 2, matched: 2, error: null },
            ],
          }),
          { status: 200 }
        )
      )
    );
    const res = await POST(
      post({
        channel: "ats",
        targetBoards: [{ provider: "greenhouse", token: "acme", companyName: "Acme" }],
        keyword: "engineer",
        limit: 10,
      })
    );
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.runId).toBe("ats-run-789");
    expect(data.boardsCrawled).toBe(1);
    expect(data.sourceResults).toEqual([
      { id: "acme", name: "Acme", category: "ats", status: "success", found: 2, matched: 2, error: null },
    ]);
  });

  it("normalizes legacy source_id/source_name keys to id/name", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            run_id: "legacy-keys",
            jobs: [],
            boards_crawled: 0,
            status: "skipped",
            source_results: [
              { source_id: "greenhouse", source_name: "Greenhouse", status: "skipped", error: "requires a company token" },
            ],
          }),
          { status: 200 }
        )
      )
    );
    const res = await POST(post({ channel: "ats", keyword: "dev", limit: 10 }));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.status).toBe("skipped");
    expect(data.sourceResults).toEqual([
      { id: "greenhouse", name: "Greenhouse", status: "skipped", error: "requires a company token" },
    ]);
  });
});

describe("GET /api/agent/health — uses agentClient", () => {
  const originalToken = process.env.HUNTFLOW_AGENT_TOKEN;

  afterEach(() => {
    vi.unstubAllGlobals();
    if (originalToken === undefined) delete process.env.HUNTFLOW_AGENT_TOKEN;
    else process.env.HUNTFLOW_AGENT_TOKEN = originalToken;
  });

  it("calls AGENT_BASE_URL/health with agentHeaders", async () => {
    process.env.HUNTFLOW_AGENT_TOKEN = "test-secret";
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ status: "ok" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const res = await GET_AGENT_HEALTH();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ online: true, status: "ok" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${AGENT_BASE_URL}/health`);
    expect(init.headers).toEqual({ "X-Huntflow-Token": "test-secret" });
  });
});

describe("scripts/crawler-worker.mjs — treats HTTP and status errors as failures", () => {
  it("warns instead of logging crawl done on 401, 504, and status=failed payloads", () => {
    const workerUrl = pathToFileURL(resolve(process.cwd(), "scripts/crawler-worker.mjs")).href;
    const cases = [
      { status: 401, body: { success: false, error: "bad token" }, expected: "crawl trigger HTTP 401: bad token" },
      { status: 504, body: { success: false, error: "timed out" }, expected: "crawl trigger HTTP 504: timed out" },
      { status: 200, body: { success: true, status: "failed", error: "all boards failed" }, expected: "crawl trigger HTTP 200: all boards failed" },
    ];

    for (const c of cases) {
      const script = [
        `const warnings = [];`,
        `const logs = [];`,
        `console.warn = (...a) => warnings.push(a.join(" "));`,
        `console.log = (...a) => logs.push(a.join(" "));`,
        `globalThis.fetch = async (url) => {`,
        `  if (String(url).includes("/api/worker/status")) {`,
        `    return new Response(JSON.stringify({ success: true, queue: { pending: 0 }, dueSearches: [{ id: "s1", name: "Daily", channel: "all", queryJson: "{}" }] }), { status: 200 });`,
        `  }`,
        `  return new Response(JSON.stringify(${JSON.stringify(c.body)}), { status: ${c.status} });`,
        `};`,
        `const mod = await import(${JSON.stringify(workerUrl)});`,
        `await mod.runOnce();`,
        `process.stdout.write(JSON.stringify({ warnings, logs }));`,
      ].join("\n");

      const out = execFileSync(process.execPath, ["--input-type=module", "-e", script], { encoding: "utf8" });
      const parsed = JSON.parse(out) as { warnings: string[]; logs: string[] };
      expect(parsed.warnings.some((w) => w.includes(c.expected))).toBe(true);
      expect(parsed.logs.some((l) => l.includes("crawl done"))).toBe(false);
    }
  });
});

describe("dedupKey", () => {
  it("prefers a normalized url", () => {
    expect(dedupKey({ url: "HTTPS://Acme.io/Jobs/1  " })).toBe("https://acme.io/jobs/1");
    expect(dedupKey({ url: "https://acme.io/jobs/1", title: "A", company: "B" })).toBe(
      dedupKey({ url: "https://acme.io/jobs/1", title: "Z", company: "Y" })
    );
  });

  it("falls back to normalized title + company when no url", () => {
    expect(dedupKey({ title: "Senior React Engineer", company: "Acme" })).toBe(
      dedupKey({ title: " senior react engineer ", company: "ACME" })
    );
    expect(dedupKey({ title: "Senior React Engineer", company: "Acme" })).not.toBe(
      dedupKey({ title: "Senior React Engineer", company: "Globex" })
    );
  });

  it("treats a missing url differently from a missing title", () => {
    expect(dedupKey({ title: "Role", company: "Co" })).not.toBe(dedupKey({ url: "" }));
  });
});
