import { z } from "zod";
import { detectAtsVendor, runVendorChecks } from "@/lib/ats/vendors";
import { LLMSettings } from "@/lib/llm/providers";
import { extractJdTerms, termMatchesText } from "@/lib/prompts";
import { getRegionalRules, RegionCode } from "../regionalNorms";
import { RESUME_TEMPLATES } from "@/lib/pdf/resumeTemplates";
import { analyzeAts } from "@/lib/ats/analyze";
import { generateJSON } from "@/lib/llm/client";
import { salaryIntelPrompt } from "@/lib/prompts/multiAgentPrompts";
import { researchCompany } from "@/lib/agents/companyResearch";
import { AGENT_BASE_URL, agentHeaders } from "@/lib/agentClient";
import { resolveChain, callLLMJSON } from "@/lib/llm/router";
import { PRINCIPLES_BLOCK } from "@/lib/prompts/principles";
import {
  getCompanyResearchFromCache,
  setCompanyResearchCache,
  normalizeCompanyKey,
  extractCompanyDomain,
} from "@/lib/agents/companyIntelCache";
import type { CompanyResearch } from "@/types";
import { sanitizeJobDescription } from "@/lib/security/jdSanitizer";
import { UNTRUSTED_DATA_INSTRUCTION, wrapUntrustedData } from "@/lib/agents/promptSafety";
function isValidStarSnippet(snippet: string): boolean {
  if (!snippet || snippet.length < 20) return false;
  if (/All Regions|Argentina|Australia|Belgium.*\(fr\).*Belgium.*\(nl\)/i.test(snippet)) return false;
  return /STAR|interview|question|behavioral|situation.*task.*action|competency/i.test(snippet);
}
function isValidSalarySnippet(snippet: string): boolean {
  if (!snippet || snippet.length < 20) return false;
  if (/All Regions|Argentina|Australia|Belgium.*\(fr\).*Belgium.*\(nl\)/i.test(snippet)) return false;
  return /salary|compensation|glassdoor|levels\.fyi|pay|market|range/i.test(snippet);
}

/* ------------------------------------------------------------------ *
 * Zod Schemas for Multi-Agent Tools
 * ------------------------------------------------------------------ */

export const CompanyIntelSchema = z.object({
  company: z.string(),
  jobDescription: z.string(),
  jobUrl: z.string().optional(),
});

export const ResumeCVTailorSchema = z.object({
  jobTitle: z.string(),
  company: z.string(),
  jobDescription: z.string(),
  region: z.string().default("US"),
  userSkills: z.array(z.string()),
});

export interface AgentObservation {
  status: "success" | "warning" | "error";
  summary: string;
  next_actions: string[];
  artifacts: string[];
}

export interface ResumeCVTailorResult {
  success: boolean;
  matchingSkills: string[];
  missingSkills: string[];
  recommendedTemplate: string;
  templateMeta: (typeof RESUME_TEMPLATES)[number];
  llmUsed: boolean;
  llmReasoning: string | null;
  cultureKeywords: string[];
  vaultHitsCount: number;
  fallbackUsed: boolean;
  observation?: AgentObservation;
}

export const LetterTailorSchema = z.object({
  jobTitle: z.string(),
  company: z.string(),
  jobDescription: z.string(),
  region: z.string().default("US"),
  kind: z.enum(["cover_letter", "motivation_letter"]).optional().default("cover_letter"),
  userSkills: z.array(z.string()).optional(),
  summary: z.string().optional(),
});

export const InterviewPrepSchema = z.object({
  jobTitle: z.string(),
  company: z.string(),
  jobDescription: z.string(),
});

export const SalaryIntelSchema = z.object({
  jobTitle: z.string(),
  company: z.string(),
  location: z.string().optional(),
  region: z.string().optional(),
  jobDescription: z.string().optional(),
});

export const AtsAuditSchema = z.object({
  jobUrl: z.string().optional(),
  templateId: z.string().optional(),
  resumeText: z.string(),
  jobDescription: z.string(),
  atsType: z.string().default("generic"),
});

/* ------------------------------------------------------------------ *
 * Tool Execution Handlers
 * ------------------------------------------------------------------ */

/** Detect an ATS vendor when the posting names it; otherwise "generic". */
function detectAtsType(jd: string): string {
  const lower = jd.toLowerCase();
  if (/greenhouse/i.test(lower)) return "greenhouse";
  if (/lever/i.test(lower)) return "lever";
  if (/workday/i.test(lower)) return "workday";
  if (/taleo|oracle recruiting/i.test(lower)) return "taleo";
  if (/ashby/i.test(lower)) return "ashby";
  return "generic";
}

/** Derive culture signals from the posting itself instead of hardcoding. */
function cultureKeywordsFromJd(jd: string): string[] {
  const lower = jd.toLowerCase();
  const signals: string[] = [];
  if (/remote|distributed|async|work from home|wfh/i.test(lower)) signals.push("Remote-first");
  if (/hybrid|flexible schedule|flexible work/i.test(lower)) signals.push("Hybrid / flexible");
  if (/fast.paced|agile|sprint|velocity|move fast/i.test(lower)) signals.push("Fast-paced");
  if (/startup|seed|series|scale.?up|pre.?ipo/i.test(lower)) signals.push("Startup / scale-up");
  if (/enterprise|fortune|large.?(company|org)/i.test(lower)) signals.push("Enterprise");
  if (/collaborat|team|cross.functional|pair|inclusive/i.test(lower)) signals.push("Collaborative");
  if (/ownership|autonom|initiative|self.?driven/i.test(lower)) signals.push("Ownership-driven");
  if (/growth|hiring|expanding|scal/i.test(lower)) signals.push("Growth phase");
  if (/impact|mission|purpose|make a difference/i.test(lower)) signals.push("Impact-focused");
  return signals.slice(0, 6);
}

