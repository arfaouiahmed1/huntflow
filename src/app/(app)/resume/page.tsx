"use client";
import Select from "@/components/ui/Select";
/* eslint-disable react-hooks/set-state-in-effect, react-hooks/purity */

import { useState, useMemo, useEffect, useRef, useCallback } from "react";
import {
  FileText,
  Sparkles,
  Bot,
  Send,
  Download,
  Check,
  Copy,
  Layers,
  Award,
  Zap,
  Save,
  Undo2,
  MessageSquarePlus,
  FileCode,
  Archive,
  ChevronDown,
  ChevronUp,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  SlidersHorizontal,
  GripVertical,
  Code2,
  Cpu,
  ShieldCheck,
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

interface ChatMessage {
  id: string;
  sender: "user" | "assistant";
  text: string;
  actionSummary?: string;
  timestamp: string;
}

function base64ToUint8Array(base64: string): Uint8Array {
  const binary = window.atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

const QUICK_PROMPTS = [
  { label: "🎯 ATS Keyword Polish", prompt: "Analyze this resume against modern ATS algorithms and optimize keyword density without keyword stuffing." },
  { label: "📈 Quantify Achievements", prompt: "Rewrite work experience bullets using the Google XYZ formula (Accomplished [X], measured by [Y], by doing [Z])." },
  { label: "⚡ Cut to Exact 1-Page", prompt: "Tighten spacing and condense bullet points so this resume fits perfectly on a single page." },
  { label: "🗄️ Ingest Vault Evidence", prompt: "Scan my Profile Vault and pull in verified technical project metrics and production achievements." },
  { label: "🇩🇪 DACH CV Style", prompt: "Format this into a German Tabellarischer Lebenslauf structure." },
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
  const [compileLatencyMs, setCompileLatencyMs] = useState<number | null>(null);
  const [htmlOpen, setHtmlOpen] = useState(true);
  const [diffCollapsed, setDiffCollapsed] = useState(true);
  const [changedSections] = useState<string[]>([]);
  const [promptInspectorOpen, setPromptInspectorOpen] = useState(false);
  const [showVariantsModal, setShowVariantsModal] = useState(false);
  // 3-Pane Resizing Widths
  const [leftWidthPercent, setLeftWidthPercent] = useState(28);
  const [rightWidthPercent, setRightWidthPercent] = useState(28);
  const [isDraggingLeft, setIsDraggingLeft] = useState(false);
  const [isDraggingRight, setIsDraggingRight] = useState(false);
  const [zoom, setZoom] = useState(100);

  // Section Ordering
  const [sectionOrder, setSectionOrder] = useState<string[]>([
    "summary",
    "skills",
    "experience",
    "projects",
    "education",
  ]);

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
      text: "👋 **Welcome to the LaTeX & Typst Resume Studio!**\n\nI operate across your live document canvas. You can ask me to rewrite bullet points with quantifiable impact, sync data from your **Vault**, or switch typesetting engines.\n\n💡 *Tip: Highlight any text on the preview canvas to instantly quote and edit with AI.*",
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
    const start = Date.now();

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
        setCompileLatencyMs(null);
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
          setCompileLatencyMs(data.durationMs || Date.now() - start);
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
        setCompileLatencyMs(Date.now() - start);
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

  const compileSynctex = useCallback(async () => {
    await compilePreview("latex");
  }, [compilePreview]);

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

  // Resizing mouse handlers
  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      const totalWidth = window.innerWidth;
      if (isDraggingLeft) {
        const newLeftPercent = Math.min(Math.max((e.clientX / totalWidth) * 100, 20), 40);
        setLeftWidthPercent(newLeftPercent);
      } else if (isDraggingRight) {
        const newRightPercent = Math.min(Math.max(((totalWidth - e.clientX) / totalWidth) * 100, 20), 40);
        setRightWidthPercent(newRightPercent);
      }
    };

    const handleMouseUp = () => {
      setIsDraggingLeft(false);
      setIsDraggingRight(false);
    };

    if (isDraggingLeft || isDraggingRight) {
      window.addEventListener("mousemove", handleMouseMove);
      window.addEventListener("mouseup", handleMouseUp);
    }
    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
    };
  }, [isDraggingLeft, isDraggingRight]);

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

  const moveSection = (idx: number, direction: "up" | "down") => {
    const next = [...sectionOrder];
    const targetIdx = direction === "up" ? idx - 1 : idx + 1;
    if (targetIdx < 0 || targetIdx >= next.length) return;
    const temp = next[idx];
    next[idx] = next[targetIdx];
    next[targetIdx] = temp;
    setSectionOrder(next);
    success(`Moved ${temp} section ${direction}.`);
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

      {/* Studio Header: Global Actions, Engine Switcher & ATS Score */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--line)] bg-[var(--ink-card)]/80 px-4 py-2.5 backdrop-blur shrink-0">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="font-display text-[15px] font-bold tracking-tight text-[var(--paper)] flex items-center gap-2">
            <span className="grid h-7 w-7 place-items-center rounded-lg border border-[var(--chartreuse)]/30 bg-[var(--chartreuse)]/10">
              <FileText className="h-4 w-4 text-[var(--chartreuse)]" />
            </span>
            Resume & CV Studio
          </h1>

          {/* Resume vs CV Toggle Pill */}
          <div className="flex items-center rounded-xl border border-[var(--line)] bg-black/40 p-0.5 shadow-inner">
            <button
              onClick={() => handleToggleDocKind("resume")}
              className={cn(
                "flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition-all cursor-pointer",
                docKind === "resume"
                  ? "bg-[var(--chartreuse)] text-neutral-950 shadow-sm"
                  : "text-dim hover:text-[var(--paper)]"
              )}
            >
              <FileText className="h-3 w-3" />
              <span>Resume</span>
            </button>
            <button
              onClick={() => handleToggleDocKind("cv")}
              className={cn(
                "flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition-all cursor-pointer",
                docKind === "cv"
                  ? "bg-[var(--chartreuse)] text-neutral-950 shadow-sm"
                  : "text-dim hover:text-[var(--paper)]"
              )}
            >
              <Layers className="h-3 w-3" />
              <span>CV</span>
            </button>
          </div>

          {/* Engine Switcher */}
          <div className="flex items-center rounded-xl border border-[var(--line)] bg-black/40 p-0.5 shadow-inner">
            <button
              onClick={() => {
                setEngine("typst");
                void compilePreview("typst");
              }}
              className={cn(
                "flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition-all cursor-pointer",
                engine === "typst"
                  ? "bg-sky-500 text-neutral-950 font-bold shadow-sm"
                  : "text-dim hover:text-[var(--paper)]"
              )}
              title="Instant <30ms Typst Typesetting Engine"
            >
              <Zap className="h-3 w-3" />
              <span>Typst (Fast)</span>
            </button>
            <button
              onClick={() => {
                setEngine("latex");
                void compilePreview("latex");
              }}
              className={cn(
                "flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition-all cursor-pointer",
                engine === "latex"
                  ? "bg-emerald-500 text-neutral-950 font-bold shadow-sm"
                  : "text-dim hover:text-[var(--paper)]"
              )}
              title="Full LaTeX TeX Live Compiler"
            >
              <FileCode className="h-3 w-3" />
              <span>LaTeX (TeX)</span>
            </button>
          </div>

          {atsReport && (
            <div className="flex items-center gap-1.5 rounded-full border border-[var(--chartreuse)]/30 bg-[var(--chartreuse)]/10 px-2.5 py-1 text-[11px] font-bold tracking-tight text-[var(--chartreuse)] shadow-sm">
              <span className="h-1.5 w-1.5 rounded-full bg-[var(--chartreuse)] animate-pulse" aria-hidden />
              <Award className="h-3 w-3" /> ATS {atsReport.score}/100
            </div>
          )}
        </div>

        {/* Action Controls & Zoom Toolbar */}
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            size="sm"
            variant="outline"
            onClick={() => setShowVariantsModal(true)}
            className="border-[var(--line)] bg-white/[0.04] hover:bg-white/[0.06]"
            title="Manage Master Resume Archetypes & Funnels"
          >
            <Layers className="h-3.5 w-3.5 text-[var(--chartreuse)]" />
            <span>Archetypes</span>
          </Button>

          {history.length > 0 && (
            <Button size="sm" variant="outline" onClick={undoLast} title="Undo last change" className="border-[var(--line)] bg-white/[0.04]">
              <Undo2 className="h-3.5 w-3.5" /> Undo
            </Button>
          )}
          <div className="flex items-center gap-1 rounded-xl border border-[var(--line)] bg-black/40 px-1.5 py-1 shadow-inner">
            <button
              onClick={() => setZoom((z) => Math.max(z - 10, 50))}
              className="grid h-6 w-6 place-items-center rounded-md text-dim hover:text-[var(--paper)] hover:bg-white/[0.06] transition-colors"
              title="Zoom Out"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <span className="font-mono text-[11px] font-semibold tabular-nums text-[var(--paper)] min-w-[36px] text-center">
              {zoom}%
            </span>
            <button
              onClick={() => setZoom((z) => Math.min(z + 10, 150))}
              className="grid h-6 w-6 place-items-center rounded-md text-dim hover:text-[var(--paper)] hover:bg-white/[0.06] transition-colors"
              title="Zoom In"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
            <button
              onClick={() => setZoom(100)}
              className="grid h-6 w-6 place-items-center rounded-md text-dim hover:text-[var(--paper)] hover:bg-white/[0.06] transition-colors"
              title="Reset Zoom (100%)"
            >
              <RotateCcw className="h-3 w-3" />
            </button>
          </div>

          <Button size="sm" variant="outline" onClick={copyMarkdown} title="Copy Markdown" className="border-[var(--line)] bg-white/[0.04]">
            {copied ? <Check className="h-3.5 w-3.5 text-[var(--chartreuse)]" /> : <Copy className="h-3.5 w-3.5" />}
            <span className="hidden sm:inline">{copied ? "Copied" : "Copy MD"}</span>
          </Button>

          <Button size="sm" onClick={downloadPdf} loading={compilingPdf} className="shadow-[var(--glow)]">
            <Download className="h-3.5 w-3.5" /> Export PDF
          </Button>

          <ResumeCompileControls
            pdfState={pdfState}
            diffCollapsed={diffCollapsed}
            changedSections={changedSections}
            onCompilePreview={compilePreview}
            onCompileSynctex={compileSynctex}
            onToggleDiff={() => setDiffCollapsed((v) => !v)}
            onPinBaseline={() => success("Baseline pinned.")}
          />
        </div>
      </div>

      {/* Main 3-Pane Resizable Workbench Canvas */}
      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-auto rounded-2xl border border-[var(--line)] bg-[var(--ink)] shadow-[0_12px_40px_rgba(0,0,0,0.22)] lg:flex-row lg:overflow-hidden">
        {/* PANE 1 (LEFT): AI Resume Copilot with Prompt Inspector */}
        <div
          style={{ "--pane-width": String(leftWidthPercent) + "%" } as React.CSSProperties}
          className="flex h-[420px] min-h-0 min-w-0 w-full flex-col border-r border-[var(--line)] bg-[var(--ink-card)]/90 backdrop-blur-xl shrink-0 shadow-[4px_0_20px_rgba(0,0,0,0.12)] lg:h-full lg:w-[var(--pane-width)] lg:min-w-[300px]"
        >
          {/* Copilot Header */}
          <div className="flex items-center justify-between border-b border-[var(--line)] bg-[var(--ink-soft)]/60 px-4 py-3">
            <div className="flex items-center gap-2">
              <div className="relative grid h-7 w-7 place-items-center rounded-lg border border-[var(--chartreuse)]/40 bg-[var(--chartreuse)]/10">
                <Bot className="h-3.5 w-3.5 text-[var(--chartreuse)]" />
                <span className="absolute -right-0.5 -top-0.5 h-1.5 w-1.5 animate-pulse rounded-full bg-[var(--chartreuse)]" />
              </div>
              <div>
                <p className="font-display text-xs font-bold text-[var(--paper)]">AI Resume Copilot</p>
                <p className="text-[10px] text-dim flex items-center gap-1">
                  <Archive className="h-2.5 w-2.5 text-[var(--chartreuse)]" /> Vault RAG connected
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setPromptInspectorOpen(!promptInspectorOpen)}
                className={cn(
                  "p-1.5 rounded-lg border text-xs transition-colors",
                  promptInspectorOpen
                    ? "border-[var(--chartreuse)] bg-[var(--chartreuse)]/15 text-[var(--chartreuse)]"
                    : "border-[var(--line)] text-dim hover:text-[var(--paper)] hover:bg-white/[0.04]"
                )}
                title="Toggle Live Prompt Inspector"
              >
                <Code2 className="h-3.5 w-3.5" />
              </button>
              {copilotBusy && (
                <span className="flex items-center gap-1.5 text-[10px] text-[var(--chartreuse)] font-mono animate-pulse">
                  <Sparkles className="h-3 w-3" /> Optimizing…
                </span>
              )}
            </div>
          </div>

          {/* Real-time Prompt Inspector Panel */}
          {promptInspectorOpen && (
            <div className="border-b border-[var(--line)] bg-black/60 p-3 text-[11px] font-mono text-dim space-y-1.5 max-h-48 overflow-y-auto">
              <div className="flex items-center justify-between text-[var(--chartreuse)]">
                <span className="font-bold flex items-center gap-1"><Cpu className="h-3 w-3" /> Prompt Inspector</span>
                <span>temp: 0.2 | top_p: 0.95</span>
              </div>
              <p className="text-white/80">System: Act as an elite career strategist and ATS optimization compiler.</p>
              <p className="text-white/60">Template: {selectedTemplate} | Mode: {docKind}</p>
              <p className="text-white/40 truncate">Active Context: {resume.experience?.length || 0} roles, {resume.skills?.length || 0} skills</p>
            </div>
          )}

          {/* Quick Prompts Chips */}
          <div className="flex gap-1.5 overflow-x-auto border-b border-[var(--line)] p-2.5 bg-black/20 no-scrollbar">
            {QUICK_PROMPTS.map((qp, idx) => (
              <button
                key={idx}
                disabled={copilotBusy}
                onClick={() => handleSendMessage(qp.prompt)}
                className="shrink-0 rounded-full border border-[var(--line)] bg-white/[0.03] px-3 py-1 text-[10px] font-semibold tracking-tight text-[var(--paper)] transition-all hover:border-[var(--chartreuse)]/40 hover:bg-[var(--chartreuse)]/10 hover:text-[var(--chartreuse)] active:scale-[0.98] disabled:opacity-50 cursor-pointer shadow-sm"
              >
                {qp.label}
              </button>
            ))}
          </div>

          {/* Chat Messages */}
          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            {chatMessages.map((msg) => {
              const isAssistant = msg.sender === "assistant";
              return (
                <div
                  key={msg.id}
                  className={cn("flex flex-col space-y-1", isAssistant ? "items-start" : "items-end")}
                >
                  <div
                    className={cn(
                      "max-w-[92%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed shadow-sm",
                      isAssistant
                        ? "border border-[var(--line)] bg-white/[0.04] text-[var(--paper)] backdrop-blur"
                        : "bg-[var(--chartreuse)] text-neutral-950 font-medium shadow-[0_4px_16px_rgba(185,237,87,0.22)]"
                    )}
                  >
                    <div className="whitespace-pre-wrap">{msg.text}</div>

                    {msg.actionSummary && (
                      <div className="mt-2.5 flex items-center gap-1.5 rounded-xl border border-[var(--chartreuse)]/25 bg-[var(--chartreuse)]/10 px-2.5 py-1 font-mono text-[10px] font-semibold text-[var(--chartreuse)]">
                        <Check className="h-3 w-3" /> {msg.actionSummary}
                      </div>
                    )}
                  </div>
                  <span className="text-[10px] font-medium tracking-tight text-dim/70 px-1">{msg.timestamp}</span>
                </div>
              );
            })}
            <div ref={messagesEndRef} />
          </div>

          {/* Chat Input Bar */}
          <div className="border-t border-[var(--line)] p-3 bg-[var(--ink-soft)]/50 backdrop-blur">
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
                value={chatInput}
                disabled={copilotBusy}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder="Ask AI Copilot to rewrite, enhance metrics, or optimize..."
                className="flex-1 rounded-xl border border-[var(--line)] bg-white/[0.04] px-3.5 py-2 text-xs text-[var(--paper)] outline-none transition-all placeholder:text-dim focus:border-[var(--chartreuse)]/50 focus:bg-white/[0.06]"
              />
              <Button type="submit" size="sm" disabled={!chatInput.trim() || copilotBusy} loading={copilotBusy} className="shadow-[var(--glow)]">
                <Send className="h-3.5 w-3.5" />
              </Button>
            </form>
          </div>
        </div>

        {/* RESIZE DRAG HANDLE 1 */}
        <div
          onMouseDown={() => setIsDraggingLeft(true)}
          className={cn(
            "hidden lg:flex w-1.5 bg-[var(--line)] hover:bg-[var(--chartreuse)]/40 transition-colors cursor-col-resize items-center justify-center shrink-0 select-none",
            isDraggingLeft && "bg-[var(--chartreuse)]/60"
          )}
        >
          <GripVertical className="h-3 w-3 text-dim opacity-40 group-hover:opacity-80" />
        </div>

        {/* PANE 2 (MIDDLE): Live Document Typesetting Canvas with Dual-Engine Preview */}
        <div
          ref={previewContainerRef}
          onMouseUp={handlePreviewMouseUp}
          className="relative flex min-h-[420px] min-w-0 w-full flex-1 flex-col items-center gap-5 overflow-auto bg-[var(--ink-deep)] p-6 select-text lg:min-h-0 lg:min-w-[420px] lg:w-auto"
          style={{
            backgroundImage:
              "radial-gradient(800px 500px at 50% -10%, color-mix(in srgb, var(--chartreuse) 4%, transparent), transparent 60%), radial-gradient(700px 400px at 100% 100%, color-mix(in srgb, var(--sky) 3%, transparent), transparent 55%)",
          }}
        >
          {compileLatencyMs !== null && (
            <div className="absolute top-3 left-4 flex items-center gap-2 rounded-full border border-line bg-black/60 px-3 py-1 text-[10px] font-mono text-dim backdrop-blur">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
              <span>{engine.toUpperCase()} compiled in {compileLatencyMs}ms</span>
            </div>
          )}

          {dataReady && !hasResumeContent(resume) && (
            <div className="w-full max-w-xl rounded-2xl border border-dashed border-[var(--line)] bg-white/[0.02] p-6 text-center">
              <FileText className="mx-auto h-7 w-7 text-dim" />
              <h3 className="mt-3 text-sm font-semibold text-[var(--paper)]">Your profile is empty</h3>
              <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-dim">
                Resume Studio never fills in placeholder jobs or metrics. Add your real details in the Profile Vault or import an existing resume to start tailoring.
              </p>
              <a
                href="/vault"
                className="mt-4 inline-flex items-center gap-1.5 rounded-lg border border-[var(--chartreuse)]/40 bg-[var(--chartreuse)]/10 px-3 py-1.5 text-xs font-semibold text-[var(--chartreuse)] transition-colors hover:bg-[var(--chartreuse)]/20"
              >
                Open Profile Vault
              </a>
            </div>
          )}

          {typstNotice && engine === "typst" && (
            <div className="w-full max-w-xl rounded-xl border border-amber-300/40 bg-amber-500/10 px-4 py-2.5 text-xs text-[var(--amber)]">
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
            isDragging={isDraggingLeft || isDraggingRight}
            htmlOpen={htmlOpen}
            onToggle={() => setHtmlOpen((v) => !v)}
            pdfUrl={pdfUrl}
            pdfState={pdfState}
          />
        </div>

        {/* RESIZE DRAG HANDLE 2 */}
        <div
          onMouseDown={() => setIsDraggingRight(true)}
          className={cn(
            "hidden lg:flex w-1.5 bg-[var(--line)] hover:bg-[var(--chartreuse)]/40 transition-colors cursor-col-resize items-center justify-center shrink-0 select-none",
            isDraggingRight && "bg-[var(--chartreuse)]/60"
          )}
        >
          <GripVertical className="h-3 w-3 text-dim opacity-40 group-hover:opacity-80" />
        </div>

        {/* PANE 3 (RIGHT): ATS Diagnostic Tree, Template Switcher & Section Reordering */}
        <div
          style={{ "--pane-width": String(rightWidthPercent) + "%" } as React.CSSProperties}
          className="flex h-[420px] min-h-0 min-w-0 w-full flex-col border-l border-[var(--line)] bg-[var(--ink-card)]/95 backdrop-blur-xl p-4 overflow-y-auto space-y-6 shrink-0 shadow-[-12px_0_32px_rgba(0,0,0,0.2)] lg:h-full lg:w-[var(--pane-width)] lg:min-w-[300px]"
        >
          <div className="flex items-center justify-between border-b border-[var(--line)] pb-3.5">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--paper)] flex items-center gap-2">
              <span className="grid h-6 w-6 place-items-center rounded-lg bg-[var(--chartreuse)]/12 ring-1 ring-[var(--chartreuse)]/20">
                <SlidersHorizontal className="h-3.5 w-3.5 text-[var(--chartreuse)]" />
              </span>
              Studio Diagnostics & Controls
            </h3>
          </div>

          {/* ATS Diagnostic Tree */}
          {atsReport && (
            <div className="rounded-xl border border-[var(--line)] bg-black/30 p-3 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold text-[var(--paper)] flex items-center gap-1.5">
                  <ShieldCheck className="h-3.5 w-3.5 text-[var(--chartreuse)]" /> ATS Parser Score
                </span>
                <span className="text-xs font-mono font-extrabold text-[var(--chartreuse)]">
                  {atsReport.score}/100
                </span>
              </div>
              <div className="h-1.5 w-full bg-white/10 rounded-full overflow-hidden">
                <div
                  className="h-full bg-[var(--chartreuse)] transition-all duration-500"
                  style={{ width: `${atsReport.score}%` }}
                />
              </div>
              <div className="text-[10px] text-dim space-y-1 pt-1">
                {atsReport.checks
                  .filter((check) => check.weight > 0)
                  .map((check) => (
                    <div key={check.id} className="flex items-center justify-between gap-2">
                      <span className="truncate">{check.label}</span>
                      <span
                        className={cn(
                          "shrink-0 font-mono",
                          check.ok ? "text-emerald-400" : "text-amber-400"
                        )}
                      >
                        {check.ok ? "Pass" : "Needs work"}
                      </span>
                    </div>
                  ))}
                <div className="flex items-center justify-between pt-0.5 border-t border-[var(--line)]/60">
                  <span>Estimated Print Pages</span>
                  <span className="text-[var(--paper)] font-mono">{atsReport.estimatedPages} Page</span>
                </div>
              </div>
            </div>
          )}

          {/* Section Reordering & Layout Structure */}
          <div className="space-y-2">
            <label className="text-[10px] font-semibold uppercase tracking-[0.14em] text-dim flex items-center gap-1.5">
              <Layers className="h-3 w-3 text-[var(--chartreuse)]" /> Section Hierarchy & Order
            </label>
            <div className="space-y-1.5">
              {sectionOrder.map((sec, idx) => (
                <div
                  key={sec}
                  className="flex items-center justify-between rounded-lg border border-[var(--line)] bg-white/[0.02] px-3 py-1.5 text-xs text-[var(--paper)]"
                >
                  <span className="capitalize font-medium">{sec}</span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => moveSection(idx, "up")}
                      className="p-1 rounded hover:bg-white/10 text-dim hover:text-white disabled:opacity-20 cursor-pointer"
                    >
                      <ChevronUp className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === sectionOrder.length - 1}
                      onClick={() => moveSection(idx, "down")}
                      className="p-1 rounded hover:bg-white/10 text-dim hover:text-white disabled:opacity-20 cursor-pointer"
                    >
                      <ChevronDown className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Target Job Tailoring */}
          <div className="space-y-2">
            <label className="text-[10px] font-semibold uppercase tracking-[0.14em] text-dim">
              Tailor for Target Job
            </label>
            <Select
              value={selectedJobId}
              onChange={(v) => setSelectedJobId(v)}
              options={[
                { value: "", label: "General Profile (No specific job)" },
                ...applications.map((app) => ({ value: app.id, label: `${app.company} — ${app.title}` })),
              ]}
              placeholder="Select job…"
              ariaLabel="Tailor for Target Job"
              className="w-full"
            />
            {selectedJob && (
              <Button
                size="sm"
                variant="outline"
                onClick={attachToJob}
                className="w-full justify-center border-[var(--chartreuse)]/30 text-[var(--chartreuse)] hover:bg-[var(--chartreuse)]/10"
              >
                <Save className="h-3.5 w-3.5" /> Attach to Job
              </Button>
            )}
          </div>

          {/* Template Switcher */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <label className="text-[10px] font-semibold uppercase tracking-[0.14em] text-dim">
                {docKind === "cv" ? "CV Formats" : "ATS Resume Formats"} ({filteredTemplates.length})
              </label>
              <span className="rounded-full border border-[var(--chartreuse)]/20 bg-[var(--chartreuse)]/10 px-2 py-0.5 text-[10px] font-mono font-semibold tracking-tight text-[var(--chartreuse)] uppercase">
                {docKind} Mode
              </span>
            </div>
            <div className="grid grid-cols-1 gap-2.5">
              {filteredTemplates.map((tmpl) => {
                const isSelected = selectedTemplate === tmpl.id;
                return (
                  <div
                    key={tmpl.id}
                    onClick={() => handleTemplateChange(tmpl.id)}
                    className={cn(
                      "rounded-xl border p-3 cursor-pointer transition-all space-y-2 group",
                      isSelected
                        ? "border-[var(--chartreuse)] bg-[var(--chartreuse)]/10 shadow-[0_8px_24px_rgba(185,237,87,0.12)] ring-1 ring-[var(--chartreuse)]/20"
                        : "border-[var(--line)] bg-black/20 hover:border-white/15 hover:bg-white/[0.03]"
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold tracking-tight text-[var(--paper)] group-hover:text-[var(--chartreuse)] transition-colors">
                        {tmpl.name}
                      </span>
                      <span className="shrink-0 text-[9px] font-mono font-semibold tracking-wide text-dim bg-white/[0.04] px-2 py-0.5 rounded-full border border-[var(--line)]">
                        {tmpl.recommendedFor[0] || tmpl.fontFamily}
                      </span>
                    </div>

                    <p className="text-[10px] text-dim leading-relaxed">{tmpl.description}</p>
                    <p className="text-[9px] font-mono text-dim/80">{tmpl.fontFamily}</p>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Actions */}
          <div className="pt-3 border-t border-[var(--line)] space-y-2.5">
            <Button size="sm" variant="outline" className="w-full justify-center border-[var(--line)] bg-white/[0.04] hover:bg-white/[0.06]" onClick={syncToProfile}>
              <Save className="h-3.5 w-3.5" /> Sync with Main Profile
            </Button>
            <Button size="sm" className="w-full justify-center shadow-[var(--glow)]" onClick={downloadPdf} loading={compilingPdf}>
              <Download className="h-3.5 w-3.5" /> Export {engine === "typst" ? "Typst" : "LaTeX"} PDF
            </Button>
          </div>
        </div>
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
