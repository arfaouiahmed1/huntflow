import { describe, it, expect, vi } from "vitest";
import { runResumeAgentLoop } from "@/agents/resumeAgent";
import { PdfError } from "@/lib/pdf/compileLatex";
import { testProfile } from "./fixtures";

vi.mock("@/lib/llm/router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/llm/router")>();
  return { ...actual, callLLMJSON: vi.fn(), callLLM: vi.fn(), resolveChain: vi.fn(() => []) };
});
vi.mock("@/lib/pdf/compileLatex", async (orig) => ({
  ...(await orig<typeof import("@/lib/pdf/compileLatex")>()),
  compileWithSynctex: vi.fn().mockRejectedValue(
    new (await orig<typeof import("@/lib/pdf/compileLatex")>()).PdfError("No LaTeX engine found (pdflatex/xelatex/lualatex)."),
  ),
}));

describe("runResumeAgentLoop without a LaTeX engine", () => {
  it("fails clearly: no fake token, never approved, no patch loop", async () => {
    const events: string[] = [];
    const res = await runResumeAgentLoop(
      {
        task: "draft",
        kind: "resume",
        templateId: "classic-ats",
        profile: testProfile,
        llmSettings: null,
        initialTex: "\\documentclass{article}\\begin{document}Hi\\end{document}",
      },
      (e) => events.push(e.type),
    );
    expect(res.approved).toBe(false);
    expect(res.token).toBeUndefined();
    expect(res.error).toBe("LaTeX engine not installed");
    expect(res.attempts).toBe(1);
    expect(events).not.toContain("patch");
    expect(events).toContain("error");
    expect(PdfError).toBeDefined();
  });
});
