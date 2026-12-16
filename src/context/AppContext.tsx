'use client';

import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useMemo,
  useCallback,
  useRef,
  ReactNode,
} from 'react';
import {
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
  Contact,
  EmailMessage,
  InterviewEvent,
  Reminder,
  MailSettings,
  CloudinarySettings,
} from '../types';
import { initialProfile, initialJobs } from '../lib/initialData';
import {
  LLMSettings,
  LLMProvider,
  AgentModelRoute,
  DEFAULT_LLM_SETTINGS,
  PROVIDER_STORAGE_KEY,
  AGENT_ROUTING_STORAGE_KEY,
  llmSettingsFrom,
} from '../lib/llm/providers';
import { readJsonResponse, toErrorMessage } from '../lib/errors';
import { useToast } from '@/components/ui/Toaster';
import { fetchStats } from '@/lib/api/stats';
import { todayDateOnly } from '@/lib/dateOnly';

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

export type { MailSettings, CloudinarySettings };

export const EMPTY_MAIL_SETTINGS: MailSettings = {
  imapHost: 'imap.gmail.com',
  imapPort: 993,
  imapUser: '',
  imapPass: '',
  smtpHost: 'smtp.gmail.com',
  smtpPort: 587,
  smtpUser: '',
  smtpPass: '',
  fromName: '',
  fromEmail: '',
};

export const EMPTY_CLOUDINARY_SETTINGS: CloudinarySettings = {
  cloudName: '',
  apiKey: '',
  apiSecret: '',
  concurrency: 1,
};

