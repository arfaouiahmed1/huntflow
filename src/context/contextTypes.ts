import type {
  JobApplication,
  UserProfile,
  STARCard,
  SkillsGapAnalysis,
  TailoredDocuments,
  InterviewQuestion,
  JobBrief,
  SalaryIntel,
  GlobalInsights,
  AutoApplyLog,
  LinkedInJob,
  LinkedInProfileData,
  Company,
  Contact,
  EmailMessage,
  InterviewEvent,
  Reminder,
  MailSettings,
  CloudinarySettings,
} from '../types';
import type { LLMSettings, LLMProvider, AgentModelRoute } from '../lib/llm/providers';

export interface AnalyticsStats {
  funnel: { status: string; count: number }[];
  weekly: { week: string; applied: number; interviews: number }[];
  responseRate: { replied: number; sent: number; rate: number };
  overdueFollowUps: number;
  upcomingInterviews: number;
  topCompanies: { company: string; count: number }[];
  contactCount: number;
  openPositions: number;
}

export interface ScrapedJob {
  title: string;
  company: string;
  location: string;
  salary: string;
  description: string;
  screenshot?: string;
  screenshotUrl?: string;
  cloudinary?: string;
  cloudinaryUrl?: string;
}

export interface GeneratePayload {
  type: string;
  job: Partial<JobApplication>;
  profile: UserProfile;
  options?: {
    tone?: string;
    focusSkills?: string[];
    docType?: "tailoredResume" | "coverLetter" | "motivationLetter" | "followUpEmail";
  };
  trackedJobs?: JobApplication[];
  gaps?: string[];
  llmSettings: LLMSettings;
}

export interface LinkedInLoginResult {
  authenticated: boolean;
  profile?: LinkedInProfileData;
  checkpoint?: boolean;
  state?: "signed_in" | "signed_out" | "authwall" | "checkpoint" | "window_closed" | "login_in_progress" | "session_locked" | "error";
  reason?: string;
  recovery?: string;
  method?: "visible_browser" | "session_cookie" | "session_check";
  checkedAt?: string;
}

export interface BatchResult {
  completed: number;
  failed: number;
  failures: { jobId: string; message: string }[];
}

export interface AppContextType {
  applications: JobApplication[];
  profile: UserProfile;
  insights: GlobalInsights | null;
  loadingInsights: boolean;
  llmSettings: LLMSettings;
  setLLMSettings: (s: LLMSettings) => void;
  providers: LLMProvider[];
  updateProviders: (chain: LLMProvider[]) => void;
  agentModelRoutes: AgentModelRoute[];
  updateAgentModelRoutes: (routes: AgentModelRoute[]) => void;
  dataReady: boolean;
  companies: Company[];
  contacts: Contact[];
  emails: EmailMessage[];
  interviews: InterviewEvent[];
  reminders: Reminder[];
  stats: AnalyticsStats | null;
  refreshStats: () => Promise<void>;
  refreshData: () => Promise<void>;
  addApplication: (job: Omit<JobApplication, 'id' | 'createdDate'>) => JobApplication;
  updateApplication: (id: string, partial: Partial<JobApplication>) => void;
  deleteApplication: (id: string) => void;
  updateProfile: (newProfile: UserProfile) => void;
  addCompany: (company: Omit<Company, 'id' | 'normalizedName' | 'createdAt'> & { normalizedName?: string }) => Company;
  updateCompany: (id: string, partial: Partial<Company>) => void;
  deleteCompany: (id: string) => void;
  mergeCompanies: (sourceId: string, targetId: string) => Promise<boolean>;
  addContact: (contact: Omit<Contact, 'id' | 'createdAt' | 'updatedAt'>) => Contact;
  updateContact: (id: string, partial: Partial<Contact>) => void;
  deleteContact: (id: string) => void;
  addEmail: (email: Omit<EmailMessage, 'id' | 'sentAt'>) => EmailMessage;
  /** Put an email the server already stored (e.g. the /api/mail/send result) into state, without a second write. */
  adoptEmail: (email: EmailMessage) => void;
  /** Put jobs the server already stored (e.g. promoted inbox jobs) into state, without a write. */
  adoptApplications: (jobs: JobApplication[]) => void;
  updateEmail: (id: string, partial: Partial<EmailMessage>) => void;
  deleteEmail: (id: string) => void;
  addInterview: (interview: Omit<InterviewEvent, 'id' | 'createdAt'>) => InterviewEvent;
  updateInterview: (id: string, partial: Partial<InterviewEvent>) => void;
  deleteInterview: (id: string) => void;
  addReminder: (reminder: Omit<Reminder, 'id' | 'createdAt'>) => Reminder;
  toggleReminder: (id: string) => void;
  deleteReminder: (id: string) => void;
  mailSettings: MailSettings;
  saveMailSettings: (s: MailSettings) => Promise<boolean>;
  cloudinarySettings: CloudinarySettings;
  saveCloudinarySettings: (s: CloudinarySettings) => Promise<boolean>;
  scrapeJobOffer: (url: string) => Promise<ScrapedJob>;
  generateDocuments: (jobId: string, options?: { tone?: string; focusSkills?: string[] }) => Promise<TailoredDocuments>;
  generateDocument: (
    jobId: string,
    docType: "tailoredResume" | "coverLetter" | "motivationLetter" | "followUpEmail",
    options?: { tone?: string; focusSkills?: string[] }
  ) => Promise<TailoredDocuments>;
  generateMatchAnalysis: (jobId: string) => Promise<SkillsGapAnalysis>;
  generateSTARCards: (jobId: string) => Promise<STARCard[]>;
  generateInterviewQuestions: (jobId: string) => Promise<InterviewQuestion[]>;
  generateJobBrief: (jobId: string) => Promise<JobBrief>;
  generateSalaryIntel: (jobId: string) => Promise<SalaryIntel>;
  generateGlobalInsights: () => Promise<GlobalInsights>;
  triggerAutoApply: (jobId: string, opts?: { submit?: boolean }) => Promise<{
    status: "applied" | "manual_required" | "failed" | "skipped";
    matchScore?: number | null;
    logs?: AutoApplyLog[];
  }>;
  triggerAutoApplyBatch: (
    jobIds: string[],
    opts?: { submit?: boolean; concurrency?: number }
  ) => Promise<BatchResult>;
  triggerMatchBatch: (jobIds: string[], concurrency?: number) => Promise<BatchResult>;
  updateCardStatus: (jobId: string, cardId: string, status: 'unstudied' | 'learning' | 'mastered') => void;
  checkLinkedInSession: () => Promise<LinkedInLoginResult>;
  openLinkedInLogin: () => Promise<LinkedInLoginResult>;
  logoutLinkedIn: () => Promise<void>;
  importLinkedInProfile: (handle: string) => Promise<LinkedInProfileData>;
  searchLinkedInJobs: (searchUrl: string) => Promise<LinkedInJob[]>;
  saveLinkedInJob: (job: LinkedInJob) => JobApplication;
}
