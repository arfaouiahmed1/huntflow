'use client';

import React, { createContext, useContext, useMemo, ReactNode } from 'react';
import type { MailSettings, CloudinarySettings } from '../types';
import type { AppContextType } from './contextTypes';
import { useToastError, useStats, usePersistence } from './usePersistence';
import { useProfileAndSettings } from './useProfileAndSettings';
import { useContactsAndEmails } from './useContactsAndEmails';
import { useInterviewsAndReminders } from './useInterviewsAndReminders';
import { useApplications } from './useApplications';
import { useDataSync } from './useDataSync';
import { useAiGeneration } from './useAiGeneration';
import { useAgentActions } from './useAgentActions';
import { useLinkedIn } from './useLinkedIn';

export type { AnalyticsStats, LinkedInLoginResult, BatchResult } from './contextTypes';
export type { MailSettings, CloudinarySettings };
export { EMPTY_MAIL_SETTINGS, EMPTY_CLOUDINARY_SETTINGS } from './useProfileAndSettings';

const AppContext = createContext<AppContextType | undefined>(undefined);

export const AppProvider = ({ children }: { children: ReactNode }) => {
  const showToastError = useToastError();
  const { stats, setStats, refreshStats } = useStats(showToastError);
  const persistence = usePersistence(refreshStats, showToastError);

  const settings = useProfileAndSettings(persistence);
  const {
    contacts, setContacts, emails, setEmails, emailsRef,
    addContact, updateContact, deleteContact, addEmail, adoptEmail, updateEmail, deleteEmail,
  } = useContactsAndEmails(persistence, refreshStats);
  const {
    interviews, setInterviews, interviewsRef, reminders, setReminders, remindersRef,
    addInterview, updateInterview, deleteInterview, addReminder, toggleReminder, deleteReminder,
  } = useInterviewsAndReminders(persistence);
  const {
    applications, setApplications, applicationsRef,
    addApplication, adoptApplications, updateApplication, deleteApplication,
  } = useApplications({
    ...persistence,
    refreshStats,
    showToastError,
    emailsRef,
    interviewsRef,
    remindersRef,
    setEmails,
    setInterviews,
    setReminders,
  });

  const { dataReady, refreshData } = useDataSync({
    showToastError,
    setStats,
    applications,
    setApplications,
    profile: settings.profile,
    insights: settings.insights,
    llmSettings: settings.llmSettings,
    agentModelRoutes: settings.agentModelRoutes,
    setProfile: settings.setProfile,
    setInsights: settings.setInsights,
    setLLMSettings: settings.setLLMSettings,
    setProviders: settings.setProviders,
    setAgentModelRoutes: settings.setAgentModelRoutes,
    setMailSettings: settings.setMailSettings,
    setCloudinarySettings: settings.setCloudinarySettings,
    setContacts,
    setEmails,
    setInterviews,
    setReminders,
  });

  const ai = useAiGeneration({
    applications,
    applicationsRef,
    profile: settings.profile,
    llmSettings: settings.llmSettings,
    updateApplication: updateApplication,
    setInsights: settings.setInsights,
    persistSettingsWithRollback: persistence.persistSettingsWithRollback,
  });
  const agent = useAgentActions({
    applicationsRef,
    profile: settings.profile,
    llmSettings: settings.llmSettings,
    concurrency: settings.cloudinarySettings.concurrency,
    jobPayload: ai.jobPayload,
    updateApplication: updateApplication,
    generateMatchAnalysis: ai.generateMatchAnalysis,
  });
  const linkedIn = useLinkedIn(addApplication);

  const { triggerAutoApply, triggerAutoApplyBatch, triggerMatchBatch, updateCardStatus } = agent;
  const {
    checkLinkedInSession, openLinkedInLogin, logoutLinkedIn, importLinkedInProfile, searchLinkedInJobs, saveLinkedInJob,
  } = linkedIn;
  const {
    profile, insights, llmSettings, providers, agentModelRoutes, mailSettings, cloudinarySettings,
    setLLMSettings, updateProviders, updateAgentModelRoutes, updateProfile, saveMailSettings, saveCloudinarySettings,
  } = settings;
  const {
    loadingInsights, scrapeJobOffer, generateDocuments, generateDocument, generateMatchAnalysis, generateSTARCards,
    generateInterviewQuestions, generateJobBrief, generateSalaryIntel, generateGlobalInsights,
  } = ai;

  const value = useMemo<AppContextType>(
    () => ({
      applications, profile, insights, loadingInsights, llmSettings, setLLMSettings, providers, updateProviders,
      agentModelRoutes, updateAgentModelRoutes, dataReady, contacts, emails, interviews, reminders, stats,
      refreshStats, refreshData,
      addApplication, updateApplication, deleteApplication, updateProfile,
      addContact, updateContact, deleteContact,
      addEmail, adoptEmail, adoptApplications, updateEmail, deleteEmail,
      addInterview, updateInterview, deleteInterview,
      addReminder, toggleReminder, deleteReminder,
      mailSettings, saveMailSettings, cloudinarySettings, saveCloudinarySettings,
      scrapeJobOffer, generateDocuments, generateDocument, generateMatchAnalysis, generateSTARCards,
      generateInterviewQuestions, generateJobBrief, generateSalaryIntel, generateGlobalInsights,
      triggerAutoApply, triggerAutoApplyBatch, triggerMatchBatch, updateCardStatus,
      checkLinkedInSession, openLinkedInLogin, logoutLinkedIn, importLinkedInProfile, searchLinkedInJobs, saveLinkedInJob,
    }),
    [
      applications, profile, insights, loadingInsights, llmSettings, providers, agentModelRoutes, dataReady,
      contacts, emails, interviews, reminders, stats, mailSettings, cloudinarySettings,
      setLLMSettings, updateProviders, updateAgentModelRoutes, refreshStats, refreshData,
      addApplication, updateApplication, deleteApplication, updateProfile,
      addContact, updateContact, deleteContact,
      addEmail, adoptEmail, adoptApplications, updateEmail, deleteEmail,
      addInterview, updateInterview, deleteInterview,
      addReminder, toggleReminder, deleteReminder,
      saveMailSettings, saveCloudinarySettings,
      scrapeJobOffer, generateDocuments, generateDocument, generateMatchAnalysis, generateSTARCards,
      generateInterviewQuestions, generateJobBrief, generateSalaryIntel, generateGlobalInsights,
      triggerAutoApply, triggerAutoApplyBatch, triggerMatchBatch, updateCardStatus,
      checkLinkedInSession, openLinkedInLogin, logoutLinkedIn, importLinkedInProfile, searchLinkedInJobs, saveLinkedInJob,
    ]
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
};

export const useApp = () => {
  const context = useContext(AppContext);
  if (!context) {
    throw new Error('useApp must be used within an AppProvider');
  }
  return context;
};
