import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { escapeLatex, mdToLatex } from "@/lib/pdf/sanitize";
import { parseLatexLog } from "@/lib/pdf/compileLatex";
import { renderTypstResume } from "@/lib/pdf/typstRenderer";
import { checkApiRequest } from "@/lib/requestGuard";
import { settingsRepo } from "@/lib/db";
import { POST as POST_TYPST } from "@/app/api/resume/compile-typst/route";
import { POST as POST_RESUME_AGENT } from "@/app/api/resume/agent/route";
import { POST as POST_CRAWL } from "@/app/api/crawl/route";
import * as resumeAgentMod from "@/agents/resumeAgent";

describe("Phase 3 — LaTeX, Typst, requestGuard & crawl contracts", () => {
  const originalFetch = globalThis.fetch;
  const origInternalHosts = process.env.HUNTFLOW_ALLOWED_INTERNAL_HOSTS;
  const origAgentToken = process.env.HUNTFLOW_AGENT_TOKEN;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    if (origInternalHosts === undefined) delete process.env.HUNTFLOW_ALLOWED_INTERNAL_HOSTS;
    else process.env.HUNTFLOW_ALLOWED_INTERNAL_HOSTS = origInternalHosts;
    if (origAgentToken === undefined) delete process.env.HUNTFLOW_AGENT_TOKEN;
    else process.env.HUNTFLOW_AGENT_TOKEN = origAgentToken;
  });

  it("escapeLatex escapes in a single pass without double-escaping braces", () => {
    expect(escapeLatex("a\\b & 10% {x}")).toBe("a\\textbackslash{}b \\& 10\\% \\{x\\}");
  });

  it("mdToLatex closes enumerate and itemize lists properly", () => {
    const tex = mdToLatex("1. First\n2. Second\n- Bullet\n- Next");
    expect(tex).toContain("\\begin{enumerate}");
    expect(tex).toContain("\\end{enumerate}");
    expect(tex).toContain("\\begin{itemize}");
    expect(tex).toContain("\\end{itemize}");
    expect(tex.indexOf("\\end{enumerate}")).toBeLessThan(tex.indexOf("\\begin{itemize}"));
  });

  it("parseLatexLog ignores benign font-shape undefined warnings but catches fatal control sequences", () => {
    const benign = "LaTeX Font Warning: Font shape `T1/ptm/bx/sc' undefined\nusing `T1/ptm/bx/n' instead.";
    expect(parseLatexLog(benign)).toEqual([]);

    const fatal = "! Undefined control sequence.\nl.12 \\madeupcommand";
    const parsed = parseLatexLog(fatal);
    expect(parsed.length).toBeGreaterThan(0);
    expect(parsed[0]).toMatch(/Undefined control sequence/i);
  });

  it("typstRenderer emits valid tuple fonts, no raw #if quote interpolation, and clean header/tech syntax", () => {
    const markup = renderTypstResume("classic-ats", {
      header: {
        name: "Samira Ben Ali",
        title: "",
        email: "",
        phone: "",
        location: "",
        linkedin: "",
        github: "",
        portfolio: "",
      },
      experience: [
        {
          role: "Engineer",
          company: 'Acme "Quoted" Inc',
          duration: "2024",
          bullets: ["Shipped APIs"],
        },
      ],
      education: [
        {
          degree: "MSc",
          school: 'Test "School"',
          year: "2022",
        },
      ],
      projects: [
        {
          name: "Huntflow",
          tech: "Next.js, Typst",
          bullets: ["Fast PDF preview"],
        },
      ],
    });
    expect(markup).not.toContain("sans-serif");
    expect(markup).toContain('("Manrope", "Liberation Sans", "DejaVu Sans")');
    expect(markup).not.toContain('#if "');
    expect(markup).not.toMatch(/\[Samira Ben Ali\] \\/);
    expect(markup).toContain("(Next.js, Typst)");
  });

  it("POST /api/resume/compile-typst returns honest pdfAvailable flag", async () => {
    const req = new NextRequest("http://127.0.0.1:3000/api/resume/compile-typst", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        templateId: "classic-ats",
        content: {
          header: {
            name: "Dana",
            title: "Engineer",
            email: "dana@example.com",
            phone: "",
            location: "",
            linkedin: "",
            github: "",
            portfolio: "",
          },
          summary: "Systems engineer.",
        },
      }),
    });
    const res = await POST_TYPST(req);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; success: boolean; typstMarkup: string; pdfAvailable: boolean; unavailableReason?: string };
    expect(body.ok).toBe(true);
    expect(body.success).toBe(true);
    expect(body.typstMarkup).toContain("Dana");
    expect(typeof body.pdfAvailable).toBe("boolean");
    if (!body.pdfAvailable) {
      expect(body.unavailableReason).toMatch(/Typst CLI/i);
    }
  });

  it("POST /api/resume/agent forwards real Error objects to routeError", async () => {
    vi.spyOn(resumeAgentMod, "runResumeAgent").mockRejectedValueOnce(new Error("resume boom"));
    const req = new NextRequest("http://127.0.0.1:3000/api/resume/agent", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ task: "draft", kind: "resume", templateId: "classic-ats", profile: { name: "A" } }),
    });
    const res = await POST_RESUME_AGENT(req);
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(JSON.stringify(body)).toContain("resume boom");
  });

  it("requestGuard allows allowlisted internal host only with matching X-Huntflow-Token", () => {
    process.env.HUNTFLOW_ALLOWED_INTERNAL_HOSTS = "web";
    process.env.HUNTFLOW_AGENT_TOKEN = "secret-worker-token";

    expect(checkApiRequest("POST", new Headers({ host: "web:3000" }))).toBe("Forbidden host");
    expect(
      checkApiRequest("POST", new Headers({ host: "web:3000", "x-huntflow-token": "wrong-token" }))
    ).toBe("Forbidden host");
    expect(
      checkApiRequest("POST", new Headers({ host: "web:3000", "x-huntflow-token": "secret-worker-token" }))
    ).toBeNull();
  });

  it("POST /api/crawl uses full targetTitle as default keyword and forwards client runId", async () => {
    settingsRepo.set(
      "profile",
      JSON.stringify({
        name: "Dana",
        email: "dana@example.com",
        phone: "",
        location: "Remote",
        summary: "",
        targetTitle: "Senior Platform Engineer",
        skills: ["TypeScript"],
        experience: [],
        education: [],
      })
    );
    let capturedBody: Record<string, unknown> = {};
    globalThis.fetch = vi.fn().mockImplementation(async (_url, init) => {
      capturedBody = JSON.parse(String(init?.body ?? "{}"));
      return new Response(
        JSON.stringify({
          run_id: capturedBody.run_id,
          status: "success",
          jobs: [],
          boards_crawled: 1,
          source_results: [],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }) as typeof fetch;

    const req = new NextRequest("http://127.0.0.1:3000/api/crawl", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ channel: "ats", runId: "run_client_12345" }),
    });
    const res = await POST_CRAWL(req);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { runId: string };
    expect(capturedBody.keyword).toBe("Senior Platform Engineer");
    expect(capturedBody.run_id).toBe("run_client_12345");
    expect(body.runId).toBe("run_client_12345");
  });
});
