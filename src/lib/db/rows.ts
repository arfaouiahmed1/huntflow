import type { Company, Contact, EmailMessage, InterviewEvent, JobApplication, Reminder } from "@/types";

// ---------------------------------------------------------------------------
// Row <-> entity mapping
// ---------------------------------------------------------------------------

export const JOB_COLUMNS = [
  "id", "title", "company", "company_id", "location", "salary", "url", "status",
  "applied_date", "deadline", "follow_up_due", "priority", "job_description",
  "notes", "match_score", "skills_gap", "documents", "star_flashcards",
  "interview_questions", "job_brief", "salary_intel", "auto_apply_status",
  "auto_apply_logs", "employer_review", "fit_category", "multi_agent_outputs",
  "source", "hiring_post", "created_date", "company_logo",
  "origin",
  "postal_code",
  "screenshot_url", "cloudinary_url", "skip_reason",
  "canonical_key", "first_seen_at", "last_seen_at", "posted_at", "closed_at",
  "seniority", "work_mode", "employment_type", "salary_min", "salary_max",
  "salary_currency", "visa_signal", "tech_tags", "source_confidence",
  "sources_count", "ranking_breakdown",
] as const;

export function rowToJob(row: Record<string, unknown>): JobApplication {
  const json = (v: unknown, fallback: unknown) => {
    if (typeof v !== "string" || !v) return fallback;
    try {
      return JSON.parse(v);
    } catch {
      return fallback;
    }
  };
  return {
    id: String(row.id),
    title: String(row.title),
    company: String(row.company),
    companyId: (row.company_id as string) || undefined,
    location: String(row.location ?? ""),
    salary: (row.salary as string) || undefined,
    url: (row.url as string) || undefined,
    status: row.status as JobApplication["status"],
    appliedDate: (row.applied_date as string) || undefined,
    deadline: (row.deadline as string) || undefined,
    followUpDue: (row.follow_up_due as string) || undefined,
    priority: (row.priority as JobApplication["priority"]) || undefined,
    jobDescription: String(row.job_description ?? ""),
    notes: (row.notes as string) || undefined,
    matchScore: row.match_score == null ? undefined : Number(row.match_score),
    skillsGap: json(row.skills_gap, undefined),
    documents: json(row.documents, undefined),
    starFlashcards: json(row.star_flashcards, undefined),
    interviewQuestions: json(row.interview_questions, undefined),
    jobBrief: json(row.job_brief, undefined),
    salaryIntel: json(row.salary_intel, undefined),
    autoApplyStatus: (row.auto_apply_status as JobApplication["autoApplyStatus"]) ?? "idle",
    autoApplyLogs: json(row.auto_apply_logs, []),
    employerReview: json(row.employer_review, undefined),
    fitCategory: (row.fit_category as JobApplication["fitCategory"]) || undefined,
    multiAgentOutputs: json(row.multi_agent_outputs, undefined),
    source: (row.source as string) || undefined,
    hiringPost: row.hiring_post ? Boolean(Number(row.hiring_post)) : undefined,
    createdDate: String(row.created_date),
    companyLogo: (row.company_logo as string) || undefined,
    screenshotUrl: (row.screenshot_url as string) || undefined,
    cloudinaryUrl: (row.cloudinary_url as string) || undefined,
    skipReason: (row.skip_reason as string) || undefined,
    postalCode: (row.postal_code as string) || undefined,
    canonicalKey: (row.canonical_key as string) || undefined,
    firstSeenAt: (row.first_seen_at as string) || undefined,
    lastSeenAt: (row.last_seen_at as string) || undefined,
    postedAt: (row.posted_at as string) || undefined,
    closedAt: (row.closed_at as string) || undefined,
    seniority: (row.seniority as JobApplication["seniority"]) || undefined,
    workMode: (row.work_mode as JobApplication["workMode"]) || undefined,
    employmentType: (row.employment_type as JobApplication["employmentType"]) || undefined,
    salaryMin: row.salary_min == null ? undefined : Number(row.salary_min),
    salaryMax: row.salary_max == null ? undefined : Number(row.salary_max),
    salaryCurrency: (row.salary_currency as string) || undefined,
    origin: (row.origin as string) || "manual",
    sourceConfidence: row.source_confidence == null ? undefined : Number(row.source_confidence),
    sourcesCount: row.sources_count == null ? undefined : Number(row.sources_count),
    rankingBreakdown: json(row.ranking_breakdown, undefined),
    visaSignal: (row.visa_signal as JobApplication["visaSignal"]) || undefined,
    techTags: json(row.tech_tags, undefined),
  };
}