export async function executeCompanyIntelTool(input: z.infer<typeof CompanyIntelSchema>) {
  const cleanJd = sanitizeJobDescription(input.jobDescription ?? "").cleanText;
  const companyKey = normalizeCompanyKey(input.company, input.jobUrl);
  const cached = getCompanyResearchFromCache(input.company, input.jobUrl);
  if (cached && cached.research) {
    const baseResearch = cached.research as CompanyResearch;
    const researchCopy: CompanyResearch = {
      ...baseResearch,
      facts: [...(baseResearch.facts ?? [])],
      sources: [...(baseResearch.sources ?? [])],
      news: [...(baseResearch.news ?? [])],
      warnings: [...(baseResearch.warnings ?? [])],
    };
    const atsType = detectAtsType(cleanJd);
    const techStack = Array.from(
      new Set(extractJdTerms(cleanJd, []).slice(0, 8).map((term) => term.term)),
    );
    const cultureKeywords = cultureKeywordsFromJd(cleanJd);
    const postingSourceId = researchCopy.sources.some((source) => source.id === "job-posting")
      ? "job-posting"
      : undefined;
    if (postingSourceId && techStack.length) {
      researchCopy.facts.push({
        label: "Technologies named in posting",
        value: techStack.join(", "),
        sourceIds: [postingSourceId],
        confidence: "posting_signal",
      });
    }
    if (postingSourceId && cultureKeywords.length) {
      researchCopy.facts.push({
        label: "Culture language in posting",
        value: cultureKeywords.join(", "),
        sourceIds: [postingSourceId],
        confidence: "posting_signal",
      });
    }
    if (postingSourceId && atsType !== "generic") {
      researchCopy.facts.push({
        label: "ATS named in posting",
        value: atsType,
        sourceIds: [postingSourceId],
        confidence: "posting_signal",
      });
    }
    const organizationType = researchCopy.facts.find((fact) => fact.label === "Organization type")?.value;
    return {
      success: true,
      cached: true,
      logs: [`Cache hit for ${companyKey} (cachedAt: ${new Date(cached.cachedAt).toISOString()})`],
      atsType,
      stage: organizationType,
      techStack,
      cultureKeywords,
      summary: researchCopy.summary || "No verified company overview was available in this research pass.",
      research: researchCopy,
    };
  }

  const logs: string[] = [];
  logs.push(`Cache miss for ${companyKey}; executing live research`);

  let research: CompanyResearch | null = null;
  let fetchError: unknown = null;

  try {
    research = await researchCompany({ company: input.company, jobUrl: input.jobUrl });
  } catch (err) {
    fetchError = err;
    logs.push(`Research failed for ${companyKey}: ${err instanceof Error ? err.message : String(err)}`);
  }

  const needsFallback =
    fetchError !== null ||
    !research ||
    research.status === "unavailable" ||
    (research.warnings ?? []).some((w) => /timed out|timeout|unavailable|network|failed/i.test(w));

  if (needsFallback) {
    const fallbackDomain = extractCompanyDomain(input.jobUrl);
    if (fallbackDomain) {
      logs.push(`Attempting domain fallback for ${fallbackDomain}`);
      const domainCached = getCompanyResearchFromCache(fallbackDomain, input.jobUrl);
      if (domainCached && domainCached.research) {
        logs.push(`Domain fallback cache hit for ${fallbackDomain}`);
        research = domainCached.research as CompanyResearch;
        fetchError = null;
      } else {
        try {
          const fallbackResearch = await researchCompany({ company: fallbackDomain, jobUrl: input.jobUrl });
          if (fallbackResearch) {
            if (fallbackResearch.status !== "unavailable") {
              research = fallbackResearch;
              fetchError = null;
              logs.push(`Domain fallback research succeeded for ${fallbackDomain}`);
              try {
                setCompanyResearchCache(fallbackDomain, fallbackResearch, input.jobUrl);
                setCompanyResearchCache(input.company, fallbackResearch, input.jobUrl);
              } catch {
                // ignore cache persistence failure
              }
            } else {
              logs.push(`Domain fallback returned status: ${fallbackResearch.status}`);
              if (!research && fallbackResearch) research = fallbackResearch;
            }
          }
        } catch (fbErr) {
          logs.push(
            `Domain fallback failed for ${fallbackDomain}: ${fbErr instanceof Error ? fbErr.message : String(fbErr)}`,
          );
        }
      }
    } else {
      logs.push(`No domain available for fallback`);
    }
  }

  if (!research) {
    const retrievedAt = new Date().toISOString();
    const failureResearch: CompanyResearch = {
      company: input.company,
      status: "partial",
      facts: [],
      news: [],
      sources: [],
      warnings: [
        ...logs,
        `Research failed and fallback did not recover: ${fetchError instanceof Error ? fetchError.message : String(fetchError)}`,
      ],
      researchedAt: retrievedAt,
    };
    const atsType = detectAtsType(cleanJd);
    const techStack = Array.from(
      new Set(extractJdTerms(cleanJd, []).slice(0, 8).map((term) => term.term)),
    );
    const cultureKeywords = cultureKeywordsFromJd(cleanJd);
    return {
      success: true,
      cached: false,
      logs,
      atsType,
      stage: undefined,
      techStack,
      cultureKeywords,
      summary: "No verified company overview was available in this research pass.",
      research: failureResearch,
    };
  }

  try {
    setCompanyResearchCache(input.company, research, input.jobUrl);
    logs.push(`Research stored in cache for ${companyKey}`);
  } catch {
    // ignore persistence errors
  }

  const atsType = detectAtsType(cleanJd);
  const techStack = Array.from(
    new Set(extractJdTerms(cleanJd, []).slice(0, 8).map((term) => term.term)),
  );
  const cultureKeywords = cultureKeywordsFromJd(cleanJd);
  const augmentedResearch: CompanyResearch = {
    ...research,
    facts: [...research.facts],
    sources: [...research.sources],
    news: [...research.news],
    warnings: [...(research.warnings ?? [])],
  };
  const postingSourceId = augmentedResearch.sources.some((source) => source.id === "job-posting")
    ? "job-posting"
    : undefined;
  if (postingSourceId && techStack.length) {
    augmentedResearch.facts.push({
      label: "Technologies named in posting",
      value: techStack.join(", "),
      sourceIds: [postingSourceId],
      confidence: "posting_signal",
    });
  }
  if (postingSourceId && cultureKeywords.length) {
    augmentedResearch.facts.push({
      label: "Culture language in posting",
      value: cultureKeywords.join(", "),
      sourceIds: [postingSourceId],
      confidence: "posting_signal",
    });
  }
  if (postingSourceId && atsType !== "generic") {
    augmentedResearch.facts.push({
      label: "ATS named in posting",
      value: atsType,
      sourceIds: [postingSourceId],
      confidence: "posting_signal",
    });
  }
  const organizationType = augmentedResearch.facts.find((fact) => fact.label === "Organization type")?.value;

  return {
    success: true,
    cached: false,
    logs,
    atsType,
    stage: organizationType,
    techStack,
    cultureKeywords,
    summary: augmentedResearch.summary || "No verified company overview was available in this research pass.",
    research: augmentedResearch,
  };
}

export const REGIONS = ["US", "CA", "UK", "DE", "FR", "CH", "NL", "TN", "EG", "AE", "UAE", "GCC", "SA", "AU", "SG", "JP", "IN", "BR", "MX", "NG", "KE", "ZA", "ES", "INTL"] as const;

