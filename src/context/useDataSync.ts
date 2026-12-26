import { useState, useEffect, useCallback, useRef } from 'react';
import type {
  Company,
  JobApplication,
  UserProfile,
  GlobalInsights,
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
import { toErrorMessage } from '../lib/errors';
import { fetchStats } from '@/lib/api/stats';
import type { SetSynced } from './syncedState';
import type { AnalyticsStats } from './contextTypes';
import { EMPTY_MAIL_SETTINGS, EMPTY_CLOUDINARY_SETTINGS } from './useProfileAndSettings';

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

interface DataSyncDeps {
  showToastError: (message: string) => void;
  setStats: (s: AnalyticsStats | null) => void;
  applications: JobApplication[];
  profile: UserProfile;
  insights: GlobalInsights | null;
  llmSettings: LLMSettings;
  agentModelRoutes: AgentModelRoute[];
  setApplications: SetSynced<JobApplication[]>;
  setProfile: SetSynced<UserProfile>;
  setInsights: (i: GlobalInsights | null) => void;
  setLLMSettings: (s: LLMSettings) => void;
  setProviders: SetSynced<LLMProvider[]>;
  setAgentModelRoutes: SetSynced<AgentModelRoute[]>;
  setMailSettings: SetSynced<MailSettings>;
  setCloudinarySettings: (s: CloudinarySettings) => void;
  setCompanies: SetSynced<Company[]>;
  setContacts: SetSynced<Contact[]>;
  setEmails: SetSynced<EmailMessage[]>;
  setInterviews: SetSynced<InterviewEvent[]>;
  setReminders: SetSynced<Reminder[]>;
}

/** Loads everything from SQLite (localStorage is the offline fallback) and mirrors state back to localStorage. */
export function useDataSync(d: DataSyncDeps) {
  const {
    showToastError, setStats, applications, profile, insights, llmSettings, agentModelRoutes,
    setApplications, setProfile, setInsights, setLLMSettings, setProviders, setAgentModelRoutes,
    setMailSettings, setCloudinarySettings, setCompanies, setContacts, setEmails, setInterviews, setReminders,
  } = d;
  const [dataReady, setDataReady] = useState(false);

  const applyDataPayload = useCallback(
    (data: {
      companies?: Company[];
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
      setCompanies(data.companies ?? []);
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
    [setAgentModelRoutes, setApplications, setCloudinarySettings, setCompanies, setContacts, setEmails, setInsights, setInterviews, setLLMSettings, setMailSettings, setProfile, setProviders, setReminders]
  );

  const refreshSeqRef = useRef(0);
  const refreshData = useCallback(async () => {
    const seq = ++refreshSeqRef.current;
    const results = await Promise.allSettled([
      fetch('/api/data', { cache: 'no-store' }),
      fetch('/api/vault', { cache: 'no-store' }),
    ]);
    if (seq !== refreshSeqRef.current) return;
    const dataResult = results[0];
    const vaultResult = results[1];

    if (dataResult.status === 'fulfilled' && dataResult.value.ok) {
      try {
        const data = await dataResult.value.json();
        if (seq !== refreshSeqRef.current) return;
        applyDataPayload(data);
      } catch (err) {
        if (seq === refreshSeqRef.current) showToastError(`Data refresh failed: ${toErrorMessage(err)}`);
      }
    } else if (dataResult.status === 'fulfilled' && !dataResult.value.ok) {
      showToastError(`Data refresh failed: ${dataResult.value.status}`);
    } else if (dataResult.status === 'rejected') {
      showToastError(`Data refresh failed: ${toErrorMessage(dataResult.reason)}`);
    }

    if (vaultResult.status === 'fulfilled' && vaultResult.value.ok) {
      try {
        const v = await vaultResult.value.json();
        if (seq !== refreshSeqRef.current) return;
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('huntflow:vault-refreshed', { detail: v }));
        }
      } catch (err) {
        if (seq === refreshSeqRef.current) showToastError(`Vault refresh failed: ${toErrorMessage(err)}`);
      }
    } else if (vaultResult.status === 'rejected') {
      showToastError(`Vault refresh failed: ${toErrorMessage(vaultResult.reason)}`);
    }

    try {
      const data = await fetchStats();
      if (seq === refreshSeqRef.current) setStats(data);
    } catch (err) {
      if (seq === refreshSeqRef.current) showToastError(`Stats unavailable: ${toErrorMessage(err)}`);
    }
    if (seq === refreshSeqRef.current) setDataReady(true);
  }, [applyDataPayload, setStats, showToastError]);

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
  }, [applyDataPayload, setAgentModelRoutes, setApplications, setInsights, setLLMSettings, setProfile, setStats, showToastError]);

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

  return { dataReady, refreshData };
}
