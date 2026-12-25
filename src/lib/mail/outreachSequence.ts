/**
 * Multi-Stage Outreach Sequence Generator — Huntflow Agent Hardening (Phase 3)
 *
 * Generates structured, high-conversion multi-stage outreach sequences
 * with increasing value delivery and clear non-pushy calls to action.
 */

export type OutreachStage = "day_0_connect" | "day_4_value_nudge" | "day_10_proof_followup";

export interface OutreachSequenceItem {
  stage: OutreachStage;
  delayDays: number;
  subject: string;
  body: string;
  callToAction: string;
  channel: "linkedin_inmail" | "email";
  personalizedHooks: string[];
}

export interface OutreachSequencePlan {
  sequenceId: string;
  targetCompany: string;
  targetRole: string;
  stages: OutreachSequenceItem[];
  totalEstimatedDurationDays: number;
}

/**
 * Generate a 3-stage candidate-led outreach campaign for a specific role.
 */
export function generateOutreachSequence(
  job: { company: string; title: string; url?: string; jobDescription: string },
  candidate: { name: string; summary?: string; topSkills: string[] },
  newsSnippet?: string
): OutreachSequencePlan {
  const topSkillStr = candidate.topSkills.slice(0, 3).join(", ") || "software engineering";
  const firstSkill = candidate.topSkills[0] || "modern engineering";
  const secondSkill = candidate.topSkills[1] || "system design";

  const sequenceId = `seq_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

  const stage1: OutreachSequenceItem = {
    stage: "day_0_connect",
    delayDays: 0,
    subject: `${job.title} application — ${candidate.name} intro`,
    body: `Hi team,

I recently submitted my application for the ${job.title} role at ${job.company}. My background includes ${topSkillStr}.

Given ${job.company}'s work in this area, I wanted to reach out directly to express my interest in the role.

Looking forward to connecting,
${candidate.name}`,
    callToAction: "Connect on LinkedIn / acknowledge receipt",
    channel: "linkedin_inmail",
    personalizedHooks: [`Skills listed: ${topSkillStr}`, `Target company: ${job.company}`],
  };

  const newsContext = newsSnippet ? `I saw the recent updates regarding ${newsSnippet.slice(0, 100)} and ` : "";

  const stage2: OutreachSequenceItem = {
    stage: "day_4_value_nudge",
    delayDays: 4,
    subject: `Quick follow-up on ${job.title} / ${firstSkill} work at ${job.company}`,
    body: `Hi there,

Following up on my note regarding the ${job.title} opening. ${newsContext}I wanted to share a brief note tied to ${firstSkill} and ${secondSkill}:

[Add one concrete project metric, outcome, or link showing your ${firstSkill} / ${secondSkill} work.]

Best,
${candidate.name}`,
    callToAction: "Open to a brief 10-minute sync",
    channel: "email",
    personalizedHooks: [`Draft prompt for ${firstSkill} & ${secondSkill}`, `Relevant to ${job.company}'s stack`],
  };

  const stage3: OutreachSequenceItem = {
    stage: "day_10_proof_followup",
    delayDays: 10,
    subject: `Case study & project links for ${job.title} review`,
    body: `Hi team,

Following up one final time regarding the ${job.title} position at ${job.company}. If helpful for review, I can share project examples covering ${topSkillStr}:

[Paste portfolio, repository, or write-up link before sending.]

Best regards,
${candidate.name}`,
    callToAction: "Review portfolio or project link",
    channel: "email",
    personalizedHooks: [`Placeholder for ${topSkillStr} proof of work`, `Zero-pressure closing`],
  };

  return {
    sequenceId,
    targetCompany: job.company,
    targetRole: job.title,
    stages: [stage1, stage2, stage3],
    totalEstimatedDurationDays: 10,
  };
}