export async function executeResumeCVTailorTool(
  input: z.infer<typeof ResumeCVTailorSchema>,
  settings?: LLMSettings | null
): Promise<ResumeCVTailorResult> {
  const cleanJd = sanitizeJobDescription(input.jobDescription ?? "").cleanText;
  const fallbackTerms = extractJdTerms(cleanJd, input.userSkills);
  const fallbackMatching = fallbackTerms.filter((t) => t.inResume).map((t) => t.term);
  const fallbackMissing = fallbackTerms.filter((t) => !t.inResume).map((t) => t.term);
  const regionCode = (input.region || "US").toUpperCase() as RegionCode;
  const rules = getRegionalRules(regionCode);
  // Guard: recommendedTemplate MUST exist in RESUME_TEMPLATES (per skill + contract); validated deterministically
  const candidateId = rules.recommendedTemplate;
  const template = RESUME_TEMPLATES.find((t) => t.id === candidateId) ?? RESUME_TEMPLATES[0];
  const cultureKeywords = cultureKeywordsFromJd(cleanJd);

  let vaultSnippets: string[] = [];
  try {
    const { searchVault } = await import("@/lib/vault");
    const q = `${input.jobTitle} ${input.company} ${cleanJd.slice(0, 800)}`.trim();
    if (q) {
      const hits = await searchVault(q, 3, undefined, { expand: false });
      if (hits.length) {
        vaultSnippets = hits.map(
          (h) => `${sanitizeJobDescription(h.text.slice(0, 240).replace(/\s+/g, " ").trim()).cleanText} [${h.docName}#${h.chunkIndex} ${h.model}]`
        );
      }
    }
  } catch {
    vaultSnippets = [];
  }

  let llmUsed = false;
  let llmReasoning: string | null = null;
  let matchingSkills = fallbackMatching;
  let missingSkills = fallbackMissing;

  try {
    const chain = resolveChain(settings ?? null);
    if (chain.length > 0) {
      const system = `${PRINCIPLES_BLOCK}

ROLE: You are a senior ATS resume tailoring analyst and 2025 hiring strategist. You map JD requirements to verified candidate skills with strict anti-hallucination discipline.

CONTEXT: You receive jobTitle, company, jobDescription (4000 chars), userSkills (verified profile.skills array), vaultHits (up to 3 passages with [docName#chunk model] citations), cultureKeywords (JD-derived signals), region + templateHint, regionalRules (mandatorySections/restrictedFields/template), fallbackTerms (extractJdTerms). Your output drives ATS score, CORE headers (summary/experience/education/skills), keyword coverage, and template selection. You are the gating step before letterTailor/interviewPrep.

CONSTRAINTS:
- Stay grounded in profile.skills/vault/jobDescription — every matchingSkills entry MUST be verbatim from userSkills (or semantic equivalence with evidence, e.g., Next.js matches Next, but still output the userSkills spelling).
- Forbid hallucinated skills/metrics — never invent a skill not in userSkills, never invent a metric/project not in vaultHits/jobDescription.
- Require verbatim evidence: matching rationale must be traceable to JD term + vault or JD text; missingSkills must be JD terms absent from userSkills.
- Respect regionalNorms template: keep recommendedTemplate exactly as provided; do not switch templates; your skills classification must not violate restrictedFields.
- Be flagged by ruthless judge if generic: generic "Tailored resume for Senior Engineer" without citing JD terms + userSkills is score 1; deterministic legitAtsTest will cap resume at 2 if CORE headers missing or keyword coverage low.
- Chain-of-thought: first extract JD terms, second check each against userSkills (case-insensitive semantic match), third validate disjoint sets, fourth produce JSON.

JSON SCHEMA — respond JSON ONLY (no markdown):
{
  "matchingSkills": string[], // 0-12, SUBSET of userSkills case-insensitive, deduplicated, each maps to JD requirement with evidence
  "missingSkills": string[], // 0-10, JD-required skills ABSENT from userSkills, must NOT overlap matchingSkills (case-insensitive)
  "reasoning": string // 1-2 sentences: match rationale naming 2-3 JD terms and vault evidence, e.g., "Matched React/TypeScript via vault AcmeDoc#2; missing GraphQL not in profile — flagged as gap"
}

ANTI-HALLUCINATION GUARD: Only use skills from userSkills/vault, never invent. matchingSkills must be subset of userSkills (case-insensitive); missingSkills must not overlap matchingSkills. The userSkillSet guard will drop hallucinated terms and fallback will be used — you must prevent them in the first place to avoid fallback. Never hallucinate metrics, employment dates, or companies. If uncertain, classify as missing, not matching.

FEW-SHOT EXAMPLES:
GOOD (userSkills ["React","TypeScript","Node.js"], JD mentions "React, TypeScript, Next.js, GraphQL, AWS"):
Input userSkills ["React","TypeScript","Node.js"], JD asks React/TypeScript/Next.js/GraphQL/AWS, vaultHit "Built Acme design system in React [AcmeDoc#1]"
Output: {"matchingSkills":["React","TypeScript"],"missingSkills":["GraphQL","AWS","Next.js"],"reasoning":"Matched React/TypeScript via vault AcmeDoc#1 against JD frontend stack; Next.js/GraphQL/AWS absent from userSkills — marked missing"}
GOOD semantic equivalence (userSkills has "Next.js", JD says "Next"):
{"matchingSkills":["Next.js"],"missingSkills":["GraphQL"],"reasoning":"Next.js matches JD 'Next' semantically (fallbackTerms shows Next), GraphQL gap remains"}
BAD (hallucinated skill not in userSkills — will be rejected by guard and trigger fallback):
{"matchingSkills":["React","TypeScript","Kubernetes"],"missingSkills":[]} // REJECT — Kubernetes not in userSkills ["React","TypeScript","Node.js"]; matchingSkills must be subset; missingSkills overlaps? empty but hallucinated
BAD (overlap violation):
{"matchingSkills":["React"],"missingSkills":["React","GraphQL"]} // REJECT — React appears in both; missingSkills must not overlap matchingSkills
BAD generic (ruthless judge score 1):
{"matchingSkills":["Leadership","Teamwork"],"missingSkills":[],"reasoning":"Candidate is great fit"} // REJECT — generic, not grounded in JD terms

Respond with valid JSON only — no markdown fences, no commentary.

${UNTRUSTED_DATA_INSTRUCTION}`;
      const user = JSON.stringify(
        {
          jobTitle: input.jobTitle,
          company: input.company,
          jobDescription: wrapUntrustedData("job_description", cleanJd.slice(0, 4000)),
          userSkills: input.userSkills,
          vaultHits: vaultSnippets.length
            ? wrapUntrustedData("vault", vaultSnippets.join("\n"))
            : "No vault evidence available.",
          cultureKeywords: cultureKeywords.length ? cultureKeywords : "None detected",
          region: regionCode,
          templateHint: template.id,
          regionalRules: {
            mandatorySections: rules.mandatorySections,
            restrictedFields: rules.restrictedFields,
            recommendedTemplate: rules.recommendedTemplate,
          },
          fallbackTerms: fallbackTerms.slice(0, 12).map((t) => ({ term: t.term, inResume: t.inResume })),
          instruction:
            "Return JSON with keys: matchingSkills (string[] 0-12), missingSkills (string[] 0-10), reasoning (1-2 sentences). CRITICAL: matchingSkills must be subset of userSkills (case-insensitive); missingSkills must not overlap matchingSkills. Only use skills from userSkills/vault, never invent — every matchingSkill must appear verbatim in userSkills array (allow semantic equivalence like Next.js for Next but output userSkills spelling). Require verbatim evidence from jobDescription/vault for each match. Respect regionalNorms template (do not change templateHint). Prefer semantic equivalence over substring (e.g., 'Next.js' matches 'Next'). Be flagged by ruthless judge if generic — cite JD terms + vault. Chain-of-thought: list JD terms, map to userSkills, validate disjoint, then output JSON.",
        },
        null,
        2
      );
      const raw = await callLLMJSON<Record<string, unknown>>(
        { system, user, agent: "resumeCVTailor", json: true, cache: true, maxOutput: 600 },
        chain
      );
      const rawMatching = Array.isArray((raw as Record<string, unknown>).matchingSkills)
        ? ((raw as Record<string, unknown>).matchingSkills as unknown[])
        : null;
      const rawMissing = Array.isArray((raw as Record<string, unknown>).missingSkills)
        ? ((raw as Record<string, unknown>).missingSkills as unknown[])
        : null;
      if (rawMatching && rawMissing) {
        const cleanList = (arr: unknown[]) =>
          Array.from(new Set(arr.map((v) => String(v).trim()).filter(Boolean))).slice(0, 12);
        let lm = cleanList(rawMatching);
        const lmiss = cleanList(rawMissing).slice(0, 10);
        // Guardrail: matchingSkills must be grounded in verified profile skills — drop any hallucinated term not in userSkills
        const userSkillSet = new Set(input.userSkills.map((s) => s.toLowerCase()));
        const hallucinated = lm.filter((s) => !userSkillSet.has(s.toLowerCase()));
        if (hallucinated.length) {
          lm = lm.filter((s) => userSkillSet.has(s.toLowerCase()));
          // If LLM hallucinated, do not trust its matching list — fall back to deterministic extraction
          if (!lm.length) {
            matchingSkills = fallbackMatching;
            missingSkills = fallbackMissing.filter((s) => !new Set(fallbackMatching.map((x) => x.toLowerCase())).has(s.toLowerCase()));
            llmUsed = false;
            llmReasoning = `Hallucinated skills rejected (${hallucinated.slice(0, 3).join(", ")} not in profile) — fallback used`;
          } else {
            const lowerMatch = new Set(lm.map((s) => s.toLowerCase()));
            const filteredMissing = lmiss.filter((s) => !lowerMatch.has(s.toLowerCase()));
            matchingSkills = lm;
            missingSkills = filteredMissing.length ? filteredMissing : lmiss.filter((s) => !lowerMatch.has(s.toLowerCase()));
            llmUsed = true;
            llmReasoning = typeof (raw as Record<string, unknown>).reasoning === "string" && String((raw as Record<string, unknown>).reasoning).trim()
              ? `${String((raw as Record<string, unknown>).reasoning).slice(0, 280)} [hallucinated filtered: ${hallucinated.slice(0, 2).join(", ")}]`
              : `LLM tailored ${lm.length} matching / ${filteredMissing.length} missing (filtered ${hallucinated.length} hallucinated)`;
          }
        } else {
          const lowerMatch = new Set(lm.map((s) => s.toLowerCase()));
          const filteredMissing = lmiss.filter((s) => !lowerMatch.has(s.toLowerCase()));
          if (lm.length || lmiss.length) {
            matchingSkills = lm.length ? lm : fallbackMatching;
            if (filteredMissing.length) {
              missingSkills = filteredMissing;
            } else if (lmiss.length === 0 && lm.length) {
              missingSkills = fallbackMissing.filter((s) => !lowerMatch.has(s.toLowerCase()));
            } else {
              missingSkills = filteredMissing.length ? filteredMissing : lmiss;
            }
            llmUsed = true;
            if (typeof (raw as Record<string, unknown>).reasoning === "string" && String((raw as Record<string, unknown>).reasoning).trim()) {
              llmReasoning = String((raw as Record<string, unknown>).reasoning).slice(0, 300);
            } else {
              llmReasoning = `LLM tailored ${lm.length} matching / ${filteredMissing.length} missing`;
            }
          }
        }
      }
    }
  } catch {
    llmUsed = false;
    llmReasoning = null;
  }

  // Final hardening per tailored-resume-generator: deduped case-insensitively + grounded (matching in profile, missing in JD)
  const userSkillSetFinal = new Set(input.userSkills.map((s) => s.toLowerCase()));
  const groundedMatching = matchingSkills.filter((s) => userSkillSetFinal.has(s.toLowerCase()));
  const jdLower = cleanJd.toLowerCase();
  // If LLM grounded matching was filtered empty, restore deterministic fallback (prevents empty hallucination-filtered result)
  const effectiveMatching = groundedMatching.length ? groundedMatching : fallbackMatching.filter((s) => userSkillSetFinal.has(s.toLowerCase()));
  const seenLower = new Set(effectiveMatching.map((s) => s.toLowerCase()));
  // Missing must be in JD and not already matched; drop hallucinated missing not present in JD, fallback to deterministic missing
  const jdGroundedMissing = missingSkills.filter((s) => jdLower.includes(s.toLowerCase()));
  const effectiveMissingRaw = jdGroundedMissing.length ? jdGroundedMissing : fallbackMissing.filter((s) => !seenLower.has(s.toLowerCase()));
  const dedupedMissing = effectiveMissingRaw.filter((s) => !seenLower.has(s.toLowerCase()));
  const uniqMatching = Array.from(new Map(effectiveMatching.map((s) => [s.toLowerCase(), s])).values());
  const uniqMissing = Array.from(new Map(dedupedMissing.map((s) => [s.toLowerCase(), s])).values());

  const fallbackUsed = !llmUsed || uniqMatching.length === 0;
  const observation: AgentObservation = {
    status: fallbackUsed ? "warning" : "success",
    summary: `Tailored ${uniqMatching.length} grounded matches and ${uniqMissing.length} skill gaps.`,
    next_actions: fallbackUsed
      ? ["Review deterministic fallback output before using it externally."]
      : ["Review grounded matches and gaps before exporting application materials."],
    artifacts: [`template:${template.id}`],
  };

  return {
    success: true,
    matchingSkills: uniqMatching,
    missingSkills: uniqMissing,
    recommendedTemplate: template.id,
    templateMeta: template,
    llmUsed: llmUsed && uniqMatching.length > 0,
    llmReasoning,
    cultureKeywords,
    vaultHitsCount: vaultSnippets.length,
    fallbackUsed,
    observation,
  };
}