interface ScrapedJob {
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

interface GeneratePayload {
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

interface AppContextType {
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
  saveMailSettings: (s: MailSettings) => void;
  cloudinarySettings: CloudinarySettings;
  saveCloudinarySettings: (s: CloudinarySettings) => Promise<void>;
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

const AppContext = createContext<AppContextType | undefined>(undefined);

/* ------------------------------------------------------------------ *
 * Storage versioning — bump STORAGE_VERSION to wipe stale seed data.
 * Only job data/profile/insights are reset; LLM settings (API keys)
 * are never touched.
 * ------------------------------------------------------------------ */
const STORAGE_VERSION_KEY = "huntflow_storage_version";
const STORAGE_VERSION = "v3";

function storageResetIfStale(): boolean {
  if (typeof window === "undefined") return false;
  try {
    if (localStorage.getItem(STORAGE_VERSION_KEY) === STORAGE_VERSION) return false;
    localStorage.removeItem("job_finder_apps");
    localStorage.removeItem("job_finder_profile");
    localStorage.removeItem("huntflow_insights");
    localStorage.setItem(STORAGE_VERSION_KEY, STORAGE_VERSION);
    return true;
  } catch {
    return false;
  }
}

function readStorage<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback;
  try {
    const saved = localStorage.getItem(key);
    return saved ? (JSON.parse(saved) as T) : fallback;
  } catch {
    return fallback;
  }
}

const extractErrorMessage = async (res: Response): Promise<string> => {
  try {
    const data = await res.json();
    if (typeof data?.error === 'string') return data.error;
    if (typeof data?.error?.message === 'string') return data.error.message;
    if (typeof data?.message === 'string') return data.message;
  } catch {
    /* non-JSON response */
  }
  return `Server returned status ${res.status}`;
};

/**
 * Restores a deleted entity to its exact original position within the current collection,
 * even when multiple concurrent deletions have occurred in arbitrary order.
 */
function restoreEntityAtOriginalIndex<T extends { id: string }>(
  curr: T[],
  item: T,
  prevSnapshot: T[],
  fallbackIndex: number
): T[] {
  if (curr.some((e) => e.id === item.id)) return curr;
  if (curr.length === 0) return [item];

  const targetIndex = prevSnapshot.findIndex((e) => e.id === item.id);
  const effectiveIndex = targetIndex !== -1 ? targetIndex : fallbackIndex;

  // 1. Look for the first successor from the snapshot that currently exists in curr
  const successorIds = new Set(prevSnapshot.slice(effectiveIndex + 1).map((e) => e.id));
  const insertBeforeIndex = curr.findIndex((e) => successorIds.has(e.id));
  if (insertBeforeIndex !== -1) {
    const copy = [...curr];
    copy.splice(insertBeforeIndex, 0, item);
    return copy;
  }

  // 2. Look for the last predecessor from the snapshot that currently exists in curr
  const predecessorIds = new Set(prevSnapshot.slice(0, effectiveIndex).map((e) => e.id));
  let insertAfterIndex = -1;
  for (let i = curr.length - 1; i >= 0; i--) {
    if (predecessorIds.has(curr[i].id)) {
      insertAfterIndex = i;
      break;
    }
  }
  if (insertAfterIndex !== -1) {
    const copy = [...curr];
    copy.splice(insertAfterIndex + 1, 0, item);
    return copy;
  }

  // 3. Fallback: insert at clamped fallbackIndex
  const copy = [...curr];
  copy.splice(Math.min(effectiveIndex, copy.length), 0, item);
  return copy;
}

/**
 * State that is also readable synchronously. Handlers read `ref.current` instead of a stale
 * closure, and updater functions run here, never inside React, so no side effect can fire twice.
 */
function useSyncedState<T>(initial: T) {
  const [state, setState] = useState<T>(initial);
  const ref = useRef<T>(state);
  const set = useCallback((next: T | ((prev: T) => T)) => {
    ref.current = typeof next === 'function' ? (next as (prev: T) => T)(ref.current) : next;
    setState(ref.current);
  }, []);
  return [state, set, ref] as const;
}

export const AppProvider = ({ children }: { children: ReactNode }) => {
  // Keep the first server and browser render identical. Browser-only storage
  // is restored in the mount effect below, then reconciled with SQLite.
  const [applications, setApplications, applicationsRef] = useSyncedState<JobApplication[]>(initialJobs);
  const [profile, setProfile, profileRef] = useSyncedState<UserProfile>(initialProfile);
  const [insights, setInsights] = useState<GlobalInsights | null>(null);
  const [loadingInsights, setLoadingInsights] = useState(false);
  const [llmSettings, setLLMSettings] = useState<LLMSettings>(DEFAULT_LLM_SETTINGS);
  const [providers, setProviders, providersRef] = useSyncedState<LLMProvider[]>([]);
  const [agentModelRoutes, setAgentModelRoutes, agentModelRoutesRef] = useSyncedState<AgentModelRoute[]>([]);
  const [dataReady, setDataReady] = useState(false);

  /* ------------------------- DB collections ------------------------- */

  const [contacts, setContacts, contactsRef] = useSyncedState<Contact[]>([]);
  const [emails, setEmails, emailsRef] = useSyncedState<EmailMessage[]>([]);
  const [interviews, setInterviews, interviewsRef] = useSyncedState<InterviewEvent[]>([]);
  const [reminders, setReminders, remindersRef] = useSyncedState<Reminder[]>([]);
  const [stats, setStats] = useState<AnalyticsStats | null>(null);
  const [mailSettings, setMailSettings, mailSettingsRef] = useSyncedState<MailSettings>(EMPTY_MAIL_SETTINGS);
  const [cloudinarySettings, setCloudinarySettings] = useState<CloudinarySettings>(EMPTY_CLOUDINARY_SETTINGS);

  /* ------------------------- Toast notification & throttling ------------------------- */

  const toast = useToast();
  const lastToastRef = useRef<{ message: string; timestamp: number }>({ message: '', timestamp: 0 });

  const showToastError = useCallback(
    (message: string) => {
      const now = Date.now();
      if (lastToastRef.current.message === message && now - lastToastRef.current.timestamp < 1500) {
        return;
      }
      lastToastRef.current = { message, timestamp: now };
      toast.error(message);
    },
    [toast]
  );

  /* Only the newest stats response may land; an older, slower one is dropped. */
  const statsSeq = useRef(0);
  const refreshStats = useCallback(async () => {
    const seq = ++statsSeq.current;
    try {
      const data = await fetchStats();
      if (seq === statsSeq.current) setStats(data);
    } catch (err) {
      if (seq === statsSeq.current) showToastError(`Stats unavailable: ${toErrorMessage(err)}`);
    }
  }, [showToastError]);

  /* ------------------------- Resilient Persistence Helpers ------------------------- */

  /* Writes to one entity run strictly in order, and a write that a newer one has already replaced
     is skipped (every write carries the full object). Only the newest write may roll the UI back or
     refresh stats, so a stale failure can never undo a newer edit. When the newest write fails, the
     UI goes back past every earlier write that never reached the server, to the last saved state. */
  const writeSeq = useRef(0);
  const writeChain = useRef(new Map<string, Promise<unknown>>());
  const writeLog = useRef(new Map<string, { seq: number; rollback: () => void; saved: boolean }[]>());

  const enqueueWrite = useCallback(async (key: string, rollback: () => void, task: () => Promise<void>) => {
    const seq = ++writeSeq.current;
    const log = writeLog.current.get(key) ?? [];
    const entry = { seq, rollback, saved: false };
    log.push(entry);
    writeLog.current.set(key, log);
    const isLatest = () => log[log.length - 1] === entry;

    const prior = writeChain.current.get(key) ?? Promise.resolve();
    const mine = prior.then(async () => {
      if (!isLatest()) return { err: null as unknown };
      try {
        await task();
        entry.saved = true;
        log.splice(0, log.indexOf(entry));
        return { err: null as unknown };
      } catch (err) {
        return { err };
      }
    });
    writeChain.current.set(key, mine);
    const { err } = await mine;
    const latest = isLatest();
    let rollbackAll = () => {};
    if (latest) {
      const failed: (() => void)[] = [];
      for (let i = log.length - 1; i >= 0 && !log[i].saved; i--) failed.push(log[i].rollback);
      rollbackAll = () => failed.forEach((r) => r());
      writeLog.current.delete(key);
      writeChain.current.delete(key);
    }
    return { ok: err === null, err, latest, rollbackAll };
  }, []);

  const persistEntityWithRollback = useCallback(
    async <T extends { id: string }>(
      collection: string,
      entity: T,
      rollback: () => void,
      actionLabel: string,
      entityLabel?: string
    ): Promise<boolean> => {
      const { ok, err, latest, rollbackAll } = await enqueueWrite(`${collection}:${entity.id}`, rollback, async () => {
        const res = await fetch(`/api/data/${collection}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(entity),
        });
        if (!res.ok) throw new Error(await extractErrorMessage(res));
      });
      if (!ok) {
        if (latest) rollbackAll();
        const label = entityLabel ? ` "${entityLabel}"` : '';
        showToastError(
          `Failed to ${actionLabel}${label}: ${toErrorMessage(err)}.${latest ? ' Changes rolled back.' : ' A newer edit replaced it.'}`
        );
      }
      if (latest) void refreshStats();
      return ok;
    },
    [enqueueWrite, refreshStats, showToastError]
  );

  const deleteEntityWithRollback = useCallback(
    async (
      collection: string,
      id: string,
      rollback: () => void,
      actionLabel: string,
      entityLabel?: string
    ): Promise<boolean> => {
      const { ok, err, latest, rollbackAll } = await enqueueWrite(`${collection}:${id}`, rollback, async () => {
        const res = await fetch(`/api/data/${collection}/${id}`, { method: 'DELETE' });
        if (!res.ok) throw new Error(await extractErrorMessage(res));
      });
      if (!ok) {
        if (latest) rollbackAll();
        const label = entityLabel ? ` "${entityLabel}"` : '';
        showToastError(`Failed to delete ${actionLabel}${label}: ${toErrorMessage(err)}.${latest ? ' Restored.' : ''}`);
      }
      if (latest) void refreshStats();
      return ok;
    },
    [enqueueWrite, refreshStats, showToastError]
  );

  const persistSettingsWithRollback = useCallback(
    async (
      key: string,
      value: string,
      rollback: () => void,
      actionLabel: string
    ): Promise<boolean> => {
      const { ok, err, latest, rollbackAll } = await enqueueWrite(`settings:${key}`, rollback, async () => {
        const res = await fetch('/api/data/settings', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ [key]: value }),
        });
        if (!res.ok) throw new Error(await extractErrorMessage(res));
      });
      if (!ok) {
        if (latest) rollbackAll();
        showToastError(
          `Failed to ${actionLabel}: ${toErrorMessage(err)}.${latest ? ' Changes rolled back.' : ' A newer edit replaced it.'}`
        );
      }
      return ok;
    },
    [enqueueWrite, showToastError]
  );

  const applyDataPayload = useCallback(
    (data: {
      jobs?: JobApplication[];
      contacts?: Contact[];
      emails?: EmailMessage[];
      interviews?: InterviewEvent[];
      reminders?: Reminder[];
      settings?: Record<string, string>;
    }, offlineProfileBase?: UserProfile | null) => {
      if (Array.isArray(data.jobs)) {
        setApplications(data.jobs);
        try { localStorage.setItem('job_finder_apps', JSON.stringify(data.jobs)); } catch { /* quota — SQLite remains source of truth */ }
      }
      setContacts(data.contacts ?? []);
      setEmails(data.emails ?? []);
      setInterviews(data.interviews ?? []);
      setReminders(data.reminders ?? []);
      if (data.settings) {
        if (data.settings.profile) {
          try {
            const dbProfile = JSON.parse(data.settings.profile);
            setProfile((prev) => ({ ...prev, ...dbProfile }));
            const base = offlineProfileBase ?? readStorage<UserProfile | null>('job_finder_profile', null) ?? initialProfile;
            try { localStorage.setItem('job_finder_profile', JSON.stringify({ ...base, ...dbProfile })); } catch { /* quota — SQLite remains source of truth */ }
          } catch {
            /* corrupt profile — keep local */
          }
        }
        if (data.settings.insights) {
          try { setInsights(JSON.parse(data.settings.insights)); } catch { /* corrupt insights */ }
        }
        if (data.settings.mail_settings) {
          try { setMailSettings({ ...EMPTY_MAIL_SETTINGS, ...JSON.parse(data.settings.mail_settings) }); } catch { /* corrupt */ }
        }
        if (data.settings.cloudinary_settings) {
          try { setCloudinarySettings({ ...EMPTY_CLOUDINARY_SETTINGS, ...JSON.parse(data.settings.cloudinary_settings) }); } catch { /* corrupt */ }
        }
        if (data.settings.llm_agent_routes) {
          try {
            const parsed = JSON.parse(data.settings.llm_agent_routes) as AgentModelRoute[];
            if (Array.isArray(parsed)) setAgentModelRoutes(parsed);
          } catch { /* corrupt per-agent model routes */ }
        }
        if (data.settings.llm_providers) {
          try {
            const parsed = JSON.parse(data.settings.llm_providers) as LLMProvider[];
            if (Array.isArray(parsed) && parsed.length) {
              setProviders(parsed);
              const first = parsed.find((p) => p.enabled);
              if (first) setLLMSettings(llmSettingsFrom(first));
            }
          } catch { /* corrupt chain */ }
        }
      }
    },
    [setAgentModelRoutes, setApplications, setContacts, setEmails, setInterviews, setMailSettings, setProfile, setProviders, setReminders]
  );

  const refreshData = useCallback(async () => {
    const results = await Promise.allSettled([
      fetch('/api/data', { cache: 'no-store' }),
      fetch('/api/vault', { cache: 'no-store' }),
    ]);
    const dataResult = results[0];
    const vaultResult = results[1];

    if (dataResult.status === 'fulfilled' && dataResult.value.ok) {
      try {
        const data = await dataResult.value.json();
        applyDataPayload(data);
      } catch (err) {
        showToastError(`Data refresh failed: ${toErrorMessage(err)}`);
      }
    } else if (dataResult.status === 'fulfilled' && !dataResult.value.ok) {
      showToastError(`Data refresh failed: ${dataResult.value.status}`);
    } else if (dataResult.status === 'rejected') {
      showToastError(`Data refresh failed: ${toErrorMessage(dataResult.reason)}`);
    }

    if (vaultResult.status === 'fulfilled' && vaultResult.value.ok) {
      try {
        const v = await vaultResult.value.json();
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('huntflow:vault-refreshed', { detail: v }));
        }
      } catch (err) {
        showToastError(`Vault refresh failed: ${toErrorMessage(err)}`);
      }
    } else if (vaultResult.status === 'rejected') {
      showToastError(`Vault refresh failed: ${toErrorMessage(vaultResult.reason)}`);
    }

    try {
      const data = await fetchStats();
      setStats(data);
    } catch (err) {
      showToastError(`Stats unavailable: ${toErrorMessage(err)}`);
    }
    setDataReady(true);
  }, [applyDataPayload, showToastError]);

  /* Hydrate from the DB once on mount; localStorage is the offline fallback. */
  useEffect(() => {
    let cancelled = false;
    const storageWasReset = storageResetIfStale();
    const offlineApplications = storageWasReset
      ? initialJobs
      : readStorage<JobApplication[]>('job_finder_apps', initialJobs);
    const storedProfile = storageWasReset
      ? null
      : readStorage<UserProfile | null>('job_finder_profile', null);
    const offlineProfile = storedProfile &&
      (storedProfile.name === 'Alex Rivera' || storedProfile.email === 'alex.rivera@example.com')
      ? { ...storedProfile, ...initialProfile }
      : storedProfile ?? initialProfile;
    const offlineInsights = storageWasReset
      ? null
      : readStorage<GlobalInsights | null>('huntflow_insights', null);
    const offlineLLMSettings = readStorage(PROVIDER_STORAGE_KEY, DEFAULT_LLM_SETTINGS);
    const offlineAgentModelRoutes = storageWasReset
      ? []
      : readStorage<AgentModelRoute[]>(AGENT_ROUTING_STORAGE_KEY, []);

    const hydrate = async () => {
      await Promise.resolve();
      if (cancelled) return;
      setApplications(offlineApplications);
      setProfile(offlineProfile);
      setInsights(offlineInsights);
      setLLMSettings(offlineLLMSettings);
      setAgentModelRoutes(offlineAgentModelRoutes);

      try {
        const res = await fetch('/api/data', { cache: 'no-store' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (cancelled) return;
        applyDataPayload(data, offlineProfile);
        // Warm vault cache in parallel — hydration reflects imported docs without reload
        fetch('/api/vault', { cache: 'no-store' })
          .then(async (r) => {
            if (!r.ok || cancelled) return;
            try {
              const v = await r.json();
              window.dispatchEvent(new CustomEvent('huntflow:vault-refreshed', { detail: v }));
            } catch (err) {
              if (!cancelled) showToastError(`Vault warm failed: ${toErrorMessage(err)}`);
            }
          })
          .catch((err) => {
            if (!cancelled) showToastError(`Vault warm failed: ${toErrorMessage(err)}`);
          });
        if (!cancelled) setDataReady(true);
      } catch (err) {
        if (!cancelled) {
          showToastError(`Hydration failed: ${toErrorMessage(err)}`);
          setDataReady(true);
        }
      }
    };
    hydrate();
    fetchStats()
      .then((d) => {
        if (!cancelled && d) setStats(d);
      })
      .catch((err) => {
        if (!cancelled) showToastError(`Stats unavailable: ${toErrorMessage(err)}`);
      });
    return () => { cancelled = true; };
  }, [applyDataPayload, setAgentModelRoutes, setApplications, setProfile, showToastError]);

  /* LocalStorage mirrors stay for offline fallback */
  useEffect(() => {
    if (dataReady) localStorage.setItem('job_finder_apps', JSON.stringify(applications));
  }, [applications, dataReady]);

  useEffect(() => {
    if (dataReady) localStorage.setItem('job_finder_profile', JSON.stringify(profile));
  }, [profile, dataReady]);

  useEffect(() => {
    if (dataReady) {
      localStorage.setItem(PROVIDER_STORAGE_KEY, JSON.stringify({
        providerId: llmSettings.providerId,
        apiKey: "",
        model: llmSettings.model,
        baseURL: llmSettings.baseURL,
        temperature: llmSettings.temperature,
      }));
    }
  }, [llmSettings, dataReady]);

  useEffect(() => {
    if (dataReady) localStorage.setItem(AGENT_ROUTING_STORAGE_KEY, JSON.stringify(agentModelRoutes));
  }, [agentModelRoutes, dataReady]);

  useEffect(() => {
    if (!dataReady) return;
    if (insights) localStorage.setItem('huntflow_insights', JSON.stringify(insights));
    else localStorage.removeItem('huntflow_insights');
  }, [insights, dataReady]);

  /* ------------------------- Settings & Providers ------------------------- */

  const updateProviders = useCallback(
    (chain: LLMProvider[]) => {
      const prevProviders = providersRef.current;
      const prevLLMSettings = llmSettings;
      setProviders(chain);
      localStorage.setItem('huntflow_provider_chain', JSON.stringify(chain));
      const first = chain.find((p) => p.enabled);
      if (first) setLLMSettings(llmSettingsFrom(first));

      void persistSettingsWithRollback(
        'llm_providers',
        JSON.stringify(chain),
        () => {
          setProviders(prevProviders);
          localStorage.setItem('huntflow_provider_chain', JSON.stringify(prevProviders));
          setLLMSettings(prevLLMSettings);
        },
        'update LLM provider chain'
      );
    },
    [llmSettings, persistSettingsWithRollback, providersRef, setProviders]
  );

  const updateAgentModelRoutes = useCallback(
    (routes: AgentModelRoute[]) => {
      const previous = agentModelRoutesRef.current;
      setAgentModelRoutes(routes);
      localStorage.setItem(AGENT_ROUTING_STORAGE_KEY, JSON.stringify(routes));
      void persistSettingsWithRollback(
        'llm_agent_routes',
        JSON.stringify(routes),
        () => {
          setAgentModelRoutes(previous);
          localStorage.setItem(AGENT_ROUTING_STORAGE_KEY, JSON.stringify(previous));
        },
        'update per-agent model routing'
      );
    },
    [agentModelRoutesRef, persistSettingsWithRollback, setAgentModelRoutes]
  );

  const saveMailSettings = useCallback(
    (s: MailSettings) => {
      const prevMail = mailSettingsRef.current;
      setMailSettings(s);
      void persistSettingsWithRollback(
        'mail_settings',
        JSON.stringify(s),
        () => setMailSettings(prevMail),
        'save mail settings'
      );
    },
    [mailSettingsRef, persistSettingsWithRollback, setMailSettings]
  );

  const saveCloudinarySettings = useCallback(
    async (s: CloudinarySettings) => {
      const prevCloudinary = cloudinarySettings;
      setCloudinarySettings(s);
      await persistSettingsWithRollback(
        'cloudinary_settings',
        JSON.stringify(s),
        () => setCloudinarySettings(prevCloudinary),
        'save Cloudinary settings'
      );
    },
    [cloudinarySettings, persistSettingsWithRollback]
  );

  const updateProfile = useCallback(
    (newProfile: UserProfile) => {
      const prevProfile = profileRef.current;
      setProfile(newProfile);
      localStorage.setItem('job_finder_profile', JSON.stringify(newProfile));
      void persistSettingsWithRollback(
        'profile',
        JSON.stringify(newProfile),
        () => {
          setProfile(prevProfile);
          localStorage.setItem('job_finder_profile', JSON.stringify(prevProfile));
        },
        'save profile'
      );
    },
    [persistSettingsWithRollback, profileRef, setProfile]
  );

  /* After marking a job as applied, scan the inbox for any mail from that
     company (replies, rejection/offer notices) and fold them into the app. */
  const syncInboxAfterApply = useCallback(async () => {
    try {
      const res = await fetch('/api/mail/sync', { method: 'POST', cache: 'no-store' });
      if (!res.ok) return;
      const full = await fetch('/api/data', { cache: 'no-store' });
      if (full.ok) {
        const d = await full.json();
        if (Array.isArray(d?.emails)) {
          setEmails((prev) => {
            const existingIds = new Set(prev.map((e) => e.id));
            const additions = d.emails.filter((e: EmailMessage) => !existingIds.has(e.id));
            return additions.length > 0 ? [...prev, ...additions] : prev;
          });
        }
        if (Array.isArray(d?.interviews)) {
          setInterviews((prev) => {
            const existingIds = new Set(prev.map((i) => i.id));
            const additions = d.interviews.filter((i: InterviewEvent) => !existingIds.has(i.id));
            return additions.length > 0 ? [...prev, ...additions] : prev;
          });
        }
      }
      refreshStats();
    } catch (err) {
      showToastError(`Inbox sync failed: ${toErrorMessage(err)}`);
    }
  }, [refreshStats, setEmails, setInterviews, showToastError]);

  /* ------------------------- Applications CRUD ------------------------- */

  const addApplication = useCallback(
    (data: Omit<JobApplication, 'id' | 'createdDate'>): JobApplication => {
      const newApp: JobApplication = {
        ...data,
        id: 'job-' + crypto.randomUUID(),
        createdDate: todayDateOnly(),
        autoApplyStatus: data.autoApplyStatus || 'idle',
        autoApplyLogs: data.autoApplyLogs || [],
      };
      setApplications((prev) => [newApp, ...prev]);

      void persistEntityWithRollback(
        'jobs',
        newApp,
        () => setApplications((prev) => prev.filter((app) => app.id !== newApp.id)),
        'add application',
        newApp.title || 'Untitled'
      );
      return newApp;
    },
    [persistEntityWithRollback, setApplications]
  );

  const adoptApplications = useCallback(
    (jobs: JobApplication[]) => {
      if (jobs.length === 0) return;
      const incoming = new Map(jobs.map((j) => [j.id, j]));
      setApplications((prev) => [
        ...jobs.filter((j) => !prev.some((a) => a.id === j.id)),
        ...prev.map((a) => incoming.get(a.id) ?? a),
      ]);
    },
    [setApplications]
  );

  const updateApplication = useCallback(
    (id: string, partial: Partial<JobApplication>) => {
      const previous = applicationsRef.current.find((a) => a.id === id);
      if (!previous) return;
      const justApplied = partial.status === 'applied' && previous.status !== 'applied';
      const updated = { ...previous, ...partial };
      setApplications((prev) => prev.map((app) => (app.id === id ? updated : app)));

      void (async () => {
        const ok = await persistEntityWithRollback(
          'jobs',
          updated,
          () => setApplications((curr) => curr.map((app) => (app.id === id ? previous : app))),
          'update application',
          previous.title || 'Job'
        );
        if (ok && justApplied) void syncInboxAfterApply();
      })();
    },
    [applicationsRef, persistEntityWithRollback, setApplications, syncInboxAfterApply]
  );

  const deleteApplication = useCallback(
    (id: string) => {
      const snapshot = applicationsRef.current;
      const targetIndex = snapshot.findIndex((a) => a.id === id);
      if (targetIndex === -1) return;
      const previous = snapshot[targetIndex];

      /* The server deletes a job's emails, interviews and reminders with it; mirror that here. */
      const emailsSnapshot = emailsRef.current;
      const interviewsSnapshot = interviewsRef.current;
      const remindersSnapshot = remindersRef.current;
      const droppedEmails = emailsSnapshot.filter((e) => e.jobId === id);
      const droppedInterviews = interviewsSnapshot.filter((it) => it.jobId === id);
      const droppedReminders = remindersSnapshot.filter((r) => r.refId === id);

      setApplications((prev) => prev.filter((app) => app.id !== id));
      setEmails((prev) => prev.filter((e) => e.jobId !== id));
      setInterviews((prev) => prev.filter((it) => it.jobId !== id));
      setReminders((prev) => prev.filter((r) => r.refId !== id));

      void deleteEntityWithRollback(
        'jobs',
        id,
        () => {
          setApplications((curr) => restoreEntityAtOriginalIndex(curr, previous, snapshot, targetIndex));
          setEmails((curr) => droppedEmails.reduce((acc, e) => restoreEntityAtOriginalIndex(acc, e, emailsSnapshot, emailsSnapshot.indexOf(e)), curr));
          setInterviews((curr) => droppedInterviews.reduce((acc, it) => restoreEntityAtOriginalIndex(acc, it, interviewsSnapshot, interviewsSnapshot.indexOf(it)), curr));
          setReminders((curr) => droppedReminders.reduce((acc, r) => restoreEntityAtOriginalIndex(acc, r, remindersSnapshot, remindersSnapshot.indexOf(r)), curr));
        },
        'application',
        previous.title || 'Job'
      );
    },
    [applicationsRef, deleteEntityWithRollback, emailsRef, interviewsRef, remindersRef, setApplications, setEmails, setInterviews, setReminders]
  );

  /* ------------------------- Contacts ------------------------- */

  const addContact = useCallback(
    (data: Omit<Contact, 'id' | 'createdAt' | 'updatedAt'>): Contact => {
      const now = new Date().toISOString();
      const contact: Contact = { ...data, id: 'c-' + crypto.randomUUID(), createdAt: now, updatedAt: now };
      setContacts((prev) => [contact, ...prev]);

      void persistEntityWithRollback(
        'contacts',
        contact,
        () => setContacts((prev) => prev.filter((c) => c.id !== contact.id)),
        'add contact',
        contact.name || 'Contact'
      );
      return contact;
    },
    [persistEntityWithRollback, setContacts]
  );

  const updateContact = useCallback(
    (id: string, partial: Partial<Contact>) => {
      const previous = contactsRef.current.find((c) => c.id === id);
      if (!previous) return;
      const updated = { ...previous, ...partial, updatedAt: new Date().toISOString() };
      setContacts((prev) => prev.map((c) => (c.id === id ? updated : c)));

      void persistEntityWithRollback(
        'contacts',
        updated,
        () => setContacts((curr) => curr.map((c) => (c.id === id ? previous : c))),
        'update contact',
        previous.name || 'Contact'
      );
    },
    [contactsRef, persistEntityWithRollback, setContacts]
  );

  const deleteContact = useCallback(
    (id: string) => {
      const snapshot = contactsRef.current;
      const targetIndex = snapshot.findIndex((c) => c.id === id);
      if (targetIndex === -1) return;
      const previous = snapshot[targetIndex];
      setContacts((prev) => prev.filter((c) => c.id !== id));

      void deleteEntityWithRollback(
        'contacts',
        id,
        () => setContacts((curr) => restoreEntityAtOriginalIndex(curr, previous, snapshot, targetIndex)),
        'contact',
        previous.name || 'Contact'
      );
    },
    [contactsRef, deleteEntityWithRollback, setContacts]
  );

  /* ------------------------- Emails ------------------------- */

  const addEmail = useCallback(
    (data: Omit<EmailMessage, 'id' | 'sentAt'>): EmailMessage => {
      const email: EmailMessage = { ...data, id: 'e-' + crypto.randomUUID(), sentAt: new Date().toISOString() };
      setEmails((prev) => [email, ...prev]);

      void persistEntityWithRollback(
        'emails',
        email,
        () => setEmails((prev) => prev.filter((e) => e.id !== email.id)),
        'save email',
        email.subject || 'Email'
      );
      return email;
    },
    [persistEntityWithRollback, setEmails]
  );

  const adoptEmail = useCallback(
    (email: EmailMessage) => {
      setEmails((prev) => [email, ...prev.filter((e) => e.id !== email.id)]);
      void refreshStats();
    },
    [refreshStats, setEmails]
  );

  const updateEmail = useCallback(
    (id: string, partial: Partial<EmailMessage>) => {
      const previous = emailsRef.current.find((e) => e.id === id);
      if (!previous) return;
      const updated = { ...previous, ...partial };
      setEmails((prev) => prev.map((e) => (e.id === id ? updated : e)));

      void persistEntityWithRollback(
        'emails',
        updated,
        () => setEmails((curr) => curr.map((e) => (e.id === id ? previous : e))),
        'update email',
        previous.subject || 'Email'
      );
    },
    [emailsRef, persistEntityWithRollback, setEmails]
  );

  const deleteEmail = useCallback(
    (id: string) => {
      const snapshot = emailsRef.current;
      const targetIndex = snapshot.findIndex((e) => e.id === id);
      if (targetIndex === -1) return;
      const previous = snapshot[targetIndex];
      setEmails((prev) => prev.filter((e) => e.id !== id));

      void deleteEntityWithRollback(
        'emails',
        id,
        () => setEmails((curr) => restoreEntityAtOriginalIndex(curr, previous, snapshot, targetIndex)),
        'email',
        previous.subject || 'Email'
      );
    },
    [deleteEntityWithRollback, emailsRef, setEmails]
  );

  /* ------------------------- Interviews ------------------------- */

  const addInterview = useCallback(
    (data: Omit<InterviewEvent, 'id' | 'createdAt'>): InterviewEvent => {
      const interview: InterviewEvent = { ...data, id: 'i-' + crypto.randomUUID(), createdAt: new Date().toISOString() };
      setInterviews((prev) => [...prev, interview]);

      void persistEntityWithRollback(
        'interviews',
        interview,
        () => setInterviews((prev) => prev.filter((it) => it.id !== interview.id)),
        'schedule interview',
        interview.title || 'Interview'
      );
      return interview;
    },
    [persistEntityWithRollback, setInterviews]
  );

  const updateInterview = useCallback(
    (id: string, partial: Partial<InterviewEvent>) => {
      const previous = interviewsRef.current.find((it) => it.id === id);
      if (!previous) return;
      const updated = { ...previous, ...partial };
      setInterviews((prev) => prev.map((it) => (it.id === id ? updated : it)));

      void persistEntityWithRollback(
        'interviews',
        updated,
        () => setInterviews((curr) => curr.map((it) => (it.id === id ? previous : it))),
        'update interview',
        previous.title || 'Interview'
      );
    },
    [interviewsRef, persistEntityWithRollback, setInterviews]
  );

  const deleteInterview = useCallback(
    (id: string) => {
      const snapshot = interviewsRef.current;
      const targetIndex = snapshot.findIndex((it) => it.id === id);
      if (targetIndex === -1) return;
      const previous = snapshot[targetIndex];
      setInterviews((prev) => prev.filter((it) => it.id !== id));

      void deleteEntityWithRollback(
        'interviews',
        id,
        () => setInterviews((curr) => restoreEntityAtOriginalIndex(curr, previous, snapshot, targetIndex)),
        'interview',
        previous.title || 'Interview'
      );
    },
    [deleteEntityWithRollback, interviewsRef, setInterviews]
  );

  /* ------------------------- Reminders ------------------------- */

  const addReminder = useCallback(
    (data: Omit<Reminder, 'id' | 'createdAt'>): Reminder => {
      const reminder: Reminder = { ...data, id: 'r-' + crypto.randomUUID(), createdAt: new Date().toISOString() };
      setReminders((prev) => [...prev, reminder]);

      void persistEntityWithRollback(
        'reminders',
        reminder,
        () => setReminders((prev) => prev.filter((r) => r.id !== reminder.id)),
        'create reminder',
        reminder.note || 'Reminder'
      );
      return reminder;
    },
    [persistEntityWithRollback, setReminders]
  );

  const toggleReminder = useCallback(
    (id: string) => {
      const previous = remindersRef.current.find((r) => r.id === id);
      if (!previous) return;
      const updated = { ...previous, done: !previous.done };
      setReminders((prev) => prev.map((r) => (r.id === id ? updated : r)));

      void persistEntityWithRollback(
        'reminders',
        updated,
        () => setReminders((curr) => curr.map((r) => (r.id === id ? previous : r))),
        'toggle reminder',
        previous.note || 'Reminder'
      );
    },
    [persistEntityWithRollback, remindersRef, setReminders]
  );

  const deleteReminder = useCallback(
    (id: string) => {
      const snapshot = remindersRef.current;
      const targetIndex = snapshot.findIndex((r) => r.id === id);
      if (targetIndex === -1) return;
      const previous = snapshot[targetIndex];
      setReminders((prev) => prev.filter((r) => r.id !== id));

      void deleteEntityWithRollback(
        'reminders',
        id,
        () => setReminders((curr) => restoreEntityAtOriginalIndex(curr, previous, snapshot, targetIndex)),
        'reminder',
        previous.note || 'Reminder'
      );
    },
    [deleteEntityWithRollback, remindersRef, setReminders]
  );

  /* ------------------------- Scrape ------------------------- */

  const scrapeJobOffer = useCallback(async (url: string): Promise<ScrapedJob> => {
    const res = await fetch('/api/scrape', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
    });
    const data = await readJsonResponse<Partial<ScrapedJob> & { error?: unknown }>(res);
    if (!res.ok) {
      const detail = typeof data?.error === 'string' ? data.error : `Scrape failed (HTTP ${res.status}).`;
      throw new Error(detail);
    }
    if (!data || typeof data.title !== 'string' || typeof data.company !== 'string' || typeof data.description !== 'string') {
      throw new Error('Scrape returned no structured job data. Try Manual Entry or paste the job description.');
    }
    return {
      title: data.title.trim() || 'Software Engineer',
      company: data.company.trim() || 'Unknown Company',
      location: typeof data.location === 'string' && data.location.trim() ? data.location : 'Remote / Flexible',
      salary: typeof data.salary === 'string' && data.salary.trim() ? data.salary : 'Competitive Salary',
      description: data.description.trim(),
      screenshot: data.screenshot || data.screenshotUrl,
      screenshotUrl: data.screenshotUrl || data.screenshot,
      cloudinary: data.cloudinary || data.cloudinaryUrl,
      cloudinaryUrl: data.cloudinaryUrl || data.cloudinary,
    };
  }, []);

  /* ------------------------- AI generation ------------------------- */

  const callGenerate = useCallback(async (payload: GeneratePayload) => {
    const res = await fetch('/api/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data?.error?.message || data?.error || 'AI generation failed.');
    return data;
  }, []);

  const jobPayload = useCallback(
    (job: JobApplication) => ({
      id: job.id,
      title: job.title,
      company: job.company,
      location: job.location,
      salary: job.salary,
      url: job.url,
      jobDescription: job.jobDescription,
      matchScore: job.matchScore,
      status: job.status,
    }),
    []
  );

  const generateDocuments = useCallback(
    async (jobId: string, options?: { tone?: string; focusSkills?: string[] }): Promise<TailoredDocuments> => {
      const job = applicationsRef.current.find((a) => a.id === jobId);
      if (!job) throw new Error('Job not found.');
      const data = await callGenerate({
        type: 'documents',
        job: jobPayload(job),
        profile,
        options,
        llmSettings,
      });
      const docs: TailoredDocuments = data.documents || {};
      updateApplication(jobId, { documents: { ...job.documents, ...docs } });
      return docs;
    },
    [applicationsRef, callGenerate, jobPayload, llmSettings, profile, updateApplication]
  );

  const generateDocument = useCallback(
    async (
      jobId: string,
      docType: 'tailoredResume' | 'coverLetter' | 'motivationLetter' | 'followUpEmail',
      options?: { tone?: string; focusSkills?: string[] }
    ): Promise<TailoredDocuments> => {
      const job = applicationsRef.current.find((a) => a.id === jobId);
      if (!job) throw new Error('Job not found.');
      const data = await callGenerate({
        type: 'documents',
        job: jobPayload(job),
        profile,
        options: { ...options, docType },
        llmSettings,
      });
      const docs: TailoredDocuments = data.documents || {};
      updateApplication(jobId, { documents: { ...job.documents, ...docs } });
      return docs;
    },
    [applicationsRef, callGenerate, jobPayload, llmSettings, profile, updateApplication]
  );

  const generateMatchAnalysis = useCallback(
    async (jobId: string): Promise<SkillsGapAnalysis> => {
      const job = applicationsRef.current.find((a) => a.id === jobId);
      if (!job) throw new Error('Job not found.');
      const data = await callGenerate({
        type: 'match_analysis',
        job: jobPayload(job),
        profile,
        llmSettings,
      });
      const analysis: SkillsGapAnalysis = data.analysis;
      updateApplication(jobId, { matchScore: analysis.matchScore, skillsGap: analysis });
      return analysis;
    },
    [applicationsRef, callGenerate, jobPayload, llmSettings, profile, updateApplication]
  );

  const generateSTARCards = useCallback(
    async (jobId: string): Promise<STARCard[]> => {
      const job = applicationsRef.current.find((a) => a.id === jobId);
      if (!job) throw new Error('Job not found.');
      const data = await callGenerate({
        type: 'star_flashcards',
        job: jobPayload(job),
        profile,
        llmSettings,
      });
      const cards: STARCard[] = data.cards || [];
      updateApplication(jobId, { starFlashcards: cards });
      return cards;
    },
    [applicationsRef, callGenerate, jobPayload, llmSettings, profile, updateApplication]
  );

  const generateInterviewQuestions = useCallback(
    async (jobId: string): Promise<InterviewQuestion[]> => {
      const job = applicationsRef.current.find((a) => a.id === jobId);
      if (!job) throw new Error('Job not found.');
      const data = await callGenerate({
        type: 'interview_questions',
        job: jobPayload(job),
        profile,
        llmSettings,
      });
      const questions: InterviewQuestion[] = data.questions || [];
      updateApplication(jobId, { interviewQuestions: questions });
      return questions;
    },
    [applicationsRef, callGenerate, jobPayload, llmSettings, profile, updateApplication]
  );

  const generateJobBrief = useCallback(
    async (jobId: string): Promise<JobBrief> => {
      const job = applicationsRef.current.find((a) => a.id === jobId);
      if (!job) throw new Error('Job not found.');
      const data = await callGenerate({
        type: 'job_brief',
        job: jobPayload(job),
        profile,
        llmSettings,
      });
      const brief: JobBrief = data.brief;
      updateApplication(jobId, { jobBrief: brief });
      return brief;
    },
    [applicationsRef, callGenerate, jobPayload, llmSettings, profile, updateApplication]
  );

  const generateSalaryIntel = useCallback(
    async (jobId: string): Promise<SalaryIntel> => {
      const job = applicationsRef.current.find((a) => a.id === jobId);
      if (!job) throw new Error('Job not found.');
      const data = await callGenerate({
        type: 'salary_intel',
        job: jobPayload(job),
        profile,
        llmSettings,
      });
      const salary: SalaryIntel = data.salary;
      updateApplication(jobId, { salaryIntel: salary });
      return salary;
    },
    [applicationsRef, callGenerate, jobPayload, llmSettings, profile, updateApplication]
  );

  const generateGlobalInsights = useCallback(async (): Promise<GlobalInsights> => {
    setLoadingInsights(true);
    const gaps = Array.from(
      new Set(applications.flatMap((a) => a.skillsGap?.missingSkills ?? []))
    ).slice(0, 12);

    try {
      const [recsData, roadmapData, reportData] = await Promise.all([
        callGenerate({
          type: 'recommendations',
          job: { title: profile.targetTitle, company: '', jobDescription: '', location: '' },
          profile,
          trackedJobs: applications,
          llmSettings,
        }),
        callGenerate({
          type: 'skill_roadmap',
          job: { title: profile.targetTitle, company: '', jobDescription: '', location: '' },
          profile,
          gaps,
          llmSettings,
        }),
        callGenerate({
          type: 'pipeline_report',
          job: { title: profile.targetTitle, company: '', jobDescription: '', location: '' },
          profile,
          trackedJobs: applications,
          llmSettings,
        }),
      ]);

      const next: GlobalInsights = {
        recommendations: recsData.recommendations || [],
        roadmap: roadmapData.roadmap || [],
        report: reportData.report,
        generatedAt: new Date().toISOString(),
      };
      setInsights(next);
      void persistSettingsWithRollback(
        'insights',
        JSON.stringify(next),
        () => setInsights(null),
        'save global insights'
      );
      return next;
    } finally {
      setLoadingInsights(false);
    }
  }, [applications, callGenerate, llmSettings, persistSettingsWithRollback, profile]);

  /* ------------------------- Auto-apply agent ------------------------- */

  const triggerAutoApply = useCallback(
    async (jobId: string, opts?: { submit?: boolean }) => {
      const job = applicationsRef.current.find((a) => a.id === jobId);
      if (!job) throw new Error('Job not found.');

      const submit = opts?.submit ?? false;
      updateApplication(jobId, {
        autoApplyStatus: 'queued',
        autoApplyLogs: [
          { timestamp: new Date().toLocaleTimeString(), message: `LangGraph agent queued for ${job.company}`, type: 'info' },
        ],
      });

      try {
        const res = await fetch('/api/apply-agent', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            job: jobPayload(job),
            profile,
            documents: job.documents ?? {},
            submit,
            llmSettings,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data?.error?.message || data?.error || 'Agent execution failed.');

        const finalStatus: 'applied' | 'manual_required' | 'failed' | 'skipped' =
          data.status === 'applied'
            ? 'applied'
            : data.status === 'skipped'
            ? 'skipped'
            : data.status === 'manual_required'
            ? 'manual_required'
            : 'failed';

        updateApplication(jobId, {
          autoApplyStatus: finalStatus === 'skipped' ? 'idle' : finalStatus,
          autoApplyLogs: data.logs || [],
          status: data.status === 'applied' ? 'applied' : job.status,
          appliedDate: data.status === 'applied' ? todayDateOnly() : job.appliedDate,
          ...(typeof data.matchScore === 'number' && !job.matchScore ? { matchScore: data.matchScore } : {}),
        });

        return { status: finalStatus, matchScore: data.matchScore ?? null, logs: data.logs || [] };
      } catch (err) {
        const message = toErrorMessage(err);
        updateApplication(jobId, {
          autoApplyStatus: 'failed',
          autoApplyLogs: [
            ...(job.autoApplyLogs || []),
            { timestamp: new Date().toLocaleTimeString(), message: `Agent failed: ${message}`, type: 'error' },
          ],
        });
        throw err;
      }
    },
    [applicationsRef, jobPayload, llmSettings, profile, updateApplication]
  );

  /* Runs `task` over the ids with bounded concurrency and reports every per-job failure. */
  const runBatch = useCallback(
    async (jobIds: string[], concurrency: number, task: (id: string) => Promise<boolean>): Promise<BatchResult> => {
      const result: BatchResult = { completed: 0, failed: 0, failures: [] };
      const queue = [...jobIds];
      const workers = Array.from({ length: Math.max(1, Math.min(concurrency, 8)) }).map(async () => {
        while (queue.length > 0) {
          const id = queue.shift();
          if (!id) break;
          try {
            if (await task(id)) result.completed++;
            else {
              result.failed++;
              result.failures.push({ jobId: id, message: 'The agent did not complete this job.' });
            }
          } catch (err) {
            result.failed++;
            result.failures.push({ jobId: id, message: toErrorMessage(err) });
          }
        }
      });
      await Promise.all(workers);
      return result;
    },
    []
  );

  const triggerAutoApplyBatch = useCallback(
    (jobIds: string[], opts?: { submit?: boolean; concurrency?: number }) =>
      runBatch(jobIds, opts?.concurrency || cloudinarySettings.concurrency || 3, async (id) => {
        const res = await triggerAutoApply(id, opts);
        return res.status === 'applied' || res.status === 'manual_required';
      }),
    [cloudinarySettings.concurrency, runBatch, triggerAutoApply]
  );

  const triggerMatchBatch = useCallback(
    (jobIds: string[], concurrency = 4) =>
      runBatch(jobIds, concurrency, async (id) => {
        await generateMatchAnalysis(id);
        return true;
      }),
    [generateMatchAnalysis, runBatch]
  );

  /* ------------------------- Flashcards ------------------------- */

  const updateCardStatus = useCallback(
    (jobId: string, cardId: string, status: 'unstudied' | 'learning' | 'mastered') => {
      const job = applicationsRef.current.find((a) => a.id === jobId);
      if (!job || !job.starFlashcards) return;
      const updatedCards = job.starFlashcards.map((card) => (card.id === cardId ? { ...card, status } : card));
      updateApplication(jobId, { starFlashcards: updatedCards });
    },
    [applicationsRef, updateApplication]
  );

  /* ------------------------- LinkedIn ------------------------- */

  const checkLinkedInSession = useCallback(async (): Promise<LinkedInLoginResult> => {
    const res = await fetch('/api/linkedin/session', { cache: 'no-store' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        authenticated: false,
        state: "error",
        reason: data?.error || "LinkedIn session check failed.",
        recovery: "Confirm the Scrapling agent is running, then retry.",
        method: "session_check",
      };
    }
    return data as LinkedInLoginResult;
  }, []);

  const openLinkedInLogin = useCallback(async (): Promise<LinkedInLoginResult> => {
    const res = await fetch('/api/linkedin/login', { method: 'POST' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || 'LinkedIn login window failed.');
    return {
      authenticated: Boolean(data?.authenticated),
      profile: data?.profile as LinkedInProfileData | undefined,
      checkpoint: Boolean(data?.checkpoint),
      state: data?.state,
      reason: data?.reason,
      recovery: data?.recovery,
      method: data?.method,
      checkedAt: data?.checkedAt,
    };
  }, []);

  const logoutLinkedIn = useCallback(async (): Promise<void> => {
    await fetch('/api/linkedin/logout', { method: 'POST' });
  }, []);

  const importLinkedInProfile = useCallback(async (handle: string): Promise<LinkedInProfileData> => {
    const res = await fetch('/api/linkedin/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: handle }),
    });
    const data = await res.json();
    if (!res.ok || !data.authenticated) {
      throw new Error(data?.error || 'LinkedIn session expired or unavailable.');
    }
    return data.profile;
  }, []);

  const searchLinkedInJobs = useCallback(async (searchUrl: string): Promise<LinkedInJob[]> => {
    const res = await fetch('/api/linkedin/jobs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: searchUrl }),
    });
    const data = await res.json();
    if (!res.ok || !data.authenticated) {
      throw new Error(data?.error || 'LinkedIn session expired or search failed.');
    }
    return data.jobs || [];
  }, []);

  const saveLinkedInJob = useCallback(
    (job: LinkedInJob): JobApplication => {
      return addApplication({
        title: job.title,
        company: job.company,
        location: job.location,
        url: job.url,
        status: 'wishlist',
        jobDescription: `${job.title} at ${job.company} (${job.location}). Imported from LinkedIn search.`,
        notes: 'Imported from LinkedIn Jobs search.',
      });
    },
    [addApplication]
  );

  const value = useMemo(
    () => ({
      applications,
      profile,
      insights,
      loadingInsights,
      llmSettings,
      setLLMSettings,
      providers,
      updateProviders,
      agentModelRoutes,
      updateAgentModelRoutes,
      dataReady,
      contacts,
      emails,
      interviews,
      reminders,
      stats,
      refreshStats,
      refreshData,
      addApplication,
      updateApplication,
      deleteApplication,
      updateProfile,
      addContact,
      updateContact,
      deleteContact,
      addEmail,
      adoptEmail,
      adoptApplications,
      updateEmail,
      deleteEmail,
      addInterview,
      updateInterview,
      deleteInterview,
      addReminder,
      toggleReminder,
      deleteReminder,
      mailSettings,
      saveMailSettings,
      cloudinarySettings,
      saveCloudinarySettings,
      scrapeJobOffer,
      generateDocuments,
      generateDocument,
      generateMatchAnalysis,
      generateSTARCards,
      generateInterviewQuestions,
      generateJobBrief,
      generateSalaryIntel,
      generateGlobalInsights,
      triggerAutoApply,
      triggerAutoApplyBatch,
      triggerMatchBatch,
      updateCardStatus,
      checkLinkedInSession,
      openLinkedInLogin,
      logoutLinkedIn,
      importLinkedInProfile,
      searchLinkedInJobs,
      saveLinkedInJob,
    }),
    [
      applications,
      profile,
      insights,
      loadingInsights,
      llmSettings,
      providers,
      agentModelRoutes,
      dataReady,
      contacts,
      emails,
      interviews,
      reminders,
      stats,
      mailSettings,
      cloudinarySettings,
      setLLMSettings,
      updateProviders,
      updateAgentModelRoutes,
      refreshStats,
      refreshData,
      addApplication,
      updateApplication,
      deleteApplication,
      updateProfile,
      addContact,
      updateContact,
      deleteContact,
      addEmail,
      adoptEmail,
      adoptApplications,
      updateEmail,
      deleteEmail,
      addInterview,
      updateInterview,
      deleteInterview,
      addReminder,
      toggleReminder,
      deleteReminder,
      saveMailSettings,
      saveCloudinarySettings,
      scrapeJobOffer,
      generateDocuments,
      generateDocument,
      generateMatchAnalysis,
      generateSTARCards,
      generateInterviewQuestions,
      generateJobBrief,
      generateSalaryIntel,
      generateGlobalInsights,
      triggerAutoApply,
      triggerAutoApplyBatch,
      triggerMatchBatch,
      updateCardStatus,
      checkLinkedInSession,
      openLinkedInLogin,
      logoutLinkedIn,
      importLinkedInProfile,
      searchLinkedInJobs,
      saveLinkedInJob,
    ]
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
};

export const useApp = () => {
  const context = useContext(AppContext);
  if (!context) {
    throw new Error('useApp must be used within an AppProvider');
  }
  return context;
};
