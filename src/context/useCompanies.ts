import { useCallback, type MutableRefObject } from 'react';
import type { Company, Contact, JobApplication } from '../types';
import { normalizeCompanyName } from '@/lib/companyNormalize';
import { extractErrorMessage, restoreEntityAtOriginalIndex, type SetSynced } from './syncedState';
import type { Persistence } from './usePersistence';

interface CompaniesDeps
  extends Pick<Persistence, 'persistEntityWithRollback' | 'deleteEntityWithRollback' | 'runMutationWithRollback'> {
  companiesRef: MutableRefObject<Company[]>;
  setCompanies: SetSynced<Company[]>;
  adoptCompany: (company: Company) => void;
  applicationsRef: MutableRefObject<JobApplication[]>;
  setApplications: SetSynced<JobApplication[]>;
  contactsRef: MutableRefObject<Contact[]>;
  setContacts: SetSynced<Contact[]>;
}

export function useCompanies({
  persistEntityWithRollback,
  deleteEntityWithRollback,
  runMutationWithRollback,
  companiesRef,
  setCompanies,
  adoptCompany,
  applicationsRef,
  setApplications,
  contactsRef,
  setContacts,
}: CompaniesDeps) {
  const addCompany = useCallback(
    (data: Omit<Company, 'id' | 'normalizedName' | 'createdAt'> & { normalizedName?: string }): Company => {
      const name = data.name.trim();
      const company: Company = {
        id: 'co-' + crypto.randomUUID(),
        name,
        normalizedName: data.normalizedName?.trim() || normalizeCompanyName(name),
        website: data.website ?? '',
        location: data.location ?? '',
        notes: data.notes ?? '',
        createdAt: new Date().toISOString(),
      };
      adoptCompany(company);

      void persistEntityWithRollback(
        'companies',
        company,
        () => setCompanies((prev) => prev.filter((c) => c.id !== company.id)),
        'add company',
        company.name || 'Company',
        (payload) => {
          if (payload.item && typeof payload.item === 'object') {
            adoptCompany(payload.item as Company);
          }
        }
      );
      return company;
    },
    [adoptCompany, persistEntityWithRollback, setCompanies]
  );

  const updateCompany = useCallback(
    (id: string, partial: Partial<Company>) => {
      const previous = companiesRef.current.find((c) => c.id === id);
      if (!previous) return;
      const nextName = partial.name !== undefined ? partial.name.trim() : previous.name;
      const nextNormalized =
        partial.name !== undefined ? normalizeCompanyName(nextName) || previous.normalizedName : previous.normalizedName;
      const updated: Company = {
        ...previous,
        ...partial,
        name: nextName,
        normalizedName: nextNormalized,
      };
      setCompanies((prev) =>
        prev
          .map((c) => (c.id === id ? updated : c))
          .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
      );

      void persistEntityWithRollback(
        'companies',
        updated,
        () =>
          setCompanies((curr) =>
            curr
              .map((c) => (c.id === id ? previous : c))
              .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
          ),
        'update company',
        previous.name || 'Company',
        (payload) => {
          if (payload.item && typeof payload.item === 'object') {
            adoptCompany(payload.item as Company);
          }
        }
      );
    },
    [adoptCompany, companiesRef, persistEntityWithRollback, setCompanies]
  );

  const deleteCompany = useCallback(
    (id: string) => {
      const snapshot = companiesRef.current;
      const targetIndex = snapshot.findIndex((c) => c.id === id);
      if (targetIndex === -1) return;
      const previous = snapshot[targetIndex];
      const linkedJobIds = new Set(applicationsRef.current.filter((a) => a.companyId === id).map((a) => a.id));
      const linkedContactIds = new Set(contactsRef.current.filter((c) => c.companyId === id).map((c) => c.id));

      setCompanies((prev) => prev.filter((c) => c.id !== id));
      if (linkedJobIds.size > 0) {
        setApplications((prev) => prev.map((a) => (linkedJobIds.has(a.id) ? { ...a, companyId: undefined } : a)));
      }
      if (linkedContactIds.size > 0) {
        setContacts((prev) => prev.map((c) => (linkedContactIds.has(c.id) ? { ...c, companyId: undefined } : c)));
      }

      void deleteEntityWithRollback(
        'companies',
        id,
        () => {
          setCompanies((curr) => restoreEntityAtOriginalIndex(curr, previous, snapshot, targetIndex));
          if (linkedJobIds.size > 0) {
            setApplications((curr) => curr.map((a) => (linkedJobIds.has(a.id) ? { ...a, companyId: id } : a)));
          }
          if (linkedContactIds.size > 0) {
            setContacts((curr) => curr.map((c) => (linkedContactIds.has(c.id) ? { ...c, companyId: id } : c)));
          }
        },
        'company',
        previous.name || 'Company'
      );
    },
    [applicationsRef, companiesRef, contactsRef, deleteEntityWithRollback, setApplications, setCompanies, setContacts]
  );

  const mergeCompanies = useCallback(
    async (sourceId: string, targetId: string): Promise<boolean> => {
      if (!sourceId || !targetId || sourceId === targetId) return false;
      const snapshot = companiesRef.current;
      const sourceIndex = snapshot.findIndex((c) => c.id === sourceId);
      const target = snapshot.find((c) => c.id === targetId);
      if (sourceIndex === -1 || !target) return false;
      const source = snapshot[sourceIndex];

      const movedJobIds = new Set(applicationsRef.current.filter((a) => a.companyId === sourceId).map((a) => a.id));
      const movedContactIds = new Set(contactsRef.current.filter((c) => c.companyId === sourceId).map((c) => c.id));

      const targetNotes = target.notes?.trim() ?? '';
      const sourceNotes = source.notes?.trim() ?? '';
      const mergedNotes =
        targetNotes && sourceNotes && targetNotes !== sourceNotes
          ? `${targetNotes}\n\n${sourceNotes}`
          : targetNotes || sourceNotes;
      const optimisticTarget: Company = {
        ...target,
        website: target.website?.trim() ? target.website : source.website ?? '',
        location: target.location?.trim() ? target.location : source.location ?? '',
        notes: mergedNotes,
      };

      setCompanies((prev) =>
        prev.filter((c) => c.id !== sourceId).map((c) => (c.id === targetId ? optimisticTarget : c))
      );
      if (movedJobIds.size > 0) {
        setApplications((prev) => prev.map((a) => (movedJobIds.has(a.id) ? { ...a, companyId: targetId } : a)));
      }
      if (movedContactIds.size > 0) {
        setContacts((prev) => prev.map((c) => (movedContactIds.has(c.id) ? { ...c, companyId: targetId } : c)));
      }

      const { ok, data } = await runMutationWithRollback<{ company?: Company }>(
        `companies:merge:${sourceId}:${targetId}`,
        async () => {
          const res = await fetch('/api/data/companies/merge', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ sourceId, targetId }),
          });
          if (!res.ok) throw new Error(await extractErrorMessage(res));
          return (await res.json()) as { company?: Company };
        },
        () => {
          setCompanies((curr) =>
            restoreEntityAtOriginalIndex(
              curr.map((c) => (c.id === targetId ? target : c)),
              source,
              snapshot,
              sourceIndex
            )
          );
          if (movedJobIds.size > 0) {
            setApplications((curr) => curr.map((a) => (movedJobIds.has(a.id) ? { ...a, companyId: sourceId } : a)));
          }
          if (movedContactIds.size > 0) {
            setContacts((curr) => curr.map((c) => (movedContactIds.has(c.id) ? { ...c, companyId: sourceId } : c)));
          }
        },
        'merge companies',
        `${source.name} → ${target.name}`
      );

      if (ok && data?.company) {
        adoptCompany(data.company);
      }
      return ok;
    },
    [adoptCompany, applicationsRef, companiesRef, contactsRef, runMutationWithRollback, setApplications, setCompanies, setContacts]
  );

  return { addCompany, updateCompany, deleteCompany, mergeCompanies };
}
