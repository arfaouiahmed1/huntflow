import { useCallback, type MutableRefObject } from 'react';
import type { JobApplication, UserProfile } from '../types';
import type { LLMSettings } from '../lib/llm/providers';
import { toErrorMessage } from '../lib/errors';
import { todayDateOnly } from '@/lib/dateOnly';
import type { BatchResult } from './contextTypes';

type JobPayload = (job: JobApplication) => Partial<JobApplication>;

interface AgentActionsDeps {
  applicationsRef: MutableRefObject<JobApplication[]>;
  profile: UserProfile;
  llmSettings: LLMSettings;
  concurrency: number | undefined;
  jobPayload: JobPayload;
  updateApplication: (id: string, partial: Partial<JobApplication>) => void;
  generateMatchAnalysis: (jobId: string) => Promise<unknown>;
}

export function useAgentActions({
  applicationsRef,
  profile,
  llmSettings,
  concurrency: defaultConcurrency,
  jobPayload,
  updateApplication,
  generateMatchAnalysis,
}: AgentActionsDeps) {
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
      runBatch(jobIds, opts?.concurrency || defaultConcurrency || 3, async (id) => {
        const res = await triggerAutoApply(id, opts);
        return res.status === 'applied' || res.status === 'manual_required';
      }),
    [defaultConcurrency, runBatch, triggerAutoApply]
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

  return { triggerAutoApply, triggerAutoApplyBatch, triggerMatchBatch, updateCardStatus };
}
