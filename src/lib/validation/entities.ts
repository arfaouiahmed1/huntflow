import { z } from "zod";

export const ENTITY_COLLECTIONS = [
  "companies",
  "jobs",
  "contacts",
  "emails",
  "interviews",
  "reminders",
] as const;

export type EntityCollection = (typeof ENTITY_COLLECTIONS)[number];

export interface ValidationIssue {
  path: string;
  message: string;
}

export function formatValidationIssues(error: z.ZodError): ValidationIssue[] {
  return error.issues.map((issue) => ({
    path: issue.path.map(String).join("."),
    message: issue.message,
  }));
}

export function isEntityCollection(value: string): value is EntityCollection {
  return (ENTITY_COLLECTIONS as readonly string[]).includes(value);
}

const nonEmptyString = z.string().trim().min(1);
const optionalString = z.string().nullish();

/* ------------------------------------------------------------------ *
 * Shared / nested JobApplication sub-schemas (src/types/index.ts)
 * ------------------------------------------------------------------ */

export const ApplicationStatusSchema = z.enum([
  "wishlist",
  "applied",
  "interviewing",
  "offer",
  "rejected",
]);

export const PrioritySchema = z.enum(["high", "medium", "low"]);

const AISourceTypeSchema = z.enum(["live_llm", "heuristic_fallback"]);

const STARCardSchema = z.object({
  id: z.string(),
  question: z.string(),
  situation: z.string(),
  task: z.string(),
  action: z.string(),
  result: z.string(),
  difficulty: z.enum(["easy", "medium", "hard"]).nullish(),
  status: z.enum(["unstudied", "learning", "mastered"]).nullish(),
});

const SkillsGapAnalysisSchema = z.object({
  matchScore: z.number().finite(),
  matchingSkills: z.array(z.string()),
  missingSkills: z.array(z.string()),
  strengths: z.array(z.string()),
  recommendations: z.array(z.string()),
  keyTermFrequency: z.array(
    z.object({
      term: z.string(),
      count: z.number().finite(),
      inResume: z.boolean(),
    })
  ),
  fit: z.enum(["high", "medium", "low", "skip"]).nullish(),
  dealbreakers: z.array(z.string()).nullish(),
  source: AISourceTypeSchema.nullish(),
  provider: optionalString,
  model: optionalString,
  analyzedAt: optionalString,
});

const TailoredDocumentsSchema = z.object({
  tailoredResume: optionalString,
  coverLetter: optionalString,
  motivationLetter: optionalString,
  followUpEmail: optionalString,
  customNotes: optionalString,
  source: AISourceTypeSchema.nullish(),
  provider: optionalString,
  model: optionalString,
  generatedAt: optionalString,
});

const InterviewQuestionSchema = z.object({
  id: z.string(),
  question: z.string(),
  category: z.enum(["technical", "behavioral", "culture"]),
  difficulty: z.enum(["easy", "medium", "hard"]),
  hint: z.string(),
  idealAnswer: z.string(),
});

const JobBriefSchema = z.object({
  summary: z.string(),
  techStack: z.array(z.string()),
  topRequirements: z.array(z.string()),
  redFlags: z.array(z.string()),
  questionsToAsk: z.array(z.string()),
  cultureSignals: z.array(z.string()),
});

const SalaryIntelSchema = z.object({
  estimateLow: z.number().finite(),
  estimateHigh: z.number().finite(),
  basis: z.enum(["posting", "market", "hybrid"]),
  disclosedRange: z.string().nullable(),
  factors: z.array(z.string()),
  negotiationTips: z.array(z.string()),
});

const AutoApplyLogSchema = z.object({
  timestamp: z.string(),
  message: z.string(),
  type: z.enum(["info", "success", "warning", "error", "reasoning"]),
});

const CompanyResearchSourceSchema = z.object({
  id: z.string(),
  kind: z.enum(["wikidata", "wikipedia", "news", "job_posting"]),
  title: z.string(),
  url: z.string(),
  publisher: z.string(),
  publishedAt: optionalString,
  retrievedAt: z.string(),
});

