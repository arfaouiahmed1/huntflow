import { useState, useCallback } from 'react';
import type { UserProfile, GlobalInsights, MailSettings, CloudinarySettings } from '../types';
import { initialProfile } from '../lib/initialData';
import {
  LLMSettings,
  LLMProvider,
  AgentModelRoute,
  DEFAULT_LLM_SETTINGS,
  AGENT_ROUTING_STORAGE_KEY,
  llmSettingsFrom,
} from '../lib/llm/providers';
import { useSyncedState } from './syncedState';
import type { Persistence } from './usePersistence';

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

export function useProfileAndSettings({ persistSettingsWithRollback }: Pick<Persistence, 'persistSettingsWithRollback'>) {
  // Keep the first server and browser render identical. Browser-only storage
  // is restored by the hydration effect, then reconciled with SQLite.
  const [profile, setProfile, profileRef] = useSyncedState<UserProfile>(initialProfile);
  const [insights, setInsights] = useState<GlobalInsights | null>(null);
  const [llmSettings, setLLMSettings] = useState<LLMSettings>(DEFAULT_LLM_SETTINGS);
  const [providers, setProviders, providersRef] = useSyncedState<LLMProvider[]>([]);
  const [agentModelRoutes, setAgentModelRoutes, agentModelRoutesRef] = useSyncedState<AgentModelRoute[]>([]);
  const [mailSettings, setMailSettings, mailSettingsRef] = useSyncedState<MailSettings>(EMPTY_MAIL_SETTINGS);
  const [cloudinarySettings, setCloudinarySettings] = useState<CloudinarySettings>(EMPTY_CLOUDINARY_SETTINGS);

  const stripKeysForLocalStorage = (list: LLMProvider[]) => list.map((p) => ({ ...p, apiKey: '' }));

  const updateProviders = useCallback(
    (chain: LLMProvider[]) => {
      const prevProviders = providersRef.current;
      const prevLLMSettings = llmSettings;
      setProviders(chain);
      localStorage.setItem('huntflow_provider_chain', JSON.stringify(stripKeysForLocalStorage(chain)));
      const first = chain.find((p) => p.enabled);
      if (first) setLLMSettings(llmSettingsFrom(first));

      void persistSettingsWithRollback(
        'llm_providers',
        JSON.stringify(chain),
        () => {
          setProviders(prevProviders);
          localStorage.setItem('huntflow_provider_chain', JSON.stringify(stripKeysForLocalStorage(prevProviders)));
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
    async (s: MailSettings): Promise<boolean> => {
      const prevMail = mailSettingsRef.current;
      setMailSettings(s);
      return persistSettingsWithRollback(
        'mail_settings',
        JSON.stringify(s),
        () => setMailSettings(prevMail),
        'save mail settings'
      );
    },
    [mailSettingsRef, persistSettingsWithRollback, setMailSettings]
  );

  const saveCloudinarySettings = useCallback(
    async (s: CloudinarySettings): Promise<boolean> => {
      const prevCloudinary = cloudinarySettings;
      setCloudinarySettings(s);
      return persistSettingsWithRollback(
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

  return {
    profile, setProfile,
    insights, setInsights,
    llmSettings, setLLMSettings,
    providers, setProviders,
    agentModelRoutes, setAgentModelRoutes,
    mailSettings, setMailSettings,
    cloudinarySettings, setCloudinarySettings,
    updateProviders, updateAgentModelRoutes, saveMailSettings, saveCloudinarySettings, updateProfile,
  };
}
