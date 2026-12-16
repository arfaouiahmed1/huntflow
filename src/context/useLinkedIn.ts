import { useCallback } from 'react';
import type { JobApplication, LinkedInJob, LinkedInProfileData } from '../types';
import type { LinkedInLoginResult } from './contextTypes';

export function useLinkedIn(addApplication: (job: Omit<JobApplication, 'id' | 'createdDate'>) => JobApplication) {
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

  return { checkLinkedInSession, openLinkedInLogin, logoutLinkedIn, importLinkedInProfile, searchLinkedInJobs, saveLinkedInJob };
}
