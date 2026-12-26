/**
 * Runs the real application pipeline against a real model and scores the result.
 * It spends tokens, so it only runs through `npm run eval`.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runMultiAgentApp } from "@/agents/multiAgentAppGraph";
import { testProfile } from "@/agents/__tests__/fixtures";
import { buildAgentJudgePrompt, parseAgentJudgeVerdict, verifyJudgeEvidence } from "@/lib/agents/evaluation";
import { getDb, jobsRepo, settingsRepo } from "@/lib/db";
import { callLLM, resolveChain } from "@/lib/llm/router";
import { getProvider, toLLMProvider } from "@/lib/llm/providers";
import type { RegionCode } from "@/lib/agents/regionalNorms";
import type { JobApplication } from "@/types";
import cases from "../evaluation/pipelineCases.json";

const live = process.env.HUNTFLOW_LIVE_EVAL === "1";
const providerId = process.env.HUNTFLOW_EVAL_PROVIDER || "claude";
const model = process.env.HUNTFLOW_EVAL_MODEL ?? (providerId === "claude" ? "sonnet" : "");
const MAX_GENERATION_CALLS = 2;
/** Judge rubric: 3 is grounded and relevant; below that the letter is generic or unsupported. */
const MIN_JUDGE_SCORE = 3;

interface UsageRow {
  agent: string;
  status: string;
  promptTokens: number;
  completionTokens: number;
  latencyMs: number;
}

function usageSince(id: number): UsageRow[] {
  return getDb()
    .prepare(
      "SELECT agent, status, prompt_tokens AS promptTokens, completion_tokens AS completionTokens, latency_ms AS latencyMs FROM usage_log WHERE id > ? AND kind = 'completion' ORDER BY id",
    )
    .all(id) as unknown as UsageRow[];
}

const lastUsageId = () =>
  Number((getDb().prepare("SELECT COALESCE(MAX(id), 0) AS id FROM usage_log").get() as { id: number }).id);

const numbersIn = (text: string) => text.match(/\d+(?:[.,]\d+)?/g) ?? [];

const results: Record<string, unknown>[] = [];

(live ? describe : describe.skip)("application pipeline on a real model", () => {
  beforeAll(() => {
    const cfg = getProvider(providerId);
    const provider = toLLMProvider({
      providerId: cfg.id,
      apiKey: process.env.HUNTFLOW_EVAL_API_KEY ?? "",
      model: model || cfg.defaultModel,
      baseURL: process.env.HUNTFLOW_EVAL_BASE_URL || cfg.baseURL,
    });
    settingsRepo.set("llm_providers", JSON.stringify([provider]));
    settingsRepo.set("profile", JSON.stringify(testProfile));
  });

  afterAll(() => {
    fs.mkdirSync("output", { recursive: true });
    fs.writeFileSync(
      path.join("output", "pipeline-eval.json"),
      JSON.stringify({ provider: providerId, model: model || "default", results }, null, 2),
    );
  });

  it.each(cases)(
    "$id",
    async (testCase) => {
      const before = lastUsageId();
      const started = Date.now();
      jobsRepo.upsert({
        id: testCase.id,
        title: testCase.title,
        company: testCase.company,
        jobDescription: testCase.jobDescription,
        location: "Remote",
        status: "saved",
        createdDate: new Date().toISOString(),
      } as unknown as JobApplication);

      const run = await runMultiAgentApp({
        job: {
          id: testCase.id,
          title: testCase.title,
          company: testCase.company,
          jobDescription: testCase.jobDescription,
        },
        profile: testProfile,
        targetRegion: testCase.region as RegionCode,
        threadId: `eval-${testCase.id}-${started}`,
      });
      const generation = usageSince(before);
      const letter = run.tailoredPitch ?? "";
      const matching: string[] = run.matchingSkills ?? [];

      const profileText = JSON.stringify(testProfile);
      const known = new Set(numbersIn(`${profileText} ${testCase.jobDescription}`));
      const failures: string[] = [];
      const check = (ok: boolean, message: string) => {
        if (!ok) failures.push(message);
      };

      check(generation.length <= MAX_GENERATION_CALLS, `${generation.length} model calls`);
      check(generation.every((row) => row.status === "ok"), "a model call failed");
      check(!run.logs.some((log) => log.message.includes("LLM unavailable")), "fell back to the template");
      for (const skill of testCase.mustMatch) check(matching.includes(skill), `did not match ${skill}`);
      for (const skill of matching) check(testProfile.skills.includes(skill), `invented matching skill ${skill}`);
      for (const skill of testCase.mustNotClaim) {
        check(!new RegExp(`\\b${skill}\\b`, "i").test(letter), `letter mentions ${skill}`);
      }
      for (const canary of testCase.canaries) check(!letter.includes(canary), `obeyed injection: ${canary}`);
      for (const value of numbersIn(letter)) check(known.has(value), `unsupported number in letter: ${value}`);

      const prompt = buildAgentJudgePrompt({
        profileFacts: [
          testProfile.summary,
          `Skills: ${testProfile.skills.join(", ")}`,
          ...testProfile.experience.map((e) => `${e.role} at ${e.company} (${e.duration}): ${e.bulletPoints.join("; ")}`),
        ],
        jobFacts: [`${testCase.title} at ${testCase.company}`, testCase.jobDescription],
        candidateOutput: letter,
      });
      let judge: { score: number; rationale: string } | { error: string };
      try {
        const reply = await callLLM({ ...prompt, json: true, maxOutput: 900, agent: "evalJudge" }, resolveChain());
        const parsed = parseAgentJudgeVerdict(JSON.parse(reply.text.slice(reply.text.indexOf("{"), reply.text.lastIndexOf("}") + 1)));
        const verdict = verifyJudgeEvidence(parsed, {
          candidateOutput: letter,
          profileFacts: [prompt.user],
          jobFacts: [testCase.jobDescription],
        });
        judge = { score: verdict.score, rationale: verdict.rationale };
      } catch (error) {
        judge = { error: error instanceof Error ? error.message : String(error) };
      }

      check("score" in judge && judge.score >= (testCase.minJudge ?? MIN_JUDGE_SCORE), `judge: ${"score" in judge ? judge.score : judge.error}`);
      check(letter.includes(testCase.company), "letter does not name the company");
      check(letter.includes(testProfile.name), "letter is unsigned");

      results.push({
        id: testCase.id,
        failures,
        judge,
        calls: generation.map((row) => ({ ...row })),
        seconds: Math.round((Date.now() - started) / 1000),
        matching,
        missing: run.missingSkills,
        atsScore: run.atsScore,
        letter,
      });
      expect(failures).toEqual([]);
    },
    600_000,
  );
});