const CompanyResearchFactSchema = z.object({
  label: z.string(),
  value: z.string(),
  sourceIds: z.array(z.string()),
  confidence: z.enum(["verified", "posting_signal"]),
});

const CompanyResearchNewsItemSchema = z.object({
  title: z.string(),
  url: z.string(),
  publisher: z.string(),
  publishedAt: optionalString,
  sourceId: z.string(),
});

const CompanyResearchSchema = z.object({
  company: z.string(),
  status: z.enum(["verified", "partial", "unavailable"]),
  entityId: optionalString,
  summary: optionalString,
  officialWebsite: optionalString,
  facts: z.array(CompanyResearchFactSchema),
  news: z.array(CompanyResearchNewsItemSchema),
  sources: z.array(CompanyResearchSourceSchema),
  warnings: z.array(z.string()),
  researchedAt: z.string(),
});

const EmployerReviewSchema = z.object({
  acceptanceProbability: z.number().finite(),
  atsPassScore: z.number().finite(),
  verdict: z.enum(["interview_likely", "possible_callback", "likely_reject"]),
  strengths: z.array(z.string()),
  riskFactors: z.array(z.string()),
  actionableFixes: z.array(z.string()),
  reviewedAt: z.string(),
  companyIntel: z
    .object({
      history: optionalString,
      headquarters: optionalString,
      foundingYear: optionalString,
      stage: optionalString,
      products: z.array(z.string()).nullish(),
      techStack: z.array(z.string()).nullish(),
      cultureSignals: z.array(z.string()).nullish(),
      research: CompanyResearchSchema.nullish(),
    })
    .nullish(),
});

const MultiAgentOutputsSchema = z.object({
  atsScore: z.number().finite().nullish(),
  recommendedTemplate: optionalString,
  matchingSkills: z.array(z.string()).nullish(),
  missingSkills: z.array(z.string()).nullish(),
  salaryEstimate: optionalString,
  outreachSubject: optionalString,
  interviewPrepTopics: z.array(z.string()).nullish(),
  companyResearch: CompanyResearchSchema.nullish(),
});

/* ------------------------------------------------------------------ *
 * Collection entity schemas
 * ------------------------------------------------------------------ */

export const CompanySchema = z.object({
  id: nonEmptyString,
  name: nonEmptyString,
  normalizedName: nonEmptyString,
  website: optionalString,
  location: optionalString,
  notes: optionalString,
  createdAt: nonEmptyString,
});

export const CompanyMergeSchema = z
  .object({
    sourceId: nonEmptyString,
    targetId: nonEmptyString,
  })
  .refine((data) => data.sourceId !== data.targetId, {
    message: "Cannot merge a company into itself.",
    path: ["targetId"],
  });

export const JobApplicationSchema = z.object({
  id: nonEmptyString,
  title: nonEmptyString,
  company: nonEmptyString,
  companyId: optionalString,
  location: z.string(),
  salary: optionalString,
  url: optionalString,
  status: ApplicationStatusSchema,
  appliedDate: optionalString,
  deadline: optionalString,
  followUpDue: optionalString,
  priority: PrioritySchema.nullish(),
  jobDescription: z.string(),
  notes: optionalString,
  matchScore: z.number().finite().nullish(),
  fitCategory: z.enum(["direct_fit", "tailored_fit"]).nullish(),
  employerReview: EmployerReviewSchema.nullish(),
  skillsGap: SkillsGapAnalysisSchema.nullish(),
  documents: TailoredDocumentsSchema.nullish(),
  starFlashcards: z.array(STARCardSchema).nullish(),
  interviewQuestions: z.array(InterviewQuestionSchema).nullish(),
  jobBrief: JobBriefSchema.nullish(),
  salaryIntel: SalaryIntelSchema.nullish(),
  autoApplyStatus: z
    .enum(["idle", "queued", "processing", "applied", "failed", "manual_required"])
    .nullish(),
  autoApplyLogs: z.array(AutoApplyLogSchema).nullish(),
  multiAgentOutputs: MultiAgentOutputsSchema.nullish(),
  createdDate: nonEmptyString,
  companyLogo: optionalString,
  source: optionalString,
  origin: optionalString,
  hiringPost: z.boolean().nullish(),
  screenshotUrl: optionalString,
  cloudinaryUrl: optionalString,
  skipReason: optionalString,
  postalCode: optionalString,
  canonicalKey: optionalString,
  firstSeenAt: optionalString,
  lastSeenAt: optionalString,
  postedAt: optionalString,
  closedAt: optionalString,
  seniority: z
    .enum(["intern", "junior", "mid", "senior", "staff", "lead", "principal"])
    .nullish(),
  workMode: z.enum(["remote", "hybrid", "onsite"]).nullish(),
  employmentType: z
    .enum(["full_time", "part_time", "contract", "internship"])
    .nullish(),
  salaryMin: z.number().finite().nullish(),
  salaryMax: z.number().finite().nullish(),
  salaryCurrency: optionalString,
  visaSignal: z.enum(["explicit", "likely", "unknown"]).nullish(),
  techTags: z.array(z.string()).nullish(),
  sourceConfidence: z.number().finite().nullish(),
  sourcesCount: z.number().int().nullish(),
  rankingBreakdown: z.record(z.string(), z.number().finite()).nullish(),
});

