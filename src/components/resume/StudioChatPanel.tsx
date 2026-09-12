"use client";

import type { Ref } from "react";
import { Bot, Send, Check, Archive, Code2, Cpu } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/Button";
import ChatComposer from "@/components/resume/ChatComposer";
import { useVaultStatus } from "@/hooks/useVaultStatus";
import { renderMiniMarkdown } from "@/lib/md";
import type { ResumeDocKind } from "@/types";

export interface ChatMessage {
  id: string;
  sender: "user" | "assistant";
  text: string;
  actionSummary?: string;
  sources?: { docName: string; text: string }[];
  timestamp: string;
}

const QUICK_PROMPTS = [
  { label: "ATS keyword polish", prompt: "Analyze this resume against modern ATS algorithms and optimize keyword density without keyword stuffing." },
  { label: "Quantify achievements", prompt: "Rewrite work experience bullets using the Google XYZ formula (Accomplished [X], measured by [Y], by doing [Z])." },
  { label: "Cut to exact 1-page", prompt: "Tighten spacing and condense bullet points so this resume fits perfectly on a single page." },
  { label: "Ingest vault evidence", prompt: "Scan my Profile Vault and pull in verified technical project metrics and production achievements." },
  { label: "DACH CV style", prompt: "Format this into a German Tabellarischer Lebenslauf structure." },
];

interface StudioChatPanelProps {
  messages: ChatMessage[];
  input: string;
  onInputChange: (v: string) => void;
  busy: boolean;
  onSendMessage: (prompt?: string) => void;
  docKind: ResumeDocKind;
  selectedTemplate: string;
  bufferLength: number;
  targetJob: { company: string; title: string } | null | undefined;
  inspectorOpen: boolean;
  onToggleInspector: () => void;
  inputRef: Ref<HTMLTextAreaElement>;
  logRef: Ref<HTMLDivElement>;
}