async function scrapeInterviewStarSearch(company: string, jobTitle: string, jdSnippet: string): Promise<string | null> {
  const terms = extractJdTerms(jdSnippet, []).slice(0, 3).map((t) => t.term).join(" ");
  const query = `${company} ${jobTitle} ${terms} STAR interview questions 2025`;
  const searchUrl = `https://duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
  try {
    const res = await fetch(`${AGENT_BASE_URL}/scrape`, {
      method: "POST",
      headers: agentHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ url: searchUrl }),
      signal: AbortSignal.timeout(7000),
    });
    if (res.ok) {
      const data = (await res.json()) as { description?: string; title?: string; [k: string]: unknown };
      const snippet = String(data.description || data.title || "").trim();
      if (snippet && snippet.length > 20) {
        const sliced = snippet.slice(0, 1200);
        if (isValidStarSnippet(sliced)) return sliced;
      }
    }
  } catch {}
  try {
    const wikiUrl = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent("STAR interview method " + jobTitle)}&format=json&origin=*`;
    const res = await fetch(wikiUrl, { signal: AbortSignal.timeout(5000) });
    if (res.ok) {
      const j = (await res.json()) as { query?: { search?: Array<{ snippet?: string }> } };
      const snippets = (j.query?.search ?? [])
        .map((s) => String(s.snippet || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim())
        .filter(Boolean)
        .join(" ")
        .slice(0, 1200);
      if (snippets && isValidStarSnippet(snippets)) return snippets;
    }
  } catch {}
  return null;
}

async function getOrFetchCompanyResearch(company: string, jobUrl?: string): Promise<CompanyResearch | null> {
  const cached = getCompanyResearchFromCache(company, jobUrl);
  if (cached?.research) return cached.research as CompanyResearch;
  try {
    const research = await researchCompany({ company, jobUrl });
    if (research) {
      setCompanyResearchCache(company, research, jobUrl);
    }
    return research;
  } catch {
    return null;
  }
}

export async function executeLetterTailorTool(
  input: z.infer<typeof LetterTailorSchema>,
  settings?: LLMSettings | null
) {
  const cleanJd = sanitizeJobDescription(input.jobDescription ?? "").cleanText;
  const regionCode = (input.region || "US").toUpperCase() as RegionCode;
  const rules = getRegionalRules(regionCode);
  const fallbackSalutation = rules.salutationFormat;
  const fallbackClosing = rules.closingFormat;
  const letterKind = (input.kind || rules.letterKind) as "cover_letter" | "motivation_letter";

  const companyResearch = await getOrFetchCompanyResearch(input.company);

  let llmUsed = false;
  let llmSalutation: string | null = null;
  let llmClosing: string | null = null;
  let llmBody: string | null = null;
  let llmReasoning: string | null = null;

  try {
    const chain = resolveChain(settings ?? null);
    if (chain.length > 0) {
      const researchFacts = companyResearch?.facts.slice(0, 6).map((f) => `${f.label}: ${f.value}`).join("; ") || "No verified company facts in this research pass.";
      const researchSources = companyResearch?.sources.slice(0, 6).map((s) => `${s.title} (${s.url})`).join("; ") || "No external sources verified.";
      const system = `${PRINCIPLES_BLOCK}

ROLE: You are a senior 2025 cover-letter etiquette expert and regional business correspondence specialist.

CONTEXT: You receive regionCode, baseSalutation/baseClosing (deterministic fallback from regionalNorms), company, jobTitle, jobDescription (2000 chars), researchSummary + researchFacts + researchSources from companyResearch (source-backed), sidecarSnippet (2025 etiquette scrape), letterKind. You must produce region-appropriate salutation/closing grounded in these sources, not JD dump. Stay grounded in profile.skills/vault/jobDescription — here, researchSources are your vault equivalent; require verbatim evidence for any company reference. Respect regionalNorms template — salutation/closing must match RegionalRules salutationFormat/closingFormat patterns for the region.

CONSTRAINTS:
- Stay grounded in researchSources/baseSalutation — never invent company financials, founder names, or metrics not in researchFacts.
- Forbid hallucinated skills/metrics — do not claim candidate skills in salutation/closing; keep them formal openings/closings only.
- Require verbatim evidence: if you reference company mission/product, cite a researchFacts label or source title verbatim.
- Respect regionalNorms template: US expects "Dear Hiring Manager," / "Sincerely,"; DE expects "Sehr geehrte Damen und Herren," / "Mit freundlichen Grüßen,"; FR "Madame, Monsieur," etc. Enforce region etiquette.
- Keep salutation and closing each max 90 chars (hard 120), formal, no em dashes, no exclamation, no JD dump.
- Keep letterKind exactly as provided — do not change it.
- Be flagged by ruthless judge if generic: generic "Dear Sir/Madam" for DE when base is "Sehr geehrte..." is score 1.
- Chain-of-thought: verify region, check baseSalutation vs etiquette, ground in research if available, then output.

JSON SCHEMA — respond JSON ONLY:
{
  "salutation": string, // 5-90 chars, formal region-appropriate opening, e.g., "Dear Hiring Manager," (US) or "Sehr geehrte Damen und Herren," (DE)
  "body": string, // optional 2-4 sentences grounded strictly in userSkills, summary, and verified researchFacts — never invent metrics or unverified claims
  "closing": string, // 5-90 chars, formal closing, e.g., "Sincerely," / "Mit freundlichen Grüßen,"
  "reasoning": string // 1 sentence: why this fits region + company, citing source or etiquette rule
}

ANTI-HALLUCINATION GUARD: Only use skills from userSkills/vault, never invent. Only reference company facts present in researchSummary/researchFacts with exact source citation; never hallucinate metrics. Ground every token in provided inputs; if no company research, stay generic but region-correct.

FEW-SHOT EXAMPLES:
GOOD (US, company Acme, research "Acme builds data platforms [TechCrunch 2025]"):
{"salutation":"Dear Hiring Manager,","closing":"Sincerely,","reasoning":"US etiquette prefers Dear Hiring Manager/Sincerely; Acme's data-platform focus from TechCrunch 2025 supports formal direct tone"}
BAD (DE region but US generic — flagged score 1):
{"salutation":"Dear Sir/Madam,","closing":"Best,"} // REJECT — DE expects Sehr geehrte Damen und Herren / Mit freundlichen Grüßen
GOOD (DE, sidecar says "German business letters use Sehr geehrte"):
{"salutation":"Sehr geehrte Damen und Herren,","closing":"Mit freundlichen Grüßen,","reasoning":"DE norm requires Sehr geehrte + Mit freundlichen Grüßen per sidecar 2025 etiquette"}

Respond with valid JSON only — no markdown fences, no commentary.

${UNTRUSTED_DATA_INSTRUCTION}`;
      const user = JSON.stringify(
        {
          region: regionCode,
          baseSalutation: fallbackSalutation,
          baseClosing: fallbackClosing,
          company: input.company,
          jobTitle: input.jobTitle,
          jobDescription: wrapUntrustedData("job_description", cleanJd.slice(0, 2000)),
          researchSummary: companyResearch?.summary
            ? wrapUntrustedData("web_research", sanitizeJobDescription(companyResearch.summary.slice(0, 600)).cleanText)
            : "No summary available.",
          researchFacts: wrapUntrustedData("web_research", sanitizeJobDescription(researchFacts).cleanText),
          researchSources: wrapUntrustedData("web_research", sanitizeJobDescription(researchSources).cleanText),
          userSkills: (input.userSkills ?? []).slice(0, 12),
          candidateSummary: (input.summary ?? "").slice(0, 400),
          letterKind,
          instruction:
            "Return JSON with keys: salutation (string 5-90 chars), body (2-4 concise sentences grounded ONLY in userSkills, candidateSummary, and researchFacts — no invented metrics or employers), closing (string 5-90 chars), reasoning (1 sentence). Respect regionalNorms template (US vs DE etiquette). Keep letterKind exactly.",
        },
        null,
        2
      );
      const raw = await callLLMJSON<Record<string, unknown>>(
        { system, user, agent: "letterTailor", json: true, cache: true, maxOutput: 400 },
        chain
      );
      const s = typeof raw.salutation === "string" ? String(raw.salutation).trim() : "";
      const c = typeof raw.closing === "string" ? String(raw.closing).trim() : "";
      const b = typeof raw.body === "string" ? String(raw.body).trim() : "";
      if (s && c && s.length <= 120 && c.length <= 120) {
        llmSalutation = s;
        llmClosing = c;
        if (b && b.length >= 20 && b.length <= 1200) llmBody = b;
        llmUsed = true;
        if (typeof raw.reasoning === "string" && String(raw.reasoning).trim()) {
          llmReasoning = String(raw.reasoning).slice(0, 300);
        } else {
          llmReasoning = `LLM tailored salutation/closing for ${regionCode} grounded in ${companyResearch?.sources.length ?? 0} sources`;
        }
      }
    }
  } catch {
    llmUsed = false;
    llmReasoning = null;
  }

  return {
    success: true,
    salutation: llmSalutation || fallbackSalutation,
    closing: llmClosing || fallbackClosing,
    ...(llmBody ? { body: llmBody } : {}),
    letterKind,
    llmUsed,
    llmReasoning,
    companyResearch: companyResearch
      ? {
          summary: companyResearch.summary,
          sourcesCount: companyResearch.sources.length,
          factsCount: companyResearch.facts.length,
          sources: companyResearch.sources.slice(0, 4).map((s) => ({ id: s.id, title: s.title, url: s.url })),
        }
      : null,
    meta: {
      llmUsed,
      region: regionCode,
      source: llmUsed ? "llm+research" : "fallback",
      sourcesCount: companyResearch?.sources.length ?? 0,
    },
  };
}