export function jobToRow(job: JobApplication): Record<string, unknown> {
  return {
    id: job.id,
    title: job.title,
    company: job.company,
    company_id: job.companyId ?? null,
    location: job.location ?? "",
    salary: job.salary ?? null,
    url: job.url ?? null,
    status: job.status,
    applied_date: job.appliedDate ?? null,
    deadline: job.deadline ?? null,
    follow_up_due: job.followUpDue ?? null,
    priority: job.priority ?? null,
    job_description: job.jobDescription ?? "",
    notes: job.notes ?? null,
    match_score: job.matchScore ?? null,
    skills_gap: job.skillsGap ? JSON.stringify(job.skillsGap) : null,
    documents: job.documents ? JSON.stringify(job.documents) : null,
    star_flashcards: job.starFlashcards ? JSON.stringify(job.starFlashcards) : null,
    interview_questions: job.interviewQuestions ? JSON.stringify(job.interviewQuestions) : null,
    job_brief: job.jobBrief ? JSON.stringify(job.jobBrief) : null,
    salary_intel: job.salaryIntel ? JSON.stringify(job.salaryIntel) : null,
    auto_apply_status: job.autoApplyStatus ?? "idle",
    auto_apply_logs: job.autoApplyLogs?.length ? JSON.stringify(job.autoApplyLogs) : null,
    employer_review: job.employerReview ? JSON.stringify(job.employerReview) : null,
    fit_category: job.fitCategory ?? null,
    multi_agent_outputs: job.multiAgentOutputs ? JSON.stringify(job.multiAgentOutputs) : null,
    source: job.source ?? null,
    origin: job.origin ?? "manual",
    hiring_post: job.hiringPost ? 1 : 0,
    created_date: job.createdDate,
    company_logo: job.companyLogo ?? null,
    screenshot_url: job.screenshotUrl ?? null,
    cloudinary_url: job.cloudinaryUrl ?? null,
    skip_reason: job.skipReason ?? null,
    postal_code: job.postalCode ?? null,
    canonical_key: job.canonicalKey ?? null,
    first_seen_at: job.firstSeenAt ?? null,
    last_seen_at: job.lastSeenAt ?? null,
    posted_at: job.postedAt ?? null,
    closed_at: job.closedAt ?? null,
    seniority: job.seniority ?? null,
    work_mode: job.workMode ?? null,
    employment_type: job.employmentType ?? null,
    salary_min: job.salaryMin ?? null,
    salary_max: job.salaryMax ?? null,
    salary_currency: job.salaryCurrency ?? null,
    visa_signal: job.visaSignal ?? null,
    tech_tags: job.techTags?.length ? JSON.stringify(job.techTags) : null,
    source_confidence: job.sourceConfidence ?? null,
    sources_count: job.sourcesCount ?? null,
    ranking_breakdown: job.rankingBreakdown ? JSON.stringify(job.rankingBreakdown) : null,
    updated_at: new Date().toISOString(),
  };
}

export function rowToCompany(row: Record<string, unknown>): Company {
  return {
    id: String(row.id),
    name: String(row.name),
    normalizedName: String(row.normalized_name),
    website: String(row.website ?? ""),
    location: String(row.location ?? ""),
    notes: String(row.notes ?? ""),
    createdAt: String(row.created_at),
  };
}

export function rowToContact(row: Record<string, unknown>): Contact {
  return {
    id: String(row.id),
    name: String(row.name),
    role: String(row.role ?? ""),
    company: String(row.company ?? ""),
    companyId: (row.company_id as string) || undefined,
    email: String(row.email ?? ""),
    phone: String(row.phone ?? ""),
    linkedin: String(row.linkedin ?? ""),
    source: (row.source as Contact["source"]) ?? "other",
    relationship: (row.relationship as Contact["relationship"]) ?? "other",
    notes: String(row.notes ?? ""),
    priority: (row.priority as Contact["priority"]) ?? "medium",
    lastContacted: (row.last_contacted as string) || undefined,
    companyIds: parseJsonArray<string>(String(row.company_ids ?? "[]")),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function parseJsonArray<T = unknown>(raw: string, fallback: T[] = [] as T[]): T[] {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : fallback;
  } catch {
    return fallback;
  }
}

export function rowToEmail(row: Record<string, unknown>): EmailMessage {
  return {
    id: String(row.id),
    contactId: (row.contact_id as string) || undefined,
    jobId: (row.job_id as string) || undefined,
    direction: (row.direction as EmailMessage["direction"]) ?? "sent",
    subject: String(row.subject ?? ""),
    body: String(row.body ?? ""),
    sentAt: String(row.sent_at),
    threadId: String(row.thread_id ?? ""),
    status: (row.status as EmailMessage["status"]) ?? "draft",
    read: Boolean(row.read),
  };
}

export function rowToInterview(row: Record<string, unknown>): InterviewEvent {
  return {
    id: String(row.id),
    jobId: (row.job_id as string) || undefined,
    title: String(row.title ?? ""),
    type: (row.type as InterviewEvent["type"]) ?? "video",
    scheduledAt: String(row.scheduled_at),
    durationMin: Number(row.duration_min ?? 45),
    location: String(row.location ?? ""),
    notes: String(row.notes ?? ""),
    status: (row.status as InterviewEvent["status"]) ?? "scheduled",
    rating: row.rating == null ? undefined : Number(row.rating),
    review: (row.review as string) || undefined,
    prep: row.prep ? parseJsonArray(String(row.prep), undefined) as InterviewEvent["prep"] : undefined,
    createdAt: String(row.created_at),
  };
}

export function rowToReminder(row: Record<string, unknown>): Reminder {
  return {
    id: String(row.id),
    kind: (row.kind as Reminder["kind"]) ?? "custom",
    refId: (row.ref_id as string) || undefined,
    dueAt: String(row.due_at),
    done: Boolean(row.done),
    note: String(row.note ?? ""),
    createdAt: String(row.created_at),
  };
}

// ---------------------------------------------------------------------------
// CRUD
// ---------------------------------------------------------------------------