export const ContactSchema = z.object({
  id: nonEmptyString,
  name: nonEmptyString,
  role: z.string(),
  company: z.string(),
  companyId: optionalString,
  email: z.string(),
  phone: z.string(),
  linkedin: z.string(),
  source: z.enum(["linkedin", "email", "event", "referral", "other"]),
  relationship: z.enum([
    "recruiter",
    "hiring_manager",
    "referral",
    "talent_lead",
    "alumni",
    "other",
  ]),
  notes: z.string(),
  priority: PrioritySchema,
  lastContacted: optionalString,
  companyIds: z.array(z.string()),
  createdAt: nonEmptyString,
  updatedAt: nonEmptyString,
});

export const EmailMessageSchema = z.object({
  id: nonEmptyString,
  contactId: optionalString,
  jobId: optionalString,
  direction: z.enum(["sent", "received"]),
  subject: z.string(),
  body: z.string(),
  sentAt: nonEmptyString,
  threadId: z.string(),
  status: z.enum(["draft", "sent", "failed", "replied"]),
  read: z.boolean(),
});

export const InterviewEventSchema = z.object({
  id: nonEmptyString,
  jobId: optionalString,
  title: nonEmptyString,
  type: z.enum([
    "phone",
    "video",
    "onsite",
    "technical",
    "system_design",
    "behavioral",
    "take_home",
    "other",
  ]),
  scheduledAt: nonEmptyString,
  durationMin: z.number().finite().min(0),
  location: z.string(),
  notes: z.string(),
  status: z.enum(["scheduled", "done", "cancelled"]),
  rating: z.number().finite().nullish(),
  review: optionalString,
  prep: z.array(z.string()).nullish(),
  createdAt: nonEmptyString,
});

export const ReminderSchema = z.object({
  id: nonEmptyString,
  kind: z.enum(["follow_up", "deadline", "interview", "custom"]),
  refId: optionalString,
  dueAt: nonEmptyString,
  done: z.boolean(),
  note: z.string(),
  createdAt: nonEmptyString,
});

export const ENTITY_SCHEMAS = {
  companies: CompanySchema,
  jobs: JobApplicationSchema,
  contacts: ContactSchema,
  emails: EmailMessageSchema,
  interviews: InterviewEventSchema,
  reminders: ReminderSchema,
} as const;

export const ENTITY_PATCH_SCHEMAS = {
  companies: CompanySchema.partial(),
  jobs: JobApplicationSchema.partial(),
  contacts: ContactSchema.partial(),
  emails: EmailMessageSchema.partial(),
  interviews: InterviewEventSchema.partial(),
  reminders: ReminderSchema.partial(),
} as const;

export function validateEntity(collection: EntityCollection, payload: unknown) {
  return ENTITY_SCHEMAS[collection].safeParse(payload);
}

export function validateEntityPatch(collection: EntityCollection, payload: unknown) {
  return ENTITY_PATCH_SCHEMAS[collection].safeParse(payload);
}