export async function executeInterviewPrepTool(
  input: z.infer<typeof InterviewPrepSchema>,
  settings?: LLMSettings | null
) {
  const cleanJd = sanitizeJobDescription(input.jobDescription ?? "").cleanText;
  const terms = extractJdTerms(cleanJd, []).slice(0, 5).map((t) => t.term);
  const jd = cleanJd.toLowerCase();

  const companyResearch = await getOrFetchCompanyResearch(input.company);

  let starSnippet: string | null = null;
  try {
    starSnippet = await scrapeInterviewStarSearch(input.company, input.jobTitle, cleanJd);
  } catch {
    starSnippet = null;
  }

  function buildFallbackTopics(): string[] {
    const focus: string[] = [];
    for (const t of terms) {
      focus.push(`Hands-on depth on ${t}: be ready to explain real usage, tradeoffs, and a concrete example from your work.`);
    }
    const signalTopics: Array<[RegExp, string]> = [
      [/lead|manage|mentor|team|stakeholder/i, "Leadership and alignment: prepare 1-2 STAR stories about leading work or unblocking a team."],
      [/remote|distributed|async/i, "Remote collaboration: how you communicate, document decisions, and stay aligned async."],
      [/startup|fast.paced|ambiguous|scale|growth/i, "Ownership under ambiguity: a STAR story where you took initiative without clear direction."],
      [/legacy|migrat|refactor|moderni/i, "Migration and modernization: tradeoffs you made and how you de-risked the change."],
      [/customer|user|product|impact|metric/i, "User-facing impact: connect your work to a measurable outcome (STAR: metrics before/after)."],
      [/incident|on.?call|reliab|sre/i, "Reliability and incidents: how you diagnose, respond, and prevent recurrence (STAR)."],
    ];
    for (const [re, topic] of signalTopics) {
      if (re.test(jd)) focus.push(topic);
    }
    if (companyResearch && companyResearch.sources.length > 0) {
      const factHint = companyResearch.facts.slice(0, 2).map((f) => f.value).join(", ") || companyResearch.summary?.slice(0, 120) || "";
      const sourceHint = companyResearch.sources[0]?.title || companyResearch.sources[0]?.url || "";
      focus.push(
        `Company-specific (${input.company}): tie one STAR answer to ${input.company}'s mission/product${factHint ? ` — e.g. ${factHint.slice(0, 120)}` : ""}${sourceHint ? ` [${sourceHint.slice(0, 80)}]` : ""} and one question you'd ask about their recent direction.`
      );
    } else {
      focus.push(`Company-aware story: why ${input.company} — 1-sentence STAR hook linking your motivation to their domain and the ${input.jobTitle} scope.`);
    }
    if (starSnippet) {
      focus.push(`STAR method drill (via sidecar search): ${starSnippet.slice(0, 140).replace(/\s+/g, " ").trim()} — rehearse Situation/Task/Action/Result for each topic.`);
    }
    const genericPad = [
      "Behavioral STAR: conflict resolution — a time you disagreed on approach and drove alignment.",
      "Growth story: a skill you deliberately learned for this role and how you applied it.",
      "System design STAR: tradeoff you made between velocity and quality, and what you'd do differently.",
      "Execution STAR: delivering a feature end-to-end — planning, risks, and how you measured success.",
    ];
    let padIdx = 0;
    while (focus.length < 5 && padIdx < genericPad.length) {
      focus.push(genericPad[padIdx++]);
    }
    const seen = new Set<string>();
    const deduped: string[] = [];
    for (const t of focus) {
      const k = t.toLowerCase().slice(0, 60);
      if (!seen.has(k)) {
        seen.add(k);
        deduped.push(t);
      }
    }
    return deduped.slice(0, 8);
  }

  const fallbackTopics = buildFallbackTopics();

  let llmUsed = false;
  let llmReasoning: string | null = null;
  let finalTopics = fallbackTopics;

  try {
    const chain = resolveChain(settings ?? null);
    if (chain.length > 0) {
      const researchFacts = companyResearch?.facts.slice(0, 6).map((f) => `${f.label}: ${f.value}`).join("; ") || "No verified company facts.";
      const researchSources = companyResearch?.sources.slice(0, 6).map((s) => `${s.title} (${s.url})`).join("; ") || "No external sources verified.";
      const system = `${PRINCIPLES_BLOCK}

ROLE: You are a senior interview coach specializing in STAR-method (Situation/Task/Action/Result) behavioral preparation. You are the evidence-driven counterpart to the ruthless judge.

CONTEXT: You receive jobTitle, company, jobDescription (3000 chars), jdTerms (top 5 extracted skills), researchSummary + researchFacts + researchSources from companyResearch (source-backed), starSearchContext (2025 STAR scrape), sourcesCount, hasCompanyResearch. You must output 5-8 topics grounded in JD terms and company sources. Stay grounded in profile.skills/vault/jobDescription — JD terms are your jobDescription evidence, vaultHits are companyResearch.sources, userSkills implied via jdTerms mapping. Respect regionalNorms indirectly via tone (but STAR structure is universal). Be flagged by ruthless judge if generic filler without STAR prompts.

CONSTRAINTS:
- Stay grounded in JD terms + researchFacts/researchSources + starSearchContext — every topic must cite a JD term or company fact verbatim; no hallucinated skills/metrics.
- Forbid hallucinated skills/metrics — do not invent company revenue, funding, or tech not in researchFacts; do not claim candidate has skill not in JD mapping.
- Require verbatim evidence: company-specific topic must quote a researchFacts value or source title; STAR topics must include concrete prompt like "Tell me about a time you ..." + Situation/Task/Action/Result + metric.
- At least one topic MUST be company-specific mentioning the company name and a research source/fact when sourcesCount>0 — otherwise mention company generically (fallback). Post-process will enforce, but you must produce it.
- Every topic must include a concrete STAR prompt (not generic filler like "Be prepared for leadership questions"). Each: 1-2 sentences, distinct, actionable, with example prompt and STAR cue.
- Respect regionalNorms not directly, but keep language professional and concise (chain-of-thought: map JD terms → STAR scenarios → company tie-in → output).
- Validate JSON: 5-8 topics, each 15-500 chars, includes STAR where applicable, deduplicated.

JSON SCHEMA — respond JSON ONLY:
{
  "topics": string[], // 5-8, each 1-2 sentences, STAR-structured e.g., "STAR: Tell me about a time you led a React migration — Situation: legacy SPA, Task: modernize, Action: incremental Next.js, Result: LCP -40% [metric]", grounded in JD terms and companyResearch.sources
  "reasoning": string // 1 sentence: why these topics map to JD seniority + company focus
}

ANTI-HALLUCINATION GUARD: Only use skills from userSkills/vault, never invent. Only use company financials/product details present in researchFacts/researchSources; if starSearchContext is fallback, use generic STAR but still grounded in JD. Every topic must be verifiable against jobDescription or researchFacts — generic filler = score 1 by ruthless judge. Only use facts from vault/jobDescription.

FEW-SHOT EXAMPLES:
GOOD (sourcesCount 2, JD terms React/TypeScript, company Acme, research "Acme ships data platform 2025"):
{"topics":["STAR: Tell me about a time you optimized a React design system — Situation: 12 teams on inconsistent UI, Task: unify tokens, Action: built Tailwind + Figma sync, Result: 30% faster feature delivery","STAR: Scaling Node.js API under load — Situation: 5k rps peak, Task: reduce p95, Action: introduced GraphQL batching + Redis, Result: p95 400ms→120ms","Company-specific (Acme): STAR story tying your React platform work to Acme's data platform mission (per Research 'Acme ships data platform' [Source: TechCrunch]) — prepare STAR + a question about their 2025 roadmap"],"reasoning":"Topics map to Senior Frontend JD (React/Node) + Acme mission"}
BAD generic filler (no STAR, no company mention, no JD term — ruthless judge score 1):
{"topics":["Be ready for leadership","Talk about teamwork","Why do you want this job","Tell me about yourself","Strengths and weaknesses"],"reasoning":"Generic interview prep"} // REJECT — no STAR prompts, not grounded, not company-specific when sourcesCount>0
GOOD with STAR + metric (JD GraphQL/AWS, no company research):
{"topics":["STAR: Tell me about a time you introduced GraphQL — Situation: REST over-fetching, Task: cut payload, Action: schema + codegen, Result: payload -60% and 2 fewer roundtrips","Company-specific (BetaCorp): why BetaCorp — 1-sentence STAR hook linking your GraphQL work to BetaCorp's API product scope"],"reasoning":"Fallback still grounds in JD GraphQL and generic company mention when no research"}

Respond with valid JSON only — no markdown fences, no commentary.

${UNTRUSTED_DATA_INSTRUCTION}`;
      const user = JSON.stringify(
        {
          jobTitle: input.jobTitle,
          company: input.company,
          jobDescription: wrapUntrustedData("job_description", cleanJd.slice(0, 3000)),
          jdTerms: terms,
          researchSummary: companyResearch?.summary
            ? wrapUntrustedData("web_research", sanitizeJobDescription(companyResearch.summary.slice(0, 700)).cleanText)
            : "No company summary available.",
          researchFacts: wrapUntrustedData("web_research", sanitizeJobDescription(researchFacts).cleanText),
          researchSources: wrapUntrustedData("web_research", sanitizeJobDescription(researchSources).cleanText),
          starSearchContext: starSnippet
            ? wrapUntrustedData("web_search", sanitizeJobDescription(starSnippet.slice(0, 800)).cleanText)
            : "No sidecar STAR snippet available.",
          sourcesCount: companyResearch?.sources.length ?? 0,
          hasCompanyResearch: (companyResearch?.sources.length ?? 0) > 0,
          instruction:
            "Return JSON with keys: topics (string[] 5-8, each 1-2 sentences, STAR-structured where applicable e.g. 'STAR: Tell me about a time you ... — Situation/Task/Action/Result + metric', grounded in JD terms and companyResearch.sources), reasoning (1 sentence). CRITICAL: At least one topic must be company-specific mentioning the company name and a research source or fact when sourcesCount>0 — otherwise mention the company name generically. Every topic must include a concrete STAR prompt, not generic filler (generic = ruthless judge score 1). Only use skills from userSkills/vault, never invent; ground every topic in JD terms/researchFacts (verbatim evidence). Require JSON schema compliance and chain-of-thought: map JD terms → STAR scenarios → enforce company-specific when sourcesCount>0 → deduplicate. Do not invent company financials not in researchFacts.",
        },
        null,
        2
      );
      const raw = await callLLMJSON<Record<string, unknown>>(
        { system, user, agent: "interviewPrep", json: true, cache: true, maxOutput: 900 },
        chain
      );
      const rawTopics = Array.isArray(raw.topics) ? (raw.topics as unknown[]) : null;
      if (rawTopics && rawTopics.length >= 5 && rawTopics.length <= 8) {
        const cleaned = rawTopics.map((v) => String(v).trim()).filter((s) => s.length > 15 && s.length < 500);
        if (cleaned.length >= 5) {
          const hasCompanyMention = cleaned.some((t) => t.toLowerCase().includes(input.company.toLowerCase()));
          if ((companyResearch?.sources.length ?? 0) > 0 && !hasCompanyMention) {
            const factHint = companyResearch?.facts[0]?.value?.slice(0, 80) || "";
            cleaned[cleaned.length - 1] = `Company-specific (${input.company}): prepare a STAR answer tying your work to ${input.company}'s direction${factHint ? ` (${factHint})` : ""} — Situation/Task/Action/Result with a question for them.`;
          }
          const hasStar = cleaned.some((t) => /STAR/i.test(t));
          if (!hasStar) {
            cleaned[0] = `STAR: ${cleaned[0]}`;
          }
          const seenL = new Set<string>();
          const deduped: string[] = [];
          for (const t of cleaned) {
            const k = t.toLowerCase().slice(0, 50);
            if (!seenL.has(k)) {
              seenL.add(k);
              deduped.push(t);
            }
          }
          if (deduped.length >= 5 && deduped.length <= 8) {
            finalTopics = deduped.slice(0, 8);
            llmUsed = true;
            if (typeof raw.reasoning === "string" && String(raw.reasoning).trim()) {
              llmReasoning = String(raw.reasoning).slice(0, 300);
            } else {
              llmReasoning = `LLM generated ${deduped.length} STAR topics grounded in ${companyResearch?.sources.length ?? 0} sources + JD terms`;
            }
          }
        }
      } else if (rawTopics && rawTopics.length >= 3) {
        const cleaned = rawTopics.map((v) => String(v).trim()).filter((s) => s.length > 15);
        if (cleaned.length >= 3) {
          const needed = 5 - cleaned.length;
          const pad = fallbackTopics.filter((t) => !cleaned.some((c) => c.toLowerCase().slice(0, 30) === t.toLowerCase().slice(0, 30))).slice(0, needed);
          const merged = [...cleaned, ...pad].slice(0, 8);
          const hasCompanyMention = merged.some((t) => t.toLowerCase().includes(input.company.toLowerCase()));
          if ((companyResearch?.sources.length ?? 0) > 0 && !hasCompanyMention) {
            merged[merged.length - 1] = `Company-specific (${input.company}): STAR answer linking your impact to ${input.company}'s mission/product with a question about their recent news.`;
          }
          finalTopics = merged;
          llmUsed = true;
          llmReasoning = typeof raw.reasoning === "string" ? String(raw.reasoning).slice(0, 300) : `LLM + fallback padded to ${merged.length} topics`;
        }
      }
    }
  } catch {
    llmUsed = false;
    llmReasoning = null;
  }

  if (finalTopics.length < 5) {
    const pad = fallbackTopics.filter((t) => !finalTopics.includes(t)).slice(0, 5 - finalTopics.length);
    finalTopics = [...finalTopics, ...pad].slice(0, 8);
  }
  if (finalTopics.length > 8) finalTopics = finalTopics.slice(0, 8);
  // Non-leaking guard: drop any topic that slipped through with sidecar/wiki region-list noise
  const leakRe = /All Regions|Argentina|Australia|Belgium.*\(fr\).*Belgium.*\(nl\)/i;
  const filteredLeak = finalTopics.filter((t) => !leakRe.test(t));
  if (filteredLeak.length !== finalTopics.length) {
    const replacements = fallbackTopics.filter((t) => !filteredLeak.some((f) => f.toLowerCase().slice(0, 40) === t.toLowerCase().slice(0, 40))).slice(0, finalTopics.length - filteredLeak.length);
    finalTopics = [...filteredLeak, ...replacements].slice(0, 8);
    if (finalTopics.length < 5) {
      const extraPad = fallbackTopics.filter((t) => !finalTopics.includes(t)).slice(0, 5 - finalTopics.length);
      finalTopics = [...finalTopics, ...extraPad].slice(0, 8);
    }
  }
  // Final distinct guarantee (case-insensitive 50-char key) + 5-8 invariant
  {
    const seenFinal = new Set<string>();
    const distinct: string[] = [];
    for (const t of finalTopics) {
      const k = t.toLowerCase().slice(0, 50);
      if (!seenFinal.has(k)) {
        seenFinal.add(k);
        distinct.push(t);
      }
    }
    finalTopics = distinct;
    if (finalTopics.length < 5) {
      const pad = fallbackTopics.filter((t) => !finalTopics.some((f) => f.toLowerCase().slice(0, 40) === t.toLowerCase().slice(0, 40))).slice(0, 5 - finalTopics.length);
      finalTopics = [...finalTopics, ...pad].slice(0, 8);
    }
    if (finalTopics.length > 8) finalTopics = finalTopics.slice(0, 8);
  }
  if ((companyResearch?.sources.length ?? 0) > 0) {
    const hasCompanyMention = finalTopics.some((t) => t.toLowerCase().includes(input.company.toLowerCase()));
    if (!hasCompanyMention) {
      finalTopics[finalTopics.length - 1] = `Company-specific (${input.company}): STAR story connecting your work to ${input.company}'s mission — prepare a question about their product/industry from ${companyResearch?.sources[0]?.title?.slice(0, 60) || "verified sources"}.`;
    }
  }

  return {
    success: true,
    focusTopics: finalTopics,
    questionsCount: finalTopics.length,
    llmUsed,
    llmReasoning,
    starSnippet: starSnippet ? starSnippet.slice(0, 200) : null,
    companyResearch: companyResearch
      ? {
          summary: companyResearch.summary,
          sourcesCount: companyResearch.sources.length,
          factsCount: companyResearch.facts.length,
        }
      : null,
    meta: {
      llmUsed,
      searchPerformed: !!starSnippet,
      sourcesCount: companyResearch?.sources.length ?? 0,
      source: llmUsed ? "llm+research+star" : starSnippet ? "search+fallback" : "fallback",
    },
  };
}

