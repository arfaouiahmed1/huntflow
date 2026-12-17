import { useCallback } from 'react';
import type { Company, Contact, EmailMessage } from '../types';
import { restoreEntityAtOriginalIndex, useSyncedState } from './syncedState';
import type { Persistence } from './usePersistence';

export function useContactsAndEmails(
  { persistEntityWithRollback, deleteEntityWithRollback }: Pick<Persistence, 'persistEntityWithRollback' | 'deleteEntityWithRollback'>,
  refreshStats: () => Promise<void>,
  adoptCompany?: (company: Company) => void
) {
  const [contacts, setContacts, contactsRef] = useSyncedState<Contact[]>([]);
  const [emails, setEmails, emailsRef] = useSyncedState<EmailMessage[]>([]);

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
        contact.name || 'Contact',
        (payload) => {
          const saved = payload.item as Contact | undefined;
          if (saved?.companyId) {
            setContacts((curr) => curr.map((c) => (c.id === contact.id ? { ...c, companyId: saved.companyId } : c)));
          }
          if (payload.company && adoptCompany) {
            adoptCompany(payload.company as Company);
          }
        }
      );
      return contact;
    },
    [adoptCompany, persistEntityWithRollback, setContacts]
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
        previous.name || 'Contact',
        (payload) => {
          const saved = payload.item as Contact | undefined;
          if (saved?.companyId && saved.companyId !== updated.companyId) {
            setContacts((curr) => curr.map((c) => (c.id === id ? { ...c, companyId: saved.companyId } : c)));
          }
          if (payload.company && adoptCompany) {
            adoptCompany(payload.company as Company);
          }
        }
      );
    },
    [adoptCompany, contactsRef, persistEntityWithRollback, setContacts]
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

  return {
    contacts, setContacts, contactsRef,
    emails, setEmails, emailsRef,
    addContact, updateContact, deleteContact,
    addEmail, adoptEmail, updateEmail, deleteEmail,
  };
}
