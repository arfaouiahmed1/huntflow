import { NextRequest, NextResponse } from "next/server";
import { contactsRepo, settingsRepo } from "@/lib/db";
import { resolveMailAuth } from "@/lib/gmailAuth";
import {
  EMAIL_ADDRESS_RE,
  getPendingEmailDraft,
  updatePendingEmailDraft,
} from "@/lib/agents/pendingEmailDrafts";

const confirmingDrafts = new Set<string>();

interface MailSettingsRow {
  smtpHost?: string;
  smtpPort?: number;
  smtpUser?: string;
  smtpPass?: string;
  fromName?: string;
  fromEmail?: string;
}

function loadMailSettings() {
  const raw = settingsRepo.get("mail_settings");
  const parsed = raw ? (JSON.parse(raw) as MailSettingsRow) : {};
  return {
    smtpHost: String(parsed.smtpHost || ""),
    smtpPort: Number(parsed.smtpPort) || 587,
    smtpUser: String(parsed.smtpUser || ""),
    smtpPass: String(parsed.smtpPass || ""),
    fromName: String(parsed.fromName || ""),
    fromEmail: String(parsed.fromEmail || ""),
  };
}

export async function POST(req: NextRequest) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "Request body must be a JSON object." }, { status: 400 });
  }

  const { draftId, confirm } = body as Record<string, unknown>;
  if (typeof draftId !== "string" || !draftId.trim()) {
    return NextResponse.json({ error: "Missing or invalid required parameter: draftId" }, { status: 400 });
  }
  if (typeof confirm !== "boolean") {
    return NextResponse.json({ error: "Missing or invalid required parameter: confirm (boolean)" }, { status: 400 });
  }

  const trimmedDraftId = draftId.trim();
  if (confirmingDrafts.has(trimmedDraftId)) {
    return NextResponse.json({ error: "Draft confirmation is already in progress." }, { status: 409 });
  }

  confirmingDrafts.add(trimmedDraftId);
  try {
    const draft = getPendingEmailDraft(trimmedDraftId);
    if (!draft) {
      return NextResponse.json({ error: "Draft not found." }, { status: 404 });
    }
    if (draft.status !== "pending") {
      return NextResponse.json({ error: `Draft has already been ${draft.status}.` }, { status: 409 });
    }

    if (!confirm) {
      updatePendingEmailDraft({
        ...draft,
        status: "cancelled",
        resolvedAt: new Date().toISOString(),
      });
      return NextResponse.json({ ok: true, status: "cancelled", draftId: draft.id });
    }

    if (!EMAIL_ADDRESS_RE.test(draft.to)) {
      return NextResponse.json({ error: "Draft recipient is not a valid email address." }, { status: 400 });
    }
    const known = contactsRepo.list().some((c) => c.email && c.email.toLowerCase() === draft.to.toLowerCase());
    if (!known) {
      return NextResponse.json({ error: "Draft recipient is no longer a saved contact." }, { status: 409 });
    }

    const gmail = await resolveMailAuth();
    let settings = { smtpHost: "", smtpPort: 587, smtpUser: "", smtpPass: "", fromName: "", fromEmail: "" };
    try {
      settings = loadMailSettings();
    } catch (err) {
      if (!gmail?.smtp) {
        return NextResponse.json(
          { error: `Invalid mail_settings configuration: ${err instanceof Error ? err.message : String(err)}` },
          { status: 500 },
        );
      }
    }
    const smtpConfigured = Boolean(settings.smtpHost && settings.smtpUser && settings.smtpPass);
    if (!smtpConfigured && !gmail?.smtp) {
      return NextResponse.json({ error: "Email is not configured in Settings." }, { status: 400 });
    }

    const nodemailer = (await import("nodemailer")).default;
    const transporter = gmail?.smtp
      ? nodemailer.createTransport({
          host: gmail.smtp.host,
          port: gmail.smtp.port,
          secure: gmail.smtp.secure,
          auth: gmail.smtp.auth,
        })
      : nodemailer.createTransport({
          host: settings.smtpHost,
          port: settings.smtpPort,
          secure: settings.smtpPort === 465,
          auth: { user: settings.smtpUser, pass: settings.smtpPass },
        });

    const sender = gmail?.smtp ? gmail.smtp.auth.user : settings.smtpUser;
    await transporter.sendMail({
      from: `"${settings.fromName || sender}" <${settings.fromEmail || sender}>`,
      to: draft.to,
      subject: draft.subject,
      text: draft.body,
    });

    updatePendingEmailDraft({
      ...draft,
      status: "sent",
      resolvedAt: new Date().toISOString(),
    });

    return NextResponse.json({
      ok: true,
      status: "sent",
      draftId: draft.id,
      to: draft.to,
      subject: draft.subject,
    });
  } catch (err) {
    const msg = (err instanceof Error ? err.message : String(err)).replace(/pass(?:word)?[=:\s]+\S+/gi, "[REDACTED]");
    return NextResponse.json({ error: `Failed to send email: ${msg}` }, { status: 500 });
  } finally {
    confirmingDrafts.delete(trimmedDraftId);
  }
}
