"use client";
import Select from "@/components/ui/Select";
/* eslint-disable react-hooks/set-state-in-effect, react-hooks/purity */

import { useState, useMemo, useEffect, useRef, useCallback } from "react";
import {
  FileText,
  Bot,
  Send,
  Download,
  Check,
  Copy,
  Layers,
  Save,
  Undo2,
  MessageSquarePlus,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { useApp } from "@/context/AppContext";
import { useToast } from "@/components/ui/Toaster";
import { Button } from "@/components/ui/Button";
import { ResumeContent } from "@/types";
import { cn } from "@/lib/utils";
import { analyzeAts } from "@/lib/ats/analyze";
import ResumePdfPreview from "@/components/resume/ResumePdfPreview";
import ResumeHtmlFallback from "@/components/resume/ResumeHtmlFallback";
import ResumeCompileControls from "@/components/resume/ResumeCompileControls";
import { renderTypstResume } from "@/lib/pdf/typstRenderer";
import { RESUME_TEMPLATES } from "@/lib/pdf/resumeTemplatesMeta";
import ResumeVariantsManager from "@/components/resume/ResumeVariantsManager";
import Modal from "@/components/ui/Modal";
import PageTabs from "@/components/ui/PageTabs";

interface ChatMessage {
  id: string;
  sender: "user" | "assistant";
  text: string;
  actionSummary?: string;
  timestamp: string;
}

type PanelId = "document" | "assistant";

const PANEL_TABS = [
  { id: "document", label: "Document", icon: FileText },
  { id: "assistant", label: "Assistant", icon: Bot },
] as const;

function base64ToUint8Array(base64: string): Uint8Array {
  const binary = window.atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

const QUICK_PROMPTS = [
  { label: "ATS Keyword Polish", prompt: "Analyze this resume against modern ATS algorithms and optimize keyword density without keyword stuffing." },
  { label: "Quantify Achievements", prompt: "Rewrite work experience bullets using the Google XYZ formula (Accomplished [X], measured by [Y], by doing [Z])." },
  { label: "Cut to Exact 1-Page", prompt: "Tighten spacing and condense bullet points so this resume fits perfectly on a single page." },
  { label: "Ingest Vault Evidence", prompt: "Scan my Profile Vault and pull in verified technical project metrics and production achievements." },
  { label: "DACH CV style", prompt: "Format this into a German Tabellarischer Lebenslauf structure." },
];

function profileToResume(profile: ReturnType<typeof useApp>["profile"]): ResumeContent {
  return {
    header: {
      name: profile.name || "",
      title: profile.targetTitle || "",
      email: profile.email || "",
      phone: profile.phone || "",
      location: profile.location || "",
      linkedin: profile.linkedin || "",
      github: profile.github || "",
      portfolio: profile.portfolio || "",
    },
    summary: profile.summary || "",
    skills: profile.skills && profile.skills.length > 0 ? profile.skills : [],
    experience:
      profile.experience && profile.experience.length > 0
        ? profile.experience.map((e) => ({
            role: e.role,
            company: e.company,
            duration: e.duration,
            bullets: e.bulletPoints || [],
          }))
        : [],
    education:
      profile.education && profile.education.length > 0
        ? profile.education.map((ed) => ({
            degree: ed.degree,
            school: ed.school,
            year: ed.year,
          }))
        : [],
    projects: [],
  };
}

function hasResumeContent(r: ResumeContent): boolean {
  return Boolean(
    r.header?.name?.trim() ||
      r.summary?.trim() ||
      (r.skills && r.skills.length > 0) ||
      (r.experience && r.experience.length > 0) ||
      (r.education && r.education.length > 0) ||
      (r.projects && r.projects.length > 0)
  );
}

export default function ResumeStudioPage() {
  const { profile, updateProfile, applications, updateApplication, dataReady } = useApp();
  const { success, error: errToast } = useToast();

  const [resume, setResume] = useState<ResumeContent>(() => profileToResume(profile));
  const [resumeDirty, setResumeDirty] = useState(false);
  const hydratedProfileSyncedRef = useRef(false);
  const jobParamAppliedRef = useRef(false);
  const pdfObjectUrlRef = useRef<string | null>(null);
  const [history, setHistory] = useState<ResumeContent[]>([]);
  const [selectedJobId, setSelectedJobId] = useState<string>("");
  const [selectedTemplate, setSelectedTemplate] = useState<string>("classic-ats");
  const [docKind, setDocKind] = useState<"resume" | "cv">("resume");
  const [engine, setEngine] = useState<"latex" | "typst">("typst");
  const [latexSource, setLatexSource] = useState("");
  const [typstSource, setTypstSource] = useState("");
  const [compilingPdf, setCompilingPdf] = useState(false);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [pdfState, setPdfState] = useState<"idle" | "compiling" | "ready" | "no-tex" | "error">("idle");
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [typstNotice, setTypstNotice] = useState<string | null>(null);
  const [compiledTex, setCompiledTex] = useState<string | null>(null);
  const [compileToken, setCompileToken] = useState<string | null>(null);
  const [htmlOpen, setHtmlOpen] = useState(true);
  const [showVariantsModal, setShowVariantsModal] = useState(false);
  const [zoom, setZoom] = useState(100);
  const [panel, setPanel] = useState<PanelId>("document");

  const filteredTemplates = useMemo(
    () => RESUME_TEMPLATES.filter((t) => t.kinds.includes(docKind)),
    [docKind]
  );

  // Selection popup state for "Add to chat"
  const [selectionPopup, setSelectionPopup] = useState<{
    visible: boolean;
    text: string;
    x: number;
    y: number;
  }>({ visible: false, text: "", x: 0, y: 0 });

  // Chat copilot state
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([
    {
      id: "msg-0",
      sender: "assistant",
      text: "Ask for a change to your resume, or select text in the preview to quote it here.",
      timestamp: "Just now",
    },
  ]);
  const [chatInput, setChatInput] = useState("");
  const [copilotBusy, setCopilotBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!dataReady || hydratedProfileSyncedRef.current || resumeDirty) return;
    hydratedProfileSyncedRef.current = true;
    setResume(profileToResume(profile));
  }, [dataReady, profile, resumeDirty]);

  useEffect(() => {
    if (!dataReady || jobParamAppliedRef.current) return;
    jobParamAppliedRef.current = true;
    const jobParam = new URLSearchParams(window.location.search).get("job");
    if (jobParam && applications.some((app) => app.id === jobParam)) {
      setSelectedJobId(jobParam);
    }
  }, [dataReady, applications]);

  const setManagedPdfUrl = useCallback((nextUrl: string | null, isObjectUrl = false) => {
    if (pdfObjectUrlRef.current && pdfObjectUrlRef.current !== nextUrl) {
      URL.revokeObjectURL(pdfObjectUrlRef.current);
      pdfObjectUrlRef.current = null;
    }
    if (isObjectUrl && nextUrl) {
      pdfObjectUrlRef.current = nextUrl;
    }
    setPdfUrl(nextUrl);
  }, []);

  useEffect(() => () => {
    if (pdfObjectUrlRef.current) {
      URL.revokeObjectURL(pdfObjectUrlRef.current);
      pdfObjectUrlRef.current = null;
    }
  }, []);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const previewContainerRef = useRef<HTMLDivElement>(null);
  const chatInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [chatMessages]);

  const selectedJob = useMemo(
    () => applications.find((a) => a.id === selectedJobId) || null,
    [applications, selectedJobId]
  );

  const atsReport = useMemo(() => {
    if (!hasResumeContent(resume)) return null;
    try {
      return analyzeAts(
        resume,
        selectedJob ? `${selectedJob.title} ${selectedJob.company} ${selectedJob.jobDescription || ""}` : undefined
      );
    } catch {
      return null;
    }
  }, [resume, selectedJob]);

  // Update Typst markup
  useEffect(() => {
    try {
      const markup = renderTypstResume(selectedTemplate, resume);
      setTypstSource(markup);
    } catch {
      // safe fallback
    }
  }, [resume, selectedTemplate]);

  // Render LaTeX representation in backend
  const updateLatexPreview = useCallback(async (content: ResumeContent, templateId: string) => {
    try {
      const res = await fetch("/api/resume/render", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ templateId, content }),
      });
      if (res.ok) {
        const data = await res.json();
        setLatexSource(data.tex || "");
      }
    } catch {
      // Non-blocking
    }
  }, []);

  useEffect(() => {
    updateLatexPreview(resume, selectedTemplate);
  }, [resume, selectedTemplate, updateLatexPreview]);

  const compilePreview = useCallback(async (overrideEngine?: "latex" | "typst") => {
    const activeEngine = overrideEngine ?? engine;
    setPdfState("compiling");
    setPdfError(null);
    setTypstNotice(null);

    if (activeEngine === "typst") {
      try {
        const res = await fetch("/api/resume/compile-typst", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ content: resume, templateId: selectedTemplate }),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          pdfBase64?: string;
          pdfAvailable?: boolean;
          unavailableReason?: string;
          durationMs?: number;
          error?: string;
        };
        if (!res.ok || data.ok === false) {
          setManagedPdfUrl(null);
          setPdfError(data.error ?? "Typst compilation failed");
          setPdfState("error");
          return;
        }
        if (data.pdfAvailable && data.pdfBase64) {
          const bytes = base64ToUint8Array(data.pdfBase64);
          const blob = new Blob([bytes.buffer as ArrayBuffer], { type: "application/pdf" });
          const url = URL.createObjectURL(blob);
          setManagedPdfUrl(url, true);
          setPdfState("ready");
        } else {
          setManagedPdfUrl(null);
          setTypstNotice(
            data.unavailableReason || "Typst CLI is not installed locally — showing HTML preview below."
          );
          setPdfState("idle");
        }
      } catch (e: unknown) {
        setManagedPdfUrl(null);
        setPdfError(e instanceof Error ? e.message : String(e));
        setPdfState("error");
      }
      return;
    }

    // LaTeX engine
    if (!latexSource.trim()) {
      setPdfState("idle");
      return;
    }
    try {
      const compileRes = await fetch("/api/resume/compile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tex: latexSource }),
      });
      const compileData = (await compileRes.json()) as { ok?: boolean; token?: string; error?: { message?: string } };
      if (compileData.ok && compileData.token) {
        setCompileToken(compileData.token);
        setManagedPdfUrl(`/api/resume/compile?token=${compileData.token}`, false);
        setCompiledTex(latexSource);
        setPdfState("ready");
      } else {
        const errMsg = compileData.error?.message ?? "Compile failed";
        if (errMsg.includes("No LaTeX engine")) {
          setManagedPdfUrl(null);
          setPdfState("no-tex");
        } else {
          setManagedPdfUrl(null);
          setPdfError(errMsg);
          setPdfState("error");
        }
      }
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      setManagedPdfUrl(null);
      if (msg.includes("No LaTeX engine")) setPdfState("no-tex");
      else {
        setPdfError(msg);
        setPdfState("error");
      }
    }
  }, [engine, resume, selectedTemplate, latexSource, setManagedPdfUrl]);

  useEffect(() => {
    if (latexSource && pdfState === "idle" && !typstNotice) {
      void compilePreview();
    }
  }, [latexSource, pdfState, typstNotice, compilePreview]);

  const applyUpdate = (newResume: ResumeContent, saveHistory = true) => {
    if (saveHistory) {
      setHistory((prev) => [resume, ...prev.slice(0, 10)]);
    }
    setResumeDirty(true);
    setResume(newResume);
  };

  const undoLast = () => {
    if (history.length === 0) return;
    const [previous, ...rest] = history;
    setHistory(rest);
    setResumeDirty(true);
    setResume(previous);
    success("Reverted to previous version.");
  };

  // Text selection handler on preview
  const handlePreviewMouseUp = () => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.toString().trim()) {
      setSelectionPopup((p) => ({ ...p, visible: false }));
      return;
    }

    const text = sel.toString().trim();
    if (text.length < 3) {
      setSelectionPopup((p) => ({ ...p, visible: false }));
      return;
    }

    const range = sel.getRangeAt(0);
    const rect = range.getBoundingClientRect();

    setSelectionPopup({
      visible: true,
      text,
      x: rect.left + rect.width / 2,
      y: rect.top - 12,
    });
  };

  const addSelectionToChat = () => {
    if (!selectionPopup.text) return;
    const quote = `Rewrite and optimize this section: "${selectionPopup.text}"`;
    setChatInput(quote);
    setSelectionPopup((p) => ({ ...p, visible: false }));
    setPanel("assistant");
    window.getSelection()?.removeAllRanges();
    setTimeout(() => {
      chatInputRef.current?.focus();
    }, 50);
  };

  const handleSendMessage = async (customPrompt?: string) => {
    const text = customPrompt || chatInput.trim();
    if (!text || copilotBusy) return;

    if (!customPrompt) setChatInput("");

    const userMsg: ChatMessage = {
      id: `usr-${Date.now()}`,
      sender: "user",
      text,
      timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    };

    setChatMessages((prev) => [...prev, userMsg]);
    setCopilotBusy(true);

    try {
      const res = await fetch("/api/resume/copilot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: text,
          resume,
          templateId: selectedTemplate,
          history: chatMessages.slice(-6).map((m) => ({ role: m.sender, content: m.text })),
          targetJob: selectedJob ? { title: selectedJob.title, company: selectedJob.company, description: selectedJob.jobDescription } : undefined,
        }),
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || `Agent returned ${res.status}`);
      }

      const data = await res.json();
      const updated = data.updatedResume as ResumeContent;

      const aiMsg: ChatMessage = {
        id: `ai-${Date.now()}`,
        sender: "assistant",
        text: data.reply,
        actionSummary: data.actionSummary,
        timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      };

      setChatMessages((prev) => [...prev, aiMsg]);

      if (updated) {
        applyUpdate(updated);
        success(data.actionSummary || "Resume updated by AI Copilot.");
      }
      if (data.tex) {
        setLatexSource(data.tex);
      }
    } catch (err: unknown) {
      errToast(err instanceof Error ? err.message : "AI Copilot request failed");
    } finally {
      setCopilotBusy(false);
    }
  };

  const handleToggleDocKind = (kind: "resume" | "cv") => {
    setDocKind(kind);
    const target =
      RESUME_TEMPLATES.find((t) => t.kinds.includes(kind))?.id ||
      (kind === "cv" ? "tabular-german" : "classic-ats");
    setSelectedTemplate(target);
  };

  const handleTemplateChange = (templateId: string) => {
    setSelectedTemplate(templateId);
  };

  const attachToJob = () => {
    if (!selectedJob) return;
    const content = engine === "typst" ? typstSource || latexSource : latexSource || typstSource;
    updateApplication(selectedJob.id, {
      documents: {
        ...(selectedJob.documents ?? {}),
        tailoredResume: content,
      },
    });
    success(`Attached ${docKind.toUpperCase()} to ${selectedJob.company} — ${selectedJob.title}.`);
  };

  const downloadPdf = async () => {
    setCompilingPdf(true);
    try {
      if (engine === "typst") {
        const res = await fetch("/api/resume/compile-typst", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ content: resume, templateId: selectedTemplate }),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          pdfAvailable?: boolean;
          pdfBase64?: string;
          unavailableReason?: string;
        };
        if (data.ok && data.pdfAvailable && data.pdfBase64) {
          const bytes = base64ToUint8Array(data.pdfBase64);
          const blob = new Blob([bytes.buffer as ArrayBuffer], { type: "application/pdf" });
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = `${(resume.header.name || "Resume").replace(/\s+/g, "_")}_Resume.pdf`;
          a.click();
          setTimeout(() => URL.revokeObjectURL(url), 10_000);
          success("Typst PDF generated and downloaded!");
          return;
        }
        if (data.unavailableReason) {
          setTypstNotice(data.unavailableReason);
        }
      }

      // Fallback or LaTeX compile
      let tex = latexSource;
      if (!tex) {
        const r = await fetch("/api/resume/render", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ templateId: selectedTemplate, content: resume }),
        });
        const d = await r.json();
        tex = d.tex;
      }

      const compileRes = await fetch("/api/resume/compile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tex }),
      });

      const compileData = await compileRes.json();
      if (compileData.ok && compileData.token) {
        window.open(`/api/resume/compile?token=${compileData.token}&save=1`, "_blank");
        success("LaTeX compiled successfully! Downloading PDF.");
      } else {
        window.print();
      }
    } catch {
      window.print();
    } finally {
      setCompilingPdf(false);
    }
  };

  const syncToProfile = () => {
    updateProfile({
      ...profile,
      name: resume.header?.name || profile.name,
      targetTitle: resume.header?.title || profile.targetTitle,
      email: resume.header?.email || profile.email,
      phone: resume.header?.phone || profile.phone,
      location: resume.header?.location || profile.location,
      summary: resume.summary || profile.summary || "",
      skills: resume.skills || profile.skills || [],
      experience: (resume.experience || []).map((e, idx) => ({
        id: `exp-${idx + 1}`,
        company: e.company || "",
        role: e.role || "",
        duration: e.duration || "",
        bulletPoints: e.bullets || [],
      })),
      education: (resume.education || []).map((ed, idx) => ({
        id: `edu-${idx + 1}`,
        degree: ed.degree || "",
        school: ed.school || "",
        year: ed.year || "",
      })),
    });
    success("Synced resume changes to main Profile & My Info!");
  };

  const copyMarkdown = async () => {
    const md = `# ${resume.header?.name || ""}
**${resume.header?.title || ""}**
${[resume.header?.email, resume.header?.phone, resume.header?.location, resume.header?.linkedin, resume.header?.github].filter(Boolean).join(" | ")}

## SUMMARY
${resume.summary || ""}

## CORE SKILLS
${(resume.skills || []).join(" • ")}

## WORK EXPERIENCE
${(resume.experience || [])
  .map(
    (e) => `### ${e.role} — ${e.company} (${e.duration})
${(e.bullets || []).map((b) => `• ${b}`).join("\n")}`
  )
  .join("\n\n")}

## EDUCATION
${(resume.education || []).map((ed) => `• **${ed.degree}** — ${ed.school} (${ed.year})`).join("\n")}

${resume.projects && resume.projects.length > 0 ? `## PROJECTS\n${resume.projects.map((p) => `### ${p.name} (${p.tech})\n${(p.bullets || []).map((b) => `• ${b}`).join("\n")}`).join("\n\n")}` : ""}
`;
    await navigator.clipboard.writeText(md);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
    success("Copied clean markdown to clipboard!");
  };

  return (
    <div className="flex min-h-0 flex-col h-[calc(100vh-5rem)] overflow-hidden space-y-2">
      {/* Floating Selection Popup: "Add to chat" */}
      {selectionPopup.visible && (
        <div
          style={{
            position: "fixed",
            left: `${selectionPopup.x}px`,
            top: `${selectionPopup.y}px`,
            transform: "translate(-50%, -100%)",
            zIndex: 9999,
          }}
          className="animate-in fade-in zoom-in-95 duration-150"
        >
          <button
            onClick={addSelectionToChat}
            className="flex items-center gap-1.5 rounded-full border border-[var(--chartreuse)] bg-[var(--ink-card)] px-3 py-1.5 text-xs font-bold text-[var(--chartreuse)] shadow-2xl hover:bg-[var(--chartreuse)] hover:text-black transition-all cursor-pointer"
          >
            <MessageSquarePlus className="h-3.5 w-3.5" />
            <span>Add to chat</span>
          </button>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3 shrink-0">
        <h1 className="font-display text-lg font-bold tracking-tight text-[var(--paper)]">Resume Studio</h1>
        <div className="flex rounded-lg border border-[var(--line)] p-0.5">
          {(["resume", "cv"] as const).map((kind) => (
            <button
              key={kind}
              type="button"
              aria-pressed={docKind === kind}
              onClick={() => handleToggleDocKind(kind)}
              className={cn(
                "rounded-md px-3 py-1 text-xs font-semibold cursor-pointer",
                docKind === kind ? "bg-white/10 text-[var(--paper)]" : "text-dim hover:text-[var(--paper)]"
              )}
            >
              {kind === "cv" ? "CV" : "Resume"}
            </button>
          ))}
        </div>
        {atsReport && <span className="text-xs text-dim">ATS {atsReport.score}/100</span>}

        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          {history.length > 0 && (
            <Button size="sm" variant="ghost" onClick={undoLast}>
              <Undo2 className="h-3.5 w-3.5" /> Undo
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={() => setShowVariantsModal(true)}>
            <Layers className="h-3.5 w-3.5" /> Versions
          </Button>
          <Button size="sm" variant="ghost" onClick={copyMarkdown}>
            {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />} {copied ? "Copied" : "Copy text"}
          </Button>
          <Button size="sm" onClick={downloadPdf} loading={compilingPdf}>
            <Download className="h-3.5 w-3.5" /> Export PDF
          </Button>
        </div>
      </div>

      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-auto rounded-xl border border-[var(--line)] lg:flex-row lg:overflow-hidden">
        <div className="relative flex min-h-[420px] min-w-0 flex-1 flex-col lg:min-h-0">
          <div
            ref={previewContainerRef}
            onMouseUp={handlePreviewMouseUp}
            className="flex min-h-0 flex-1 flex-col items-center gap-5 overflow-auto bg-[var(--ink-deep)] p-6 pb-14 select-text"
          >
            {dataReady && !hasResumeContent(resume) && (
              <div className="w-full max-w-xl rounded-xl border border-dashed border-[var(--line)] p-6 text-center">
                <h2 className="text-sm font-semibold text-[var(--paper)]">Your profile is empty</h2>
                <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-dim">
                  Add your details in the Profile Vault or import an existing resume.
                </p>
                <a href="/vault" className="mt-3 inline-block text-xs font-semibold text-[var(--chartreuse)] hover:underline">
                  Open Profile Vault
                </a>
              </div>
            )}

            {typstNotice && engine === "typst" && (
              <div className="w-full max-w-xl rounded-lg border border-amber-300/40 bg-amber-500/10 px-4 py-2.5 text-xs text-[var(--amber)]">
                {typstNotice}
              </div>
            )}

            <ResumePdfPreview
              pdfUrl={pdfUrl}
              pdfState={pdfState}
              pdfError={pdfError}
              compiledTex={compiledTex}
              latexSource={engine === "typst" ? typstSource : latexSource}
              compileToken={compileToken}
            />
            <ResumeHtmlFallback
              resume={resume}
              selectedTemplate={selectedTemplate}
              zoom={zoom}
              isDragging={false}
              htmlOpen={htmlOpen}
              onToggle={() => setHtmlOpen((v) => !v)}
              pdfUrl={pdfUrl}
              pdfState={pdfState}
            />
          </div>

          <div className="absolute bottom-3 right-3 flex items-center gap-1 rounded-lg border border-[var(--line)] bg-[var(--ink-card)] p-1">
            <button type="button" aria-label="Zoom out" onClick={() => setZoom((z) => Math.max(z - 10, 50))} className="grid h-6 w-6 place-items-center rounded text-dim hover:text-[var(--paper)] cursor-pointer">
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <button type="button" aria-label="Reset zoom" onClick={() => setZoom(100)} className="min-w-10 text-xs tabular-nums text-[var(--paper)] cursor-pointer">
              {zoom}%
            </button>
            <button type="button" aria-label="Zoom in" onClick={() => setZoom((z) => Math.min(z + 10, 150))} className="grid h-6 w-6 place-items-center rounded text-dim hover:text-[var(--paper)] cursor-pointer">
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        <aside className="flex h-[520px] min-h-0 w-full shrink-0 flex-col border-t border-[var(--line)] bg-[var(--ink-card)] lg:h-full lg:w-[360px] lg:border-l lg:border-t-0">
          <PageTabs label="Studio panel" tabs={PANEL_TABS} value={panel} onChange={setPanel} />

          {panel === "assistant" ? (
            <>
              <div className="flex-1 space-y-3 overflow-y-auto p-4">
                {chatMessages.map((msg) => (
                  <div key={msg.id} className={cn("flex flex-col", msg.sender === "assistant" ? "items-start" : "items-end")}>
                    <div
                      className={cn(
                        "max-w-[92%] rounded-xl px-3 py-2 text-xs leading-relaxed",
                        msg.sender === "assistant"
                          ? "bg-white/[0.04] text-[var(--paper)]"
                          : "bg-[var(--chartreuse)] text-neutral-950"
                      )}
                    >
                      <div className="whitespace-pre-wrap">{msg.text}</div>
                      {msg.actionSummary && <div className="mt-2 text-[11px] text-dim">{msg.actionSummary}</div>}
                    </div>
                  </div>
                ))}
                {copilotBusy && <p className="text-xs text-dim">Working…</p>}
                <div ref={messagesEndRef} />
              </div>

              <div className="space-y-2 border-t border-[var(--line)] p-3">
                <div className="flex flex-wrap gap-1.5">
                  {QUICK_PROMPTS.map((qp) => (
                    <button
                      key={qp.label}
                      type="button"
                      disabled={copilotBusy}
                      onClick={() => handleSendMessage(qp.prompt)}
                      className="rounded-md border border-[var(--line)] px-2 py-1 text-[11px] text-dim hover:text-[var(--paper)] disabled:opacity-50 cursor-pointer"
                    >
                      {qp.label}
                    </button>
                  ))}
                </div>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleSendMessage();
                  }}
                  className="flex items-center gap-2"
                >
                  <input
                    ref={chatInputRef}
                    type="text"
                    aria-label="Message the assistant"
                    value={chatInput}
                    disabled={copilotBusy}
                    onChange={(e) => setChatInput(e.target.value)}
                    placeholder="Ask for a change"
                    className="min-w-0 flex-1 rounded-lg border border-[var(--line)] bg-white/[0.04] px-3 py-2 text-xs text-[var(--paper)] outline-none placeholder:text-dim focus:border-[var(--chartreuse)]/50"
                  />
                  <Button type="submit" size="sm" aria-label="Send" disabled={!chatInput.trim() || copilotBusy} loading={copilotBusy}>
                    <Send className="h-3.5 w-3.5" />
                  </Button>
                </form>
              </div>
            </>
          ) : (
            <div className="flex-1 space-y-5 overflow-y-auto p-4">
              <div className="space-y-2">
                <p className="text-xs font-semibold text-dim">Target job</p>
                <Select
                  value={selectedJobId}
                  onChange={(v) => setSelectedJobId(v)}
                  options={[
                    { value: "", label: "No specific job" },
                    ...applications.map((app) => ({ value: app.id, label: `${app.company}: ${app.title}` })),
                  ]}
                  ariaLabel="Target job"
                  className="w-full"
                />
                {selectedJob && (
                  <Button size="sm" variant="outline" onClick={attachToJob} className="w-full">
                    <Save className="h-3.5 w-3.5" /> Attach to this job
                  </Button>
                )}
              </div>

              <div className="space-y-2">
                <p className="text-xs font-semibold text-dim">Template</p>
                <Select
                  value={selectedTemplate}
                  onChange={(v) => handleTemplateChange(v)}
                  options={filteredTemplates.map((t) => ({ value: t.id, label: t.name }))}
                  ariaLabel="Template"
                  className="w-full"
                />
                <p className="text-[11px] leading-relaxed text-dim">
                  {filteredTemplates.find((t) => t.id === selectedTemplate)?.description}
                </p>
              </div>

              {atsReport && (
                <div className="space-y-1.5">
                  <p className="text-xs font-semibold text-dim">To improve</p>
                  {atsReport.checks.filter((c) => c.weight > 0 && !c.ok).map((c) => (
                    <p key={c.id} className="text-xs text-[var(--paper)]">{c.label}</p>
                  ))}
                  <p className="text-[11px] text-dim">
                    {atsReport.checks.filter((c) => c.weight > 0 && c.ok).length} checks pass. Estimated pages: {atsReport.estimatedPages}.
                  </p>
                </div>
              )}

              <div className="space-y-2">
                <p className="text-xs font-semibold text-dim">PDF engine</p>
                <Select
                  value={engine}
                  onChange={(v) => {
                    const next = v === "latex" ? "latex" : "typst";
                    setEngine(next);
                    void compilePreview(next);
                  }}
                  options={[
                    { value: "typst", label: "Typst (fast)" },
                    { value: "latex", label: "LaTeX" },
                  ]}
                  ariaLabel="PDF engine"
                  className="w-full"
                />
                <ResumeCompileControls pdfState={pdfState} onCompilePreview={compilePreview} />
              </div>

              <Button size="sm" variant="outline" className="w-full" onClick={syncToProfile}>
                <Save className="h-3.5 w-3.5" /> Save changes to profile
              </Button>
            </div>
          )}
        </aside>
      </div>

      <Modal open={showVariantsModal} onClose={() => setShowVariantsModal(false)} title="Resume Archetypes & Conversion Funnels" wide>
        <ResumeVariantsManager
          currentResume={resume}
          currentTemplateId={selectedTemplate}
          onSelectVariant={(variant) => {
            setResumeDirty(true);
            setResume(variant.content);
            setSelectedTemplate(variant.templateId || "classic-ats");
            setShowVariantsModal(false);
            success(`Loaded archetype "${variant.name}" into editor.`);
          }}
        />
      </Modal>
    </div>
  );
}