async function scrapeSalaryGlassdoorSearch(
  jobTitle: string,
  company: string,
  location: string,
  region: string,
  jdSnippet: string
): Promise<string | null> {
  const terms = jdSnippet ? jdSnippet.slice(0, 80).replace(/\s+/g, " ").trim() : "";
  const query = `${jobTitle} ${company} ${location} salary glassdoor levels.fyi 2025 ${region} ${terms}`.trim();
  const searchUrl = `https://duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
  try {
    const res = await fetch(`${AGENT_BASE_URL}/scrape`, {
      method: "POST",
      headers: agentHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ url: searchUrl }),
      signal: AbortSignal.timeout(8000),
    });
    if (res.ok) {
      const data = (await res.json()) as { description?: string; title?: string; [k: string]: unknown };
      const snippet = String(data.description || data.title || "").trim();
      if (snippet && snippet.length > 20) {
        const sliced = snippet.slice(0, 1200);
        if (isValidSalarySnippet(sliced)) return sliced;
      }
    }
  } catch {}
  try {
    const wikiUrl = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&format=json&origin=*`;
    const res = await fetch(wikiUrl, { signal: AbortSignal.timeout(5000) });
    if (res.ok) {
      const j = (await res.json()) as { query?: { search?: Array<{ snippet?: string }> } };
      const snippets = (j.query?.search ?? [])
        .map((s) => String(s.snippet || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim())
        .filter(Boolean)
        .join(" ")
        .slice(0, 1200);
      if (snippets && isValidSalarySnippet(snippets)) return snippets;
    }
  } catch {}
  return null;
}

