import { useCallback } from 'react';
import type { InterviewEvent, Reminder } from '../types';
import { restoreEntityAtOriginalIndex, useSyncedState } from './syncedState';
import type { Persistence } from './usePersistence';

export function useInterviewsAndReminders({
  persistEntityWithRollback,
  deleteEntityWithRollback,
}: Pick<Persistence, 'persistEntityWithRollback' | 'deleteEntityWithRollback'>) {
  const [interviews, setInterviews, interviewsRef] = useSyncedState<InterviewEvent[]>([]);
  const [reminders, setReminders, remindersRef] = useSyncedState<Reminder[]>([]);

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

  return {
    interviews, setInterviews, interviewsRef,
    reminders, setReminders, remindersRef,
    addInterview, updateInterview, deleteInterview,
    addReminder, toggleReminder, deleteReminder,
  };
}
