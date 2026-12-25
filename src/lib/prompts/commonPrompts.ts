import { UserProfile, JobApplication } from "@/types";
import { PRINCIPLES_BLOCK } from "./principles";

/** Normalize skill aliases so "Next" matches "Next.js", "ReactJs" etc. */
export function normalizeSkill(skill: string): string {
  return skill
    .toLowerCase()
    .replace(/\./g, "")
    .replace(/[-_]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export const COMMON_TECH = [
  "React", "Next.js", "TypeScript", "JavaScript", "Node.js", "Python", "Java", "Go", "Rust",
  "C++", "C#", ".NET", "SQL", "NoSQL", "Kafka", "gRPC", "PyTorch", "TensorFlow",
  "Linux", "Git", "Elasticsearch", "Snowflake", "Spark", "Airflow", "dbt", "Figma",
  "Prometheus", "Grafana", "Docker", "Kubernetes", "AWS", "GCP", "Azure", "GraphQL",
  "REST", "PostgreSQL", "MySQL", "MongoDB", "Redis", "Tailwind CSS", "CI/CD", "Terraform",
  "System Design", "Microservices", "Machine Learning", "LLM", "RAG", "LangChain",
  "Vector DB", "Playwright", "Jest", "WebSockets", "Serverless", "Edge", "Flutter",
  "Swift", "Kotlin", "Vue", "Angular", "Django", "FastAPI",
];

const COMMON_STOPWORDS = new Set([
  "the", "and", "for", "with", "from", "that", "this", "have", "will", "your", "our",
  "are", "you", "team", "work", "years", "year", "experience", "role", "strong",
  "skills", "skill", "ability", "using", "build", "building", "looking", "help",
  "make", "into", "over", "more", "also", "well", "about", "within", "across",
  "including", "related", "plus", "good", "great", "best", "must", "should", "need",
  "preferred", "required", "knowledge", "understanding", "working", "hands", "end",
  "high", "new", "data", "code", "software", "systems", "system", "product",
]);

const TERM_ALIASES: Record<string, string[]> = {
  "next.js": ["next.js", "nextjs"],
  "node.js": ["node.js", "nodejs"],
  "tailwind css": ["tailwind css", "tailwindcss", "tailwind"],
};

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildTermRegex(term: string, global: boolean): RegExp {
  const clean = term.trim().toLowerCase();
  const variants = TERM_ALIASES[clean] ?? [clean];
  const parts = variants.map((variant) => {
    const escaped = escapeRegExp(variant);
    const lead = variant.startsWith(".") ? "(?:^|(?<=[\\s,;/()\\[\\]{}:-]|asp))" : "(?<![a-z0-9_+#.])";
    const trail = "(?![a-z0-9_+#]|\\.[a-z0-9_+#])";
    return `${lead}${escaped}${trail}`;
  });
  return new RegExp(parts.join("|"), global ? "gi" : "i");
}

/** Count boundary-safe occurrences of a technical or domain term in text. */
export function countTermMatches(text: string, term: string): number {
  const clean = term.trim();
  if (!text || clean.length < 2) return 0;
  const re = buildTermRegex(clean, true);
  return (text.match(re) ?? []).length;
}

/** Test whether a technical or domain term appears in text with safe boundaries. */
export function termMatchesText(text: string, term: string): boolean {
  const clean = term.trim();
  if (!text || clean.length < 2) return false;
  return buildTermRegex(clean, false).test(text);
}

/** Extract candidate-relevant keywords present in a job description. */
export function extractJdTerms(jobDescription: string, skills: string[]) {
  const jd = jobDescription || "";
  const profileTerms = new Set<string>();
  for (const s of skills) {
    const norm = normalizeSkill(s);
    if (norm) profileTerms.add(norm);
    const lower = s.trim().toLowerCase();
    if (lower) profileTerms.add(lower);
  }
  const hits = new Map<string, { term: string; count: number; inResume: boolean; order: number }>();

  for (const term of [...skills, ...COMMON_TECH]) {
    const clean = term.trim();
    const norm = normalizeSkill(clean);
    const lower = clean.toLowerCase();
    const dedupKey = lower === "c++" || lower === "c#" || lower === ".net" ? lower : norm;
    if (clean.length < 2 || norm.length < 2 || COMMON_STOPWORDS.has(lower) || COMMON_STOPWORDS.has(norm) || hits.has(dedupKey)) {
      continue;
    }
    const count = countTermMatches(jd, clean);
    if (count > 0) {
      hits.set(dedupKey, {
        term: clean,
        count,
        inResume: profileTerms.has(norm) || profileTerms.has(lower),
        order: hits.size,
      });
    }
  }
  return [...hits.values()]
    .sort((a, b) => b.count - a.count || a.order - b.order)
    .slice(0, 12)
    .map(({ term, count, inResume }) => ({ term, count, inResume }));
}

export function buildProfileContext(profile: UserProfile): string {
  const skills = profile.skills.map((s) => `  - ${s}`).join("\n");
  const experience = profile.experience
    .map(
      (e, i) =>
        `${i + 1}) ${e.role} @ ${e.company} (${e.duration})\n     ${e.bulletPoints.map((b) => `- ${b}`).join("\n     ")}`
    )
    .join("\n");
  const education = profile.education
    .map((e) => `  - ${e.degree}, ${e.school} (${e.year})`)
    .join("\n");

  return `CANDIDATE PROFILE
Name: ${profile.name}
Contact: ${profile.email} | ${profile.phone} | ${profile.location}
Target Role: ${profile.targetTitle}
Summary: ${profile.summary}

VERIFIED CORE SKILLS (only reference these — never invent skills):
${skills || "  (none listed)"}

WORK EXPERIENCE:
${experience || "  (none)"}

EDUCATION:
${education || "  (none)"}`;
}

export function buildJobContext(job: Pick<JobApplication, "title" | "company" | "location" | "salary" | "jobDescription" | "url">): string {
  return `JOB OFFER
Title: ${job.title}
Company: ${job.company}
Location: ${job.location ?? "N/A"}
Salary: ${job.salary ?? "Not disclosed"}
URL: ${job.url ?? "N/A"}

JOB DESCRIPTION:
${job.jobDescription}`;
}

export const SYSTEM_PREAMBLE = `You are HUNTFLOW, an elite AI career copilot embedded in a job-application OS. You are brutally honest, data-driven, and specific. You never invent candidate skills, companies, or metrics that are not in the provided profile. You write like a world-class career coach with a sharp, confident, human tone.

${PRINCIPLES_BLOCK}`;

export const JSON_RULE = `CRITICAL OUTPUT RULES:
- Respond with a SINGLE valid JSON object. No markdown fences, no commentary, no trailing text.
- Every string must be truthful and grounded in the provided profile/job data.`;
