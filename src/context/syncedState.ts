import { useState, useRef, useCallback } from 'react';

export const extractErrorMessage = async (res: Response): Promise<string> => {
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
export function restoreEntityAtOriginalIndex<T extends { id: string }>(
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
export function useSyncedState<T>(initial: T) {
  const [state, setState] = useState<T>(initial);
  const ref = useRef<T>(state);
  const set = useCallback((next: T | ((prev: T) => T)) => {
    ref.current = typeof next === 'function' ? (next as (prev: T) => T)(ref.current) : next;
    setState(ref.current);
  }, []);
  return [state, set, ref] as const;
}

export type SetSynced<T> = (next: T | ((prev: T) => T)) => void;
