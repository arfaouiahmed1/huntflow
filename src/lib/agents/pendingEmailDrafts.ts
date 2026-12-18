import crypto from "node:crypto";
import { agentStateRepo } from "@/lib/db";

const DRAFT_AGENT_KEY = "assistant-email-draft";

export const EMAIL_ADDRESS_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export interface PendingEmailDraft {
  id: string;
  to: string;
  subject: string;
  body: string;
  status: "pending" | "sent" | "cancelled";
  createdAt: string;
  resolvedAt?: string;
}

export function createPendingEmailDraft(input: { to: string; subject: string; body: string }): PendingEmailDraft {
  const draft: PendingEmailDraft = {
    id: `draft-${crypto.randomUUID()}`,
    to: input.to.trim(),
    subject: input.subject.slice(0, 200),
    body: input.body.slice(0, 10_000),
    status: "pending",
    createdAt: new Date().toISOString(),
  };
  agentStateRepo.set(DRAFT_AGENT_KEY, draft.id, JSON.stringify(draft));
  return draft;
}

export function getPendingEmailDraft(draftId: string): PendingEmailDraft | null {
  const raw = agentStateRepo.get(DRAFT_AGENT_KEY, draftId);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<PendingEmailDraft>;
    if (
      typeof parsed.id !== "string" ||
      typeof parsed.to !== "string" ||
      typeof parsed.subject !== "string" ||
      typeof parsed.body !== "string" ||
      (parsed.status !== "pending" && parsed.status !== "sent" && parsed.status !== "cancelled")
    ) {
      return null;
    }
    return parsed as PendingEmailDraft;
  } catch {
    return null;
  }
}

export function listPendingEmailDrafts(): PendingEmailDraft[] {
  const rows = agentStateRepo.all(DRAFT_AGENT_KEY);
  const drafts: PendingEmailDraft[] = [];
  for (const row of rows) {
    const draft = getPendingEmailDraft(row.key);
    if (draft && draft.status === "pending") drafts.push(draft);
  }
  return drafts.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function updatePendingEmailDraft(draft: PendingEmailDraft): void {
  agentStateRepo.set(DRAFT_AGENT_KEY, draft.id, JSON.stringify(draft));
}
