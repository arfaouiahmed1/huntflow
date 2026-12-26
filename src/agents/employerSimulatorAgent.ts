import { UserProfile, JobApplication, TailoredDocuments, EmployerReview, CompanyResearch } from "@/types";
import { LLMSettings } from "@/lib/llm/providers";
import { generateJSON } from "@/lib/llm/client";
import { buildProfileContext, buildJobContext, extractJdTerms, SYSTEM_PREAMBLE, JSON_RULE } from "@/lib/prompts/commonPrompts";
import { executeCompanyIntelTool } from "@/lib/agents/tools/multiAgentTools";
import { sanitizeJobDescription } from "@/lib/security/jdSanitizer";
import { sanitizeProfileForLLM } from "@/lib/agents/piiSanitizer";
import { UNTRUSTED_DATA_INSTRUCTION, wrapUntrustedData } from "@/lib/agents/promptSafety";

export interface EmployerSimulatorInput {
  job: Pick<JobApplication, "id" | "title" | "company" | "location" | "jobDescription" | "url" | "multiAgentOutputs">;
  profile: UserProfile;
  documents?: TailoredDocuments;
  llmSettings?: LLMSettings | null;
}

/** An EmployerReview that may be a deterministic fallback; callers must not present fallback scores as an AI estimate. */
export type EmployerReviewResult = EmployerReview & { fallback?: true; fallbackReason?: string };

function companyIntelFromResearch(research: CompanyResearch | undefined): EmployerReview["companyIntel"] {
  if (!research) return undefined;
  const fact = (label: string) => research.facts.find((item) => item.label === label)?.value;
  const postingFact = (label: string) => (fact(label) || "").split(",").map((value) => value.trim()).filter(Boolean);
  return {
    history: research.summary,
    headquarters: fact("Headquarters"),
    foundingYear: fact("Founded"),
    stage: fact("Organization type"),
    products: [],
    techStack: postingFact("Technologies named in posting"),
    cultureSignals: postingFact("Culture language in posting"),
    research,
  };
}

/**
 * Deterministic review used when the AI review is unavailable. It reports only
 * measured keyword overlap: acceptanceProbability is 0 (not estimated), the
 * verdict is a neutral placeholder, and no praise is invented. `fallback: true`
 * tells the UI to show these as "unavailable".
 */
export function employerReviewFallback(
  job: Pick<JobApplication, "title" | "company" | "location" | "jobDescription">,
  profile: UserProfile,
  research?: CompanyResearch,
  reason = "AI review unavailable",
): EmployerReviewResult {
  const terms = extractJdTerms(job.jobDescription, profile.skills);
  const matched = terms.filter((t) => t.inResume).map((t) => t.term);
  const missing = terms.filter((t) => !t.inResume).map((t) => t.term);

  return {
    acceptanceProbability: 0,
    atsPassScore: terms.length ? Math.round((matched.length / terms.length) * 100) : 0,
    verdict: "possible_callback",
    fallback: true,
    fallbackReason: reason,
    strengths: matched.length ? [`Posting terms found in your profile: ${matched.slice(0, 5).join(", ")}.`] : [],
    riskFactors: missing.slice(0, 3).map((m) => `Posting term not found in your profile: ${m}.`),
    actionableFixes: missing.slice(0, 3).map((m) => `If you have real experience with ${m}, state it explicitly in the resume.`),
    companyIntel: companyIntelFromResearch(research),
    reviewedAt: new Date().toISOString(),
  };
}

export async function runEmployerSimulator(input: EmployerSimulatorInput): Promise<EmployerReviewResult> {
  const { job, profile, documents, llmSettings } = input;
  const sanitizedJob = {
    ...job,
    jobDescription: sanitizeJobDescription(job.jobDescription ?? "").cleanText,
  };
  const { sanitizedProfile } = sanitizeProfileForLLM(profile);
  let research = job.multiAgentOutputs?.companyResearch;
  if (!research) {
    try {
      const companyIntel = await executeCompanyIntelTool({
        company: sanitizedJob.company,
        jobDescription: sanitizedJob.jobDescription,
        jobUrl: sanitizedJob.url,
      });
      research = companyIntel.research;
    } catch {
      research = undefined;
    }
  }

  const docContext = documents
    ? `
SUBMITTED DOCUMENTS:
${wrapUntrustedData(
  "submitted_documents",
  `- Tailored Resume: ${documents.tailoredResume ? documents.tailoredResume.slice(0, 1500) : "(Not attached)"}\n- Cover Letter: ${documents.coverLetter ? documents.coverLetter.slice(0, 800) : "(Not attached)"}`,
)}
`
    : "";

  const researchBlock = wrapUntrustedData(
    "web_research",
    `${research?.facts.map((item) => `- ${item.label}: ${item.value} [${item.sourceIds.join(", ")}]`).join("\n") || "No verified company facts available."}\nSources:\n${research?.sources.map((source) => `- [${source.id}] ${source.title}: ${source.url}`).join("\n") || "None."}`,
  );

  const system = `${SYSTEM_PREAMBLE}
You are an executive hiring strategist and senior technical recruiter evaluating a job application.
You cannot browse. Evaluate the candidate only from the supplied profile, job posting, documents, and verified research block. Never invent company facts.

${UNTRUSTED_DATA_INSTRUCTION}

${JSON_RULE}`;

  const user = `${buildProfileContext(sanitizedProfile)}

${wrapUntrustedData("job_posting", buildJobContext(sanitizedJob))}
${docContext}

VERIFIED COMPANY RESEARCH (may be empty; every statement includes source IDs):
${researchBlock}

TASK: Evaluate this candidate's application papers for the role at ${sanitizedJob.company} (location: ${sanitizedJob.location || "Global"}).
Respond as JSON:
- "acceptanceProbability": integer 0-100 (estimated % probability candidate gets invited to an interview).
- "atsPassScore": integer 0-100 (ATS keyword & formatting parser score).
- "verdict": "interview_likely" (score >= 80) | "possible_callback" (55-79) | "likely_reject" (< 55).
- "strengths": string[] — 3 concrete reasons this application stands out to a recruiter.
- "riskFactors": string[] — 3 red flags or gaps that decrease callback odds.
- "actionableFixes": string[] — 3 specific edits to candidate documents. Do not claim a numeric boost.`;

  let res: EmployerReview;
  try {
    res = await generateJSON<EmployerReview>(llmSettings, system, user, "employer-simulator");
  } catch (err) {
    return employerReviewFallback(job, profile, research, err instanceof Error ? err.message : String(err));
  }
  const VERDICTS: EmployerReview["verdict"][] = ["interview_likely", "possible_callback", "likely_reject"];
  if (!Number.isFinite(res?.acceptanceProbability) || !Number.isFinite(res?.atsPassScore) || !VERDICTS.includes(res.verdict)) {
    return employerReviewFallback(job, profile, research, "AI review returned incomplete scores");
  }
  const cleanArr = (v: unknown, max = 5): string[] =>
    Array.isArray(v) ? v.slice(0, max).map((s) => String(s).slice(0, 400)).filter(Boolean) : [];
  return {
    acceptanceProbability: Math.min(98, Math.max(0, Math.round(res.acceptanceProbability))),
    atsPassScore: Math.min(100, Math.max(0, Math.round(res.atsPassScore))),
    verdict: res.verdict,
    strengths: cleanArr(res.strengths),
    riskFactors: cleanArr(res.riskFactors),
    actionableFixes: cleanArr(res.actionableFixes),
    companyIntel: companyIntelFromResearch(research),
    reviewedAt: new Date().toISOString(),
  };
}