export default function StudioChatPanel({
  messages,
  input,
  onInputChange,
  busy,
  onSendMessage,
  docKind,
  selectedTemplate,
  bufferLength,
  targetJob,
  inspectorOpen,
  onToggleInspector,
  inputRef,
  logRef,
}: StudioChatPanelProps) {
  const vault = useVaultStatus();

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center justify-between border-b border-[var(--line)] bg-[var(--ink-soft)]/60 px-3 py-2">
        <div className="flex items-center gap-2">
          <div className="grid h-6 w-6 place-items-center rounded-md bg-[var(--chartreuse)]/10 text-[var(--chartreuse)]">
            <Bot className="h-3.5 w-3.5" />
          </div>
          <div>
            <p className="text-xs font-bold leading-tight">LaTeX Copilot</p>
            <a
              href="/vault"
              title="Open Profile Vault"
              className="text-[10px] text-dim flex items-center gap-1 hover:text-[var(--paper)]"
            >
              <Archive className="h-2.5 w-2.5 text-[var(--chartreuse)]" />{" "}
              {vault.state === "loading"
                ? "Checking vault…"
                : vault.state === "ready"
                  ? `Vault RAG · ${vault.docs} doc${vault.docs === 1 ? "" : "s"}`
                  : vault.state === "empty"
                    ? "Vault empty — add evidence"
                    : "Vault unavailable"}
            </a>
          </div>
        </div>
        <button
          type="button"
          onClick={onToggleInspector}
          aria-label="Toggle Context Inspector"
          title="Toggle Context Inspector"
          className="grid h-6 w-6 place-items-center rounded border border-[var(--line)] text-dim hover:text-[var(--paper)]"
        >
          <Code2 className="h-3 w-3" />
        </button>
      </div>

      {inspectorOpen && (
        <div className="border-b border-[var(--line)] bg-[var(--ink-soft)] p-2.5 text-[10px] font-mono text-dim space-y-1">
          <p className="text-[var(--chartreuse)] font-bold flex items-center gap-1">
            <Cpu className="h-2.5 w-2.5" /> Context Inspector
          </p>
          <p>Mode: {docKind.toUpperCase()} | Template: {selectedTemplate}</p>
          <p>Buffer size: {bufferLength} characters</p>
          {targetJob && <p>Target: {targetJob.company} — {targetJob.title}</p>}
        </div>
      )}

      {/* Quick Prompts */}
      <div className="flex gap-1.5 overflow-x-auto border-b border-[var(--line)] bg-[var(--ink-soft)]/40 p-2 no-scrollbar">
        {QUICK_PROMPTS.map((qp, idx) => (
          <button
            key={idx}
            type="button"
            disabled={busy}
            onClick={() => onSendMessage(qp.prompt)}
            className="shrink-0 rounded-full border border-[var(--line)] bg-white/[0.03] px-2.5 py-0.5 text-[10px] font-semibold text-[var(--paper)] hover:border-[var(--chartreuse)]/40 hover:bg-[var(--chartreuse)]/10 hover:text-[var(--chartreuse)] disabled:opacity-50"
          >
            {qp.label}
          </button>
        ))}
      </div>

      {/* Chat Log */}
      <div role="log" aria-label="Copilot conversation" className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        {messages.map((msg) => {
          const isAssistant = msg.sender === "assistant";
          return (
            <div key={msg.id} className={cn("flex flex-col space-y-1", isAssistant ? "items-start" : "items-end")}>
              <div
                className={cn(
                  "max-w-[92%] rounded-2xl px-3 py-2 text-xs leading-relaxed",
                  isAssistant
                    ? "border border-[var(--line)] bg-white/[0.04] text-[var(--paper)]"
                    : "bg-[var(--chartreuse)] text-neutral-950 font-medium"
                )}
              >
                {isAssistant ? (
                  <div
                    className="[&>p]:mb-1.5 [&>p:last-child]:mb-0 [&>ul]:mb-1.5 [&>ul]:list-disc [&>ul]:pl-4 [&_code]:rounded [&_code]:bg-black/30 [&_code]:px-1 [&_code]:font-mono [&_a]:text-[var(--chartreuse)] [&_a]:underline"
                    dangerouslySetInnerHTML={{ __html: renderMiniMarkdown(msg.text) }}
                  />
                ) : (
                  <div className="whitespace-pre-wrap">{msg.text}</div>
                )}
                {isAssistant && msg.sources && msg.sources.length > 0 && (
                  <details className="mt-2 text-[10px]">
                    <summary className="cursor-pointer font-semibold text-[var(--chartreuse)]">
                      Evidence ({msg.sources.length} vault passage{msg.sources.length === 1 ? "" : "s"})
                    </summary>
                    <ul className="mt-1 space-y-1">
                      {msg.sources.map((s, i) => (
                        <li key={i} className="rounded-lg border border-[var(--line)] bg-black/20 px-2 py-1">
                          <p className="font-mono font-bold text-[var(--paper)]">{s.docName}</p>
                          <p className="mt-0.5 leading-relaxed text-dim">{s.text}</p>
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
                {msg.actionSummary && (
                  <div className="mt-2 flex items-center gap-1 rounded-lg border border-[var(--chartreuse)]/25 bg-[var(--chartreuse)]/10 px-2 py-0.5 font-mono text-[10px] font-semibold text-[var(--chartreuse)]">
                    <Check className="h-3 w-3" /> {msg.actionSummary}
                  </div>
                )}
              </div>
              <span className="text-[9px] font-medium text-dim/70 px-1">{msg.timestamp}</span>
            </div>
          );
        })}
        <div ref={logRef} />
      </div>

      {/* Chat Input */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void onSendMessage();
        }}
        className="flex items-center gap-1.5 border-t border-[var(--line)] bg-[var(--ink-soft)]/50 p-2"
      >
        <ChatComposer
          inputRef={inputRef}
          value={input}
          disabled={busy}
          onChange={onInputChange}
          onSend={() => void onSendMessage()}
        />
        <Button type="submit" size="sm" disabled={!input.trim() || busy} loading={busy} className="h-8 px-2.5">
          <Send className="h-3.5 w-3.5" />
        </Button>
      </form>
    </div>
  );
}
