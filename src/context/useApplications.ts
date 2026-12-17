import { useCallback, type MutableRefObject } from 'react';
import type { Company, JobApplication, EmailMessage, InterviewEvent, Reminder } from '../types';
import { initialJobs } from '../lib/initialData';
import { toErrorMessage } from '../lib/errors';
import { todayDateOnly } from '@/lib/dateOnly';
import { restoreEntityAtOriginalIndex, useSyncedState, type SetSynced } from './syncedState';
import type { Persistence } from './usePersistence';

interface ApplicationsDeps extends Pick<Persistence, 'persistEntityWithRollback' | 'deleteEntityWithRollback'> {
  refreshStats: () => Promise<void>;
  showToastError: (message: string) => void;
  emailsRef: MutableRefObject<EmailMessage[]>;
  interviewsRef: MutableRefObject<InterviewEvent[]>;
  remindersRef: MutableRefObject<Reminder[]>;
  setEmails: SetSynced<EmailMessage[]>;
  setInterviews: SetSynced<InterviewEvent[]>;
  setReminders: SetSynced<Reminder[]>;
  adoptCompany?: (company: Company) => void;
}

export function useApplications({
  persistEntityWithRollback,
  deleteEntityWithRollback,
  refreshStats,
  showToastError,
  emailsRef,
  interviewsRef,
  remindersRef,
  setEmails,
  setInterviews,
  setReminders,
  adoptCompany,
}: ApplicationsDeps) {
  const [applications, setApplications, applicationsRef] = useSyncedState<JobApplication[]>(initialJobs);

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
        newApp.title || 'Untitled',
        (payload) => {
          const saved = payload.item as JobApplication | undefined;
          if (saved?.companyId) {
            setApplications((curr) => curr.map((app) => (app.id === newApp.id ? { ...app, companyId: saved.companyId } : app)));
          }
          if (payload.company && adoptCompany) {
            adoptCompany(payload.company as Company);
          }
        }
      );
      return newApp;
    },
    [adoptCompany, persistEntityWithRollback, setApplications]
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
          previous.title || 'Job',
          (payload) => {
            const saved = payload.item as JobApplication | undefined;
            if (saved?.companyId && saved.companyId !== updated.companyId) {
              setApplications((curr) => curr.map((app) => (app.id === id ? { ...app, companyId: saved.companyId } : app)));
            }
            if (payload.company && adoptCompany) {
              adoptCompany(payload.company as Company);
            }
          }
        );
        if (ok && justApplied) void syncInboxAfterApply();
      })();
    },
    [adoptCompany, applicationsRef, persistEntityWithRollback, setApplications, syncInboxAfterApply]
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

  return {
    applications, setApplications, applicationsRef,
    addApplication, adoptApplications, updateApplication, deleteApplication,
  };
}
