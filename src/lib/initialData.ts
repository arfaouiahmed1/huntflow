import { JobApplication, UserProfile } from '../types';

// Blank defaults. Real profile data lives only in the local database (Settings → Profile).
export const initialProfile: UserProfile = {
  name: '',
  email: '',
  phone: '',
  location: '',
  targetTitle: '',
  summary: '',
  skills: [],
  experience: [],
  education: [],
  geminiApiKey: '',
};

export const initialJobs: JobApplication[] = [];
