import { useCallback, useRef, useState } from 'react';
import { useToast } from '@/components/ui/Toaster';
import { fetchStats } from '@/lib/api/stats';
import { toErrorMessage } from '../lib/errors';
import { extractErrorMessage } from './syncedState';
import type { AnalyticsStats } from './contextTypes';

/** Error toasts, with identical messages within 1.5s collapsed into one. */
export function useToastError() {
  const toast = useToast();
  const lastToastRef = useRef<{ message: string; timestamp: number }>({ message: '', timestamp: 0 });

  return useCallback(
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
}

export function useStats(showToastError: (message: string) => void) {
  const [stats, setStats] = useState<AnalyticsStats | null>(null);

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

  return { stats, setStats, refreshStats };
}

/**
 * Resilient persistence helpers.
 *
 * Writes to one entity run strictly in order, and a write that a newer one has already replaced
 * is skipped (every write carries the full object). Only the newest write may roll the UI back or
 * refresh stats, so a stale failure can never undo a newer edit. When the newest write fails, the
 * UI goes back past every earlier write that never reached the server, to the last saved state.
 */
export function usePersistence(refreshStats: () => Promise<void>, showToastError: (message: string) => void) {
  const writeSeq = useRef(0);
  const writeChain = useRef(new Map<string, Promise<unknown>>());
  const writeLog = useRef(new Map<string, { seq: number; rollback: () => void; saved: boolean }[]>());

  const enqueueWrite = useCallback(async (key: string, rollback: () => void, task: () => Promise<void>, skipSuperseded = true) => {
    const seq = ++writeSeq.current;
    const log = writeLog.current.get(key) ?? [];
    const entry = { seq, rollback, saved: false };
    log.push(entry);
    writeLog.current.set(key, log);
    const isLatest = () => log[log.length - 1] === entry;

    const prior = writeChain.current.get(key) ?? Promise.resolve();
    const mine = prior.then(async () => {
      if (skipSuperseded && !isLatest()) return { err: null as unknown };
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
      entityLabel?: string,
      onSuccess?: (payload: Record<string, unknown>) => void
    ): Promise<boolean> => {
      let responsePayload: Record<string, unknown> | null = null;
      const { ok, err, latest, rollbackAll } = await enqueueWrite(`${collection}:${entity.id}`, rollback, async () => {
        const res = await fetch(`/api/data/${collection}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(entity),
        });
        if (!res.ok) throw new Error(await extractErrorMessage(res));
        try {
          const parsed = await res.json();
          if (parsed && typeof parsed === 'object') responsePayload = parsed as Record<string, unknown>;
        } catch {
          /* non-json or empty body */
        }
      });
      if (!ok) {
        if (latest) {
          rollbackAll();
          const label = entityLabel ? ` "${entityLabel}"` : '';
          showToastError(
            `Failed to ${actionLabel}${label}: ${toErrorMessage(err)}. Changes rolled back.`
          );
        }
      } else if (latest && responsePayload && onSuccess) {
        onSuccess(responsePayload);
      }
      if (latest) void refreshStats();
      return ok;
    },
    [enqueueWrite, refreshStats, showToastError]
  );

  const runMutationWithRollback = useCallback(
    async <T = Record<string, unknown>>(
      key: string,
      task: () => Promise<T>,
      rollback: () => void,
      actionLabel: string,
      entityLabel?: string
    ): Promise<{ ok: boolean; data?: T }> => {
      let result: T | undefined;
      const { ok, err, latest, rollbackAll } = await enqueueWrite(key, rollback, async () => {
        result = await task();
      });
      if (!ok) {
        if (latest) rollbackAll();
        const label = entityLabel ? ` "${entityLabel}"` : '';
        showToastError(
          `Failed to ${actionLabel}${label}: ${toErrorMessage(err)}.${latest ? ' Changes rolled back.' : ' A newer edit replaced it.'}`
        );
      }
      if (latest) void refreshStats();
      return ok ? { ok: true, data: result } : { ok: false };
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

  const patchEntityWithRollback = useCallback(
    async <T>(
      collection: string,
      id: string,
      patch: Partial<T>,
      rollback: () => void,
      actionLabel: string,
      entityLabel?: string,
      onSuccess?: (payload: Record<string, unknown>) => void
    ): Promise<boolean> => {
      let responsePayload: Record<string, unknown> | null = null;
      const { ok, err, latest, rollbackAll } = await enqueueWrite(
        `${collection}:${id}`,
        rollback,
        async () => {
          const res = await fetch(`/api/data/${collection}/${id}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(patch),
          });
          if (!res.ok) throw new Error(await extractErrorMessage(res));
          try {
            const parsed = await res.json();
            if (parsed && typeof parsed === 'object') responsePayload = parsed as Record<string, unknown>;
          } catch {
            /* non-json or empty body */
          }
        },
        false
      );
      if (!ok) {
        if (latest) {
          rollbackAll();
          const label = entityLabel ? ` "${entityLabel}"` : '';
          showToastError(
            `Failed to ${actionLabel}${label}: ${toErrorMessage(err)}. Changes rolled back.`
          );
        }
      } else if (latest && responsePayload && onSuccess) {
        onSuccess(responsePayload);
      }
      if (latest) void refreshStats();
      return ok;
    },
    [enqueueWrite, refreshStats, showToastError]
  );

  return {
    persistEntityWithRollback,
    patchEntityWithRollback,
    deleteEntityWithRollback,
    persistSettingsWithRollback,
    runMutationWithRollback,
  };
}

export type Persistence = ReturnType<typeof usePersistence>;
