import { useState, useCallback, type MutableRefObject } from 'react';
import type {
  JobApplication,
  UserProfile,
  STARCard,
  SkillsGapAnalysis,
  TailoredDocuments,
  InterviewQuestion,
  JobBrief,
  SalaryIntel,
  GlobalInsights,
} from '../types';
import type { LLMSettings } from '../lib/llm/providers';
import { readJsonResponse } from '../lib/errors';
import type { GeneratePayload, ScrapedJob } from './contextTypes';
import type { Persistence } from './usePersistence';

interface AiGenerationDeps extends Pick<Persistence, 'persistSettingsWithRollback'> {
  applications: JobApplication[];
  applicationsRef: MutableRefObject<JobApplication[]>;
  profile: UserProfile;
  llmSettings: LLMSettings;
  updateApplication: (id: string, partial: Partial<JobApplication>) => void;
  setInsights: (i: GlobalInsights | null) => void;
}

export function useAiGeneration({
  applications,
  applicationsRef,
  profile,
  llmSettings,
  updateApplication,
  setInsights,
  persistSettingsWithRollback,
}: AiGenerationDeps) {
  const [loadingInsights, setLoadingInsights] = useState(false);

  /* ------------------------- Scrape ------------------------- */

  const scrapeJobOffer = useCallback(async (url: string): Promise<ScrapedJob> => {
    const res = await fetch('/api/scrape', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
    });
    const data = await readJsonResponse<Partial<ScrapedJob> & { error?: unknown }>(res);
    if (!res.ok) {
      const detail = typeof data?.error === 'string' ? data.error : `Scrape failed (HTTP ${res.status}).`;
      throw new Error(detail);
    }
    if (!data || typeof data.title !== 'string' || typeof data.company !== 'string' || typeof data.description !== 'string') {
      throw new Error('Scrape returned no structured job data. Try Manual Entry or paste the job description.');
    }
    return {
      title: data.title.trim() || 'Software Engineer',
      company: data.company.trim() || 'Unknown Company',
      location: typeof data.location === 'string' && data.location.trim() ? data.location : 'Remote / Flexible',
      salary: typeof data.salary === 'string' && data.salary.trim() ? data.salary : 'Competitive Salary',
      description: data.description.trim(),
      screenshot: data.screenshot || data.screenshotUrl,
      screenshotUrl: data.screenshotUrl || data.screenshot,
      cloudinary: data.cloudinary || data.cloudinaryUrl,
      cloudinaryUrl: data.cloudinaryUrl || data.cloudinary,
    };
  }, []);

  /* ------------------------- AI generation ------------------------- */

  const callGenerate = useCallback(async (payload: GeneratePayload) => {
    const res = await fetch('/api/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data?.error?.message || data?.error || 'AI generation failed.');
    return data;
  }, []);

  const jobPayload = useCallback(
    (job: JobApplication) => ({
      id: job.id,
      title: job.title,
      company: job.company,
      location: job.location,
      salary: job.salary,
      url: job.url,
      jobDescription: job.jobDescription,
      matchScore: job.matchScore,
      status: job.status,
    }),
    []
  );

  const generateDocuments = useCallback(
    async (jobId: string, options?: { tone?: string; focusSkills?: string[] }): Promise<TailoredDocuments> => {
      const job = applicationsRef.current.find((a) => a.id === jobId);
      if (!job) throw new Error('Job not found.');
      const data = await callGenerate({
        type: 'documents',
        job: jobPayload(job),
        profile,
        options,
        llmSettings,
      });
      const docs: TailoredDocuments = data.documents || {};
      const latestJob = applicationsRef.current.find((a) => a.id === jobId) ?? job;
      updateApplication(jobId, { documents: { ...latestJob.documents, ...docs } });
      return docs;
    },
    [applicationsRef, callGenerate, jobPayload, llmSettings, profile, updateApplication]
  );

  const generateDocument = useCallback(
    async (
      jobId: string,
      docType: 'tailoredResume' | 'coverLetter' | 'motivationLetter' | 'followUpEmail',
      options?: { tone?: string; focusSkills?: string[] }
    ): Promise<TailoredDocuments> => {
      const job = applicationsRef.current.find((a) => a.id === jobId);
      if (!job) throw new Error('Job not found.');
      const data = await callGenerate({
        type: 'documents',
        job: jobPayload(job),
        profile,
        options: { ...options, docType },
        llmSettings,
      });
      const docs: TailoredDocuments = data.documents || {};
      const latestJob = applicationsRef.current.find((a) => a.id === jobId) ?? job;
      updateApplication(jobId, { documents: { ...latestJob.documents, ...docs } });
      return docs;
    },
    [applicationsRef, callGenerate, jobPayload, llmSettings, profile, updateApplication]
  );

  const generateMatchAnalysis = useCallback(
    async (jobId: string): Promise<SkillsGapAnalysis> => {
      const job = applicationsRef.current.find((a) => a.id === jobId);
      if (!job) throw new Error('Job not found.');
      const data = await callGenerate({
        type: 'match_analysis',
        job: jobPayload(job),
        profile,
        llmSettings,
      });
      const analysis: SkillsGapAnalysis = data.analysis;
      updateApplication(jobId, { matchScore: analysis.matchScore, skillsGap: analysis });
      return analysis;
    },
    [applicationsRef, callGenerate, jobPayload, llmSettings, profile, updateApplication]
  );

  const generateSTARCards = useCallback(
    async (jobId: string): Promise<STARCard[]> => {
      const job = applicationsRef.current.find((a) => a.id === jobId);
      if (!job) throw new Error('Job not found.');
      const data = await callGenerate({
        type: 'star_flashcards',
        job: jobPayload(job),
        profile,
        llmSettings,
      });
      const cards: STARCard[] = data.cards || [];
      updateApplication(jobId, { starFlashcards: cards });
      return cards;
    },
    [applicationsRef, callGenerate, jobPayload, llmSettings, profile, updateApplication]
  );

  const generateInterviewQuestions = useCallback(
    async (jobId: string): Promise<InterviewQuestion[]> => {
      const job = applicationsRef.current.find((a) => a.id === jobId);
      if (!job) throw new Error('Job not found.');
      const data = await callGenerate({
        type: 'interview_questions',
        job: jobPayload(job),
        profile,
        llmSettings,
      });
      const questions: InterviewQuestion[] = data.questions || [];
      updateApplication(jobId, { interviewQuestions: questions });
      return questions;
    },
    [applicationsRef, callGenerate, jobPayload, llmSettings, profile, updateApplication]
  );

  const generateJobBrief = useCallback(
    async (jobId: string): Promise<JobBrief> => {
      const job = applicationsRef.current.find((a) => a.id === jobId);
      if (!job) throw new Error('Job not found.');
      const data = await callGenerate({
        type: 'job_brief',
        job: jobPayload(job),
        profile,
        llmSettings,
      });
      const brief: JobBrief = data.brief;
      updateApplication(jobId, { jobBrief: brief });
      return brief;
    },
    [applicationsRef, callGenerate, jobPayload, llmSettings, profile, updateApplication]
  );

  const generateSalaryIntel = useCallback(
    async (jobId: string): Promise<SalaryIntel> => {
      const job = applicationsRef.current.find((a) => a.id === jobId);
      if (!job) throw new Error('Job not found.');
      const data = await callGenerate({
        type: 'salary_intel',
        job: jobPayload(job),
        profile,
        llmSettings,
      });
      const salary: SalaryIntel = data.salary;
      updateApplication(jobId, { salaryIntel: salary });
      return salary;
    },
    [applicationsRef, callGenerate, jobPayload, llmSettings, profile, updateApplication]
  );

  const generateGlobalInsights = useCallback(async (): Promise<GlobalInsights> => {
    setLoadingInsights(true);
    const gaps = Array.from(
      new Set(applications.flatMap((a) => a.skillsGap?.missingSkills ?? []))
    ).slice(0, 12);

    try {
      const [recsData, roadmapData, reportData] = await Promise.all([
        callGenerate({
          type: 'recommendations',
          job: { title: profile.targetTitle, company: '', jobDescription: '', location: '' },
          profile,
          trackedJobs: applications,
          llmSettings,
        }),
        callGenerate({
          type: 'skill_roadmap',
          job: { title: profile.targetTitle, company: '', jobDescription: '', location: '' },
          profile,
          gaps,
          llmSettings,
        }),
        callGenerate({
          type: 'pipeline_report',
          job: { title: profile.targetTitle, company: '', jobDescription: '', location: '' },
          profile,
          trackedJobs: applications,
          llmSettings,
        }),
      ]);

      const next: GlobalInsights = {
        recommendations: recsData.recommendations || [],
        roadmap: roadmapData.roadmap || [],
        report: reportData.report,
        generatedAt: new Date().toISOString(),
      };
      setInsights(next);
      void persistSettingsWithRollback(
        'insights',
        JSON.stringify(next),
        () => setInsights(null),
        'save global insights'
      );
      return next;
    } finally {
      setLoadingInsights(false);
    }
  }, [applications, callGenerate, llmSettings, persistSettingsWithRollback, profile, setInsights]);

  return {
    loadingInsights,
    scrapeJobOffer,
    callGenerate,
    jobPayload,
    generateDocuments,
    generateDocument,
    generateMatchAnalysis,
    generateSTARCards,
    generateInterviewQuestions,
    generateJobBrief,
    generateSalaryIntel,
    generateGlobalInsights,
  };
}
