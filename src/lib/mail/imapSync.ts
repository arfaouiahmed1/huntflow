/**
 * Server-side IMAP sync engine.
 *
 * Connects via imapflow (Gmail XOAUTH2 or custom IMAP settings), decodes MIME bodies,
 * deduplicates using UIDVALIDITY+UID, persists to emailsRepo, and classifies inbound
 * recruiter communications into proposed (default) or opted-in status updates.
 */

import { ImapFlow } from "imapflow";
import { resolveMailAuth } from "@/lib/gmailAuth";
import { emailsRepo, jobsRepo } from "@/lib/db";
import { EmailMessage } from "@/types";
import { classifyRecruiterEmail } from "./imapClassifier";
import { extractEmailBodyText } from "./mimeExtract";
import { loadMailSettings, MAIL_SOCKET_TIMEOUTS } from "./settings";

export interface ImapSyncOptions {
  limit?: number;
  autoUpdateJobStatus?: boolean;
}

export interface ProposedJobUpdate {
  jobId: string;
  company: string;
  suggestedStatus: "rejected" | "interviewing";
  category: string;
  subject: string;
  emailId: string;
  meetingLink?: string;
}

export interface ImapSyncResult {
  success: boolean;
  syncedCount: number;
  newEmailsCount: number;
  matchedJobsCount: number;
  updatedJobs: Array<{ jobId: string; company: string; status: string; category: string }>;
  proposedUpdates: ProposedJobUpdate[];
  error?: string;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function matchesCompany(company: string, senderAddress: string, subject: string): boolean {
  const trimmed = company.trim();
  const slug = trimmed.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (slug.length < 3) return false;

  const senderLower = senderAddress.toLowerCase();
  const domainPart = senderLower.includes("@") ? senderLower.split("@")[1] : "";
  const domainSlug = domainPart.replace(/[^a-z0-9]/g, "");
  const domainLabels = domainPart.split(".").map((label) => label.replace(/[^a-z0-9]/g, "")).filter(Boolean);
  if (domainLabels.includes(slug) || (slug.length >= 5 && domainSlug.includes(slug))) {
    return true;
  }

  const wordBoundaryRe = new RegExp(`(?<![A-Za-z0-9])${escapeRegExp(trimmed)}(?![A-Za-z0-9])`, "i");
  return wordBoundaryRe.test(subject);
}

export async function syncImapInbox(opts: ImapSyncOptions = {}): Promise<ImapSyncResult> {
  const limit = Math.min(50, Math.max(5, opts.limit || 20));
  const autoUpdate = opts.autoUpdateJobStatus ?? false;

  const gmailAuth = await resolveMailAuth();
  let imapConfig: { host: string; port: number; secure: boolean; auth: { user: string; pass?: string; accessToken?: string } } | null = null;

  if (gmailAuth?.imap) {
    imapConfig = {
      host: gmailAuth.imap.host,
      port: gmailAuth.imap.port,
      secure: gmailAuth.imap.secure,
      auth: {
        user: gmailAuth.imap.auth.user,
        accessToken: gmailAuth.imap.auth.accessToken,
      },
    };
  } else {
    const parsed = loadMailSettings();
    if (parsed.imapHost && parsed.imapUser && parsed.imapPass) {
      imapConfig = {
        host: parsed.imapHost,
        port: parsed.imapPort || 993,
        secure: parsed.imapPort !== 143,
        auth: {
          user: parsed.imapUser,
          pass: parsed.imapPass,
        },
      };
    }
  }

  if (!imapConfig) {
    return {
      success: false,
      syncedCount: 0,
      newEmailsCount: 0,
      matchedJobsCount: 0,
      updatedJobs: [],
      proposedUpdates: [],
      error: "No active Gmail OAuth or custom IMAP credentials configured.",
    };
  }

  const client = new ImapFlow({
    host: imapConfig.host,
    port: imapConfig.port,
    secure: imapConfig.secure,
    auth: imapConfig.auth,
    logger: false,
    ...MAIL_SOCKET_TIMEOUTS,
  });

  const updatedJobs: Array<{ jobId: string; company: string; status: string; category: string }> = [];
  const proposedUpdates: ProposedJobUpdate[] = [];
  let syncedCount = 0;
  let newEmailsCount = 0;

  try {
    await client.connect();
    const lock = await client.getMailboxLock("INBOX");

    try {
      const mailboxInfo = client.mailbox as { uidValidity?: bigint | number } | undefined;
      const uidValidity = mailboxInfo?.uidValidity ? String(mailboxInfo.uidValidity) : "";
      const status = await client.status("INBOX", { messages: true });
      const totalMessages = status.messages || 0;

      if (totalMessages > 0) {
        const startSeq = Math.max(1, totalMessages - limit + 1);
        const range = `${startSeq}:${totalMessages}`;

        const existingEmails = emailsRepo.list();
        const existingIds = new Set(existingEmails.map((e) => e.id));
        const allJobs = jobsRepo.list();

        for await (const message of client.fetch(range, { envelope: true, uid: true, bodyStructure: true, source: true })) {
          syncedCount++;
          const uid = message.uid;
          const emailId = uidValidity ? `imap_${uidValidity}_${uid}` : `imap_${uid}`;

          if (existingIds.has(emailId) || existingIds.has(`imap_${uid}`)) {
            continue;
          }

          const envelope = message.envelope;
          const subject = envelope?.subject || "No Subject";
          const senderAddress = envelope?.from?.[0]?.address || "";
          const date = envelope?.date ? new Date(envelope.date).toISOString() : new Date().toISOString();

          const rawSource = message.source ? message.source.toString("utf-8") : "";
          const bodyText = extractEmailBodyText(rawSource, 8000);

          const classification = classifyRecruiterEmail(subject, bodyText, senderAddress);

          let matchedJobId: string | undefined;
          for (const j of allJobs) {
            if (!matchesCompany(j.company, senderAddress, subject)) continue;
            matchedJobId = j.id;

            if (classification.suggestedStatusUpdate) {
              const shouldPropose =
                (classification.suggestedStatusUpdate === "rejected" && j.status !== "rejected") ||
                (classification.suggestedStatusUpdate === "interviewing" && j.status !== "interviewing" && j.status !== "offer");

              if (shouldPropose) {
                proposedUpdates.push({
                  jobId: j.id,
                  company: j.company,
                  suggestedStatus: classification.suggestedStatusUpdate,
                  category: classification.category,
                  subject,
                  emailId,
                  meetingLink: classification.interviewMeetingLink,
                });

                if (autoUpdate) {
                  jobsRepo.upsert({ ...j, status: classification.suggestedStatusUpdate });
                  updatedJobs.push({
                    jobId: j.id,
                    company: j.company,
                    status: classification.suggestedStatusUpdate,
                    category: classification.category,
                  });
                }
              }
            }
            break;
          }

          const emailRecord: EmailMessage = {
            id: emailId,
            jobId: matchedJobId,
            direction: "received",
            subject,
            body: bodyText,
            sentAt: date,
            threadId: uidValidity ? `thread_${uidValidity}_${uid}` : `thread_${uid}`,
            status: "replied",
            read: false,
          };

          emailsRepo.upsert(emailRecord);
          existingIds.add(emailId);
          newEmailsCount++;
        }
      }
    } finally {
      lock.release();
    }

    await client.logout();

    return {
      success: true,
      syncedCount,
      newEmailsCount,
      matchedJobsCount: autoUpdate ? updatedJobs.length : proposedUpdates.length,
      updatedJobs,
      proposedUpdates,
    };
  } catch (err) {
    try {
      client.close();
    } catch {
      /* ignore close errors */
    }

    return {
      success: false,
      syncedCount,
      newEmailsCount,
      matchedJobsCount: updatedJobs.length,
      updatedJobs,
      proposedUpdates,
      error: err instanceof Error ? err.message : "IMAP connection error",
    };
  }
}