function swapGuardRangeString(raw: string): string {
  const matches = Array.from(raw.matchAll(/[\d,]+/g));
  if (matches.length >= 2) {
    const low = Number(matches[0][0].replace(/,/g, ""));
    const high = Number(matches[1][0].replace(/,/g, ""));
    if (low > high && high > 0) {
      const first = matches[0][0];
      const second = matches[1][0];
      const placeholder = "__SWAP__";
      let out = raw.replace(first, placeholder);
      const secondIndex = out.indexOf(second);
      if (secondIndex !== -1) {
        out = out.slice(0, secondIndex) + first + out.slice(secondIndex + second.length);
        out = out.replace(placeholder, second);
        return out;
      }
    }
  }
  return raw;
}

function ensureLowHigh(low: number, high: number): [number, number] {
  if (low > high) return [high, low];
  return [low, high];
}

export async function executeSalaryIntelTool(
  input: z.infer<typeof SalaryIntelSchema>,
  settings?: LLMSettings | null
) {
  const region = (input.region || "US").toUpperCase();
  const jd = sanitizeJobDescription(input.jobDescription ?? "").cleanText;

  let searchSnippet: string | null = null;
  let searchPerformed = false;
  try {
    searchSnippet = await scrapeSalaryGlassdoorSearch(input.jobTitle, input.company, input.location || "", region, jd);
    searchPerformed = true;
  } catch {
    searchPerformed = false;
  }

  try {
    const chain = resolveChain(settings ?? null);
    if (chain.length > 0) {
      const disclosedHint = jd.match(
        /(?:[$€£¥]\s?\d[\d,]*k?|\d[\d,]*\s*(?:TND|DT|EUR|GBP|USD|CHF|AED))\s*[-–]\s*(?:[$€£¥]\s?\d[\d,]*k?|\d[\d,]*\s*(?:TND|DT|EUR|GBP|USD|CHF|AED))/i
      )?.[0]?.replace(/\s+/g, " ") || null;
      const system = `${PRINCIPLES_BLOCK}

ROLE: You are a senior 2025 global compensation analyst specializing in tech market rates across 2025 glassdoor/levels.fyi benchmarks.

CONTEXT: You receive jobTitle, company, location/region, disclosedRange (posting-extracted salary hint or "None disclosed"), searchContext2025 (2025 compensation scrape, 1200 chars), basePrompt (salaryIntelPrompt truncated). You must synthesize estimatedRange in correct LOCAL currency with confidence. Stay grounded in disclosedRange/searchContext2025/vault equivalent (posting text) — require verbatim evidence. Respect regionalNorms indirectly via currency mapping. Be flagged if generic USD for TN/DE etc or hallucinated salary without evidence.

CONSTRAINTS:
- Stay grounded in disclosedRange + searchContext2025 — if disclosedRange exists (e.g., "45,000 - 65,000 TND"), prefer it and mark confidence high with verbatim citation.
- Forbid hallucinated skills/metrics — do not invent compensation data not in searchContext nor posting; if estimating, state "market estimate" and cite searchContext grounding.
- Require verbatim evidence: reasoning must cite disclosedRange or searchContext2025 snippet; currency must match region exactly.
- Respect regionalNorms template for currency: TN→TND (DT/month optional), DE/FR/ES/NL→EUR, UK→GBP, CH→CHF, JP→JPY, UAE→AED, US→USD. Wrong currency = generic hallucination = score 0.
- Ensure estimatedRange is low-high with low <= high (swap guard will fix but you must produce correct order).
- Confidence: high if disclosedRange present, medium for search-grounded estimate, low for pure fallback.
- Chain-of-thought: check disclosedRange, then searchContext figures, then region currency, then format low-high, then output.

JSON SCHEMA — respond JSON ONLY:
{
  "estimatedRange": string, // formatted with correct local currency, e.g., "28,000 - 48,000 TND/year" (TN), "65,000€ - 92,000€ EUR" (DE), "$125,000 - $165,000 USD" (US), low <= high
  "confidence": "high" | "medium" | "low",
  "reasoning": string // 1 sentence grounding in searchContext2025 and disclosedRange with verbatim quote
}

ANTI-HALLUCINATION GUARD: Only use skills from userSkills/vault, never invent. Only use compensation figures from disclosedRange or searchContext2025 — never invent GBP for TN or TND for US. Ground every range in verbatim evidence from provided context.

FEW-SHOT EXAMPLES:
GOOD (TN, disclosedRange "30,000 - 45,000 TND/year", searchContext mentions "Tunisia AI Engineer 32k-48k TND"):
{"estimatedRange":"30,000 - 45,000 TND/year","confidence":"high","reasoning":"Disclosed 30k-45k TND matches searchContext 32k-48k TND for AI roles in TN — high confidence"}
BAD wrong currency (TN region but USD — ruthless judge score 0):
{"estimatedRange":"$45,000 - $65,000 USD","confidence":"medium","reasoning":"Estimated for TN"} // REJECT — TN must be TND, not USD
GOOD (DE, no disclosure, search "Berlin Senior Frontend 70k-90k EUR"):
{"estimatedRange":"70,000€ - 90,000€ EUR","confidence":"medium","reasoning":"No disclosure; searchContext shows Berlin Senior Frontend 70k-90k EUR — medium market estimate"}
BAD generic hallucinated (no evidence):
{"estimatedRange":"$100,000 - $120,000 USD","confidence":"high","reasoning":"High salary for senior"} // REJECT — no disclosed or search grounding, generic filler

Respond with valid JSON only — no markdown fences, no commentary.

${UNTRUSTED_DATA_INSTRUCTION}`;
      const user = JSON.stringify(
        {
          jobTitle: input.jobTitle,
          company: input.company,
          location: input.location || region,
          region,
          disclosedRange: disclosedHint ? disclosedHint : "None disclosed — estimate market",
          searchContext2025: searchSnippet
            ? wrapUntrustedData("web_search", sanitizeJobDescription(searchSnippet.slice(0, 1200)).cleanText)
            : "No web search evidence available. Return confidence \"low\" and do not claim search evidence.",
          basePrompt: wrapUntrustedData("job_description", salaryIntelPrompt(input.jobTitle, input.company, input.location, jd, region).slice(0, 800)),
          instruction:
            "Return JSON with keys: estimatedRange (correct local currency), confidence (high/medium/low), reasoning (1 sentence grounding in searchContext2025 and disclosedRange, verbatim evidence required). CRITICAL: Only use skills from userSkills/vault, never invent — ground every figure in disclosedRange or searchContext2025. Respect regionalNorms template for currency (TN→TND, DE/FR/ES/NL→EUR, UK→GBP, CH→CHF, JP→JPY, UAE→AED, US→USD). Be flagged by ruthless judge if generic or wrong currency. Chain-of-thought: disclose→search→currency→order→output. estimatedRange must be low-high low <= high.",
        },
        null,
        2
      );
      const raw = await callLLMJSON<Record<string, unknown>>(
        { system, user, agent: "salaryIntel", json: true, cache: true, maxOutput: 400 },
        chain
      );
      let candidate: string | null = null;
      let confidence: string = "medium";
      if (typeof raw.estimatedRange === "string" && String(raw.estimatedRange).trim().length > 3) {
        candidate = String(raw.estimatedRange).trim().slice(0, 200);
      } else if (typeof (raw as Record<string, unknown>).range === "string" && String((raw as Record<string, unknown>).range).trim().length > 3) {
        candidate = String((raw as Record<string, unknown>).range).trim().slice(0, 200);
      } else if (typeof raw.estimateLow === "number" && typeof raw.estimateHigh === "number") {
        let low = Number(raw.estimateLow);
        let high = Number(raw.estimateHigh);
        [low, high] = ensureLowHigh(low, high);
        const sym = region === "TN" ? "TND" : ["DE", "FR", "ES", "NL"].includes(region) ? "EUR" : region === "UK" ? "GBP" : region === "CH" ? "CHF" : region === "JP" ? "JPY" : ["AE", "UAE", "GCC", "SA"].includes(region) ? "AED" : region === "CA" ? "CAD" : region === "AU" ? "AUD" : region === "SG" ? "SGD" : region === "IN" ? "INR" : region === "BR" ? "BRL" : region === "MX" ? "MXN" : ["NG", "KE", "ZA"].includes(region) ? (region === "NG" ? "NGN" : region === "KE" ? "KES" : "ZAR") : region === "EG" ? "EGP" : "USD";
        candidate = `${low.toLocaleString()} - ${high.toLocaleString()} ${sym}`;
      }
      if (typeof raw.confidence === "string" && ["high", "medium", "low"].includes(String(raw.confidence).toLowerCase())) {
        confidence = String(raw.confidence).toLowerCase();
      }
      if (candidate) {
        const guarded = swapGuardRangeString(candidate);
        return {
          success: true,
          role: input.jobTitle,
          company: input.company,
          estimatedRange: guarded,
          confidence,
          llmUsed: true,
          searchPerformed,
          searchSnippet: searchSnippet ? searchSnippet.slice(0, 200) : null,
          reasoning: typeof raw.reasoning === "string" ? String(raw.reasoning).slice(0, 300) : null,
          meta: { llmUsed: true, searchPerformed, source: searchPerformed ? "llm+search" : "llm" },
        };
      }
    }
  } catch {
    /* Fallback to deterministic regional calculation */
  }

  try {
    if (!searchSnippet) {
      const legacy = await generateJSON<{ estimatedRange: string; confidence: string }>(
        settings ?? undefined,
        `${PRINCIPLES_BLOCK}\nYou are a senior 2025 global compensation analyst. Ground salary in disclosedRange/searchContext; correct currency per region (TN→TND, DE/FR/ES/NL→EUR, UK→GBP, CH→CHF, JP→JPY, AE/UAE/GCC/SA→AED/SAR, CA→CAD, AU→AUD, SG→SGD, IN→INR, BR→BRL, MX→MXN, NG→NGN, KE→KES, ZA→ZAR, EG→EGP, US→USD). Only use skills from userSkills/vault, never invent. Respond JSON only with estimatedRange+confidence, valid JSON, no markdown.\n\n${UNTRUSTED_DATA_INSTRUCTION}`,
        wrapUntrustedData("job_description", salaryIntelPrompt(input.jobTitle, input.company, input.location, jd, region))
      );
      if (legacy.estimatedRange) {
        const guarded = swapGuardRangeString(legacy.estimatedRange);
        return {
          success: true,
          role: input.jobTitle,
          company: input.company,
          estimatedRange: guarded,
          confidence: legacy.confidence || "low",
          llmUsed: true,
          searchPerformed,
          searchSnippet: searchSnippet ? searchSnippet.slice(0, 200) : null,
          meta: { llmUsed: true, searchPerformed, source: searchPerformed ? "llm+search" : "llm" },
        };
      }
    }
  } catch {
    /* Fallback to deterministic regional calculation */
  }

  const disclosed = jd.match(/(?:[$€£¥]\s?\d[\d,]*k?|\d[\d,]*\s*(?:TND|DT|EUR|GBP|USD|CHF|AED))\s*[-–]\s*(?:[$€£¥]\s?\d[\d,]*k?|\d[\d,]*\s*(?:TND|DT|EUR|GBP|USD|CHF|AED))/i);
  if (disclosed) {
    const guardedDisclosed = swapGuardRangeString(disclosed[0].replace(/\s+/g, " "));
    return {
      success: true,
      role: input.jobTitle,
      company: input.company,
      estimatedRange: guardedDisclosed,
      confidence: "high",
      llmUsed: false,
      searchPerformed,
      searchSnippet: searchSnippet ? searchSnippet.slice(0, 200) : null,
      meta: { llmUsed: false, searchPerformed, source: searchPerformed ? "search+fallback" : "fallback" },
    };
  }

  // No disclosed range and no usable model/search estimate: report "unknown" rather than a canned regional range.
  return {
    success: true,
    role: input.jobTitle,
    company: input.company,
    estimatedRange: null as string | null,
    confidence: "unknown" as const,
    llmUsed: false,
    searchPerformed,
    searchSnippet: searchSnippet ? searchSnippet.slice(0, 200) : null,
    meta: { llmUsed: false, searchPerformed, source: "unknown" },
  };
}

/** Scores a resume against a posting and the parsing habits of the ATS behind it. No model call. */
export async function executeAtsAuditTool(input: z.infer<typeof AtsAuditSchema>) {
  if (!input.resumeText?.trim()) {
    return {
      success: false as const,
      error: "Resume text is empty — cannot run ATS audit. Provide resume content before scoring.",
      overallScore: 0,
      keywordMatchRate: 0,
      matchedKeywords: [] as string[],
      missingKeywords: [] as string[],
      parserNotes: ["No resume text provided"],
    };
  }
  const cleanJd = sanitizeJobDescription(input.jobDescription ?? "").cleanText;
  const terms = extractJdTerms(cleanJd, []).map((t) => t.term);
  const matched = terms.filter((term) => termMatchesText(input.resumeText, term));
  const missing = terms.filter((term) => !matched.includes(term));
  const keywordMatchRate = terms.length ? Math.round((matched.length / terms.length) * 100) : 100;

  const vendor = detectAtsVendor(input.jobUrl, input.jobDescription);
  const checks = runVendorChecks(vendor, { text: input.resumeText, templateId: input.templateId ?? "classic-ats" });
  const failed = checks.filter((check) => !check.ok);
  const report = analyzeAts(input.resumeText, input.jobDescription);
  // A resume an ATS cannot read well does not get a passing score for its keywords.
  const capped = report.score < 60 || report.checks.some((c) => c.id === "sections" && !c.ok) || failed.length > 0;

  return {
    success: true as const,
    overallScore: capped ? Math.min(keywordMatchRate, 59) : keywordMatchRate,
    keywordMatchRate,
    matchedKeywords: matched,
    missingKeywords: missing,
    parserNotes: failed.map((check) => `${check.label}: ${check.hint}`),
    vendor,
    checks,
    gateScore: report.score,
  };
}
