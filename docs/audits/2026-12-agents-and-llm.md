# Agents and LLM backend audit

> Audit of 2026-12-18. Static read of the code by Antigravity (Gemini Helium, xhigh); Claude re-checked the claims marked **verified** against the code. Unmarked findings are unverified: confirm each in the fixing PR with a failing test first. Nothing was executed.
> **Verified:** the assistant tool list omits company_intel and salary_intel (sanitize.ts:270); /api/agent/resume trusts the request body with no server-side approval check; providers.ts defines id ollama twice; the PII node never uses sanitizedContent.

## 1. What It Is and How It Is Wired

All agents are user-triggered via Next.js POST routes; no cron or scheduler triggers them automatically (`src/app/api/memory/consolidate/route.ts:8`).

```mermaid
flowchart LR
  UI["Client / API Routes"] --> AST["/api/assistant"]
  UI --> MA["/api/agent/multi-apply"]
  UI --> RES["/api/agent/resume"]
  UI --> PP["/api/agent/partial-pipeline"]
  UI --> AA["/api/apply-agent"]
  UI --> ER["/api/agent/employer-review"]
  UI --> RA["/api/resume/agent + agent-loop + import"]
  UI --> GEN["/api/generate, tracker/explain, vault/assist"]

  AST --> ORCH["orchestrator.ts (route→executeTool→compose)"]
  MA & RES & PP --> GRAPH["multiAgentAppGraph.ts (11 nodes)"]
  AA --> APPLY["applyAgent.ts (5 nodes)"]
  ER --> EMP["employerSimulatorAgent.ts"]
  RA --> RESAG["resumeAgent.ts"]

  GRAPH --> CKPT[("SqliteCheckpointSaver\nagent_checkpoints")]
  GRAPH --> HIST[("agent_run_history")]
  ORCH & GRAPH & EMP --> TOOLS["multiAgentTools.ts"]
  GRAPH & APPLY --> EXEC["executeApply.ts → sidecar /apply"]
  TOOLS --> SCRAPE["sidecar /scrape + Wikipedia/Wikidata"]
  ORCH & GRAPH & APPLY & EMP & RESAG & GEN --> LLM["client.ts / stream.ts → router.ts"]
  LLM --> USAGE[("usage_log")]
```

**Agents / Nodes (purpose | inputs→outputs | tools | prompt)**
- `src/agents/orchestrator.ts` (`route`, `executeTool`, `compose`): chat assistant; `{message, history, profile}`→`{reply, steps, usedTools}`; tools: `pipeline_summary`, `search_jobs`, `search_vault`, `remember`, `access_email`, `company_intel`, `salary_intel`; `ORCHESTRATOR_TOOLS_PROMPT` (`src/lib/prompts/orchestratorPrompts.ts:1`) + inline `compose` prompt (`:370`). Well-formed, capped slices, but `company_intel`/`salary_intel` are blocked (below).
- `src/agents/multiAgentAppGraph.ts`: 11-node DAG — parallel fan-out (`companyIntel`, `regionalNorms`, `piiSanitizer`, `salaryIntel`) → `resumeCVTailor` → parallel (`letterTailor`, `interviewPrep`, `outreachEmail`) → `atsAudit` → `autoApplyExecution` (`interrupt()`) → `orchestratorGate`. Tools in `src/lib/agents/tools/multiAgentTools.ts` return grounded fallbacks and scrape DuckDuckGo/Wikipedia. Prompts are verbose (repeat `PRINCIPLES_BLOCK`, leak "ruthless judge" eval phrasing) and send oversized JSON blobs.
- `src/agents/applyAgent.ts`: `analyze`→`decide`→`prepare`→`execute`→`verify`; inline 3-sentence pitch prompt (`:131`); calls `executeApply`.
- `src/agents/resumeAgent.ts`: `runResumeAgent` (`draft`, `improve`, `tailor`, `ats`, `parse_pdf`) + `runResumeAgentLoop` (≤3 LaTeX patch cycles); `resumeAgentPrompts.ts`.
- `src/agents/employerSimulatorAgent.ts`: single `generateJSON` review + `executeCompanyIntelTool`; inline prompt (`:87`).
- `src/lib/agents/consolidator.ts`: manual `consolidateMemory` summarizes per-job episodic rows; inline prompt (`:138`).
- Route-level LLM calls: `/api/generate` (9 types via `src/lib/prompts/`), `/api/tracker/explain` (`match_analysis`), `/api/vault/assist` (inline `SYSTEM`, `:13`).

**State, Checkpointing, Memory & Providers**
- Only `multiAgentAppGraph.ts` uses `SqliteCheckpointSaver` (`src/lib/agents/checkpointer.ts:10`, backed by `agent_checkpoints`/`agent_checkpoint_writes`). `orchestrator.ts` and `applyAgent.ts` are stateless.
- Memory (`memory`, `memory_embeddings`, `agent_state`) persists via `src/lib/db/agent.ts`.
- `src/lib/llm/router.ts:212` `resolveChain` merges DB `llm_providers`, `envMap`, and legacy `llmSettings`. `callLLM` (`:308`) handles retries, 90s circuit breaker, and `usage_log`. `ProviderKind` is `"openai" | "anthropic" | "gemini"` (`src/lib/llm/providers.ts:1`).

## 2. What Works

- `src/app/api/apply-agent/route.ts:26` blocks `submit: true` server-side.
- `src/agents/multiAgentAppGraph.ts:520` pauses at `interrupt()` before `executeApply`.
- `src/agents/orchestrator.ts:248-255` gates `access_email` sends on `contactsRepo.list()`.
- `src/lib/agents/executeApply.ts:46-107` aborts after 90s and never fakes success offline.
- `src/lib/llm/router.ts:280-392` isolates key slots in circuit state and hops providers on 429/5xx/401/parse errors.

## 3. Broken / Unreliable / Dead

- **HIGH** `src/lib/llm/sanitize.ts:270` vs `src/agents/orchestrator.ts:120` & `src/lib/prompts/orchestratorPrompts.ts:18-19`: `ASSISTANT_TOOLS` omits `company_intel` and `salary_intel`, so LLM routing always returns `"I'm not sure how to do that yet."` (`:107`).
- **HIGH** `src/agents/multiAgentAppGraph.ts:180-241`: `piiSanitizerNode` discards `res.sanitizedContent`; downstream nodes still read raw `freshProfile`.
- **HIGH** `src/app/api/agent/resume/route.ts:15-19`: trusts `{approved, submit, editedPitch}` with no server-side acknowledgment check (`getApprovalDecision` in `src/lib/agents/approvalDecision.ts:13` is client-only), thread-to-`jobId` check, or interrupt verification.
- **HIGH** `src/agents/orchestrator.ts:240-310`: prompt-injection path — IMAP `read` marks unseen mail `\Seen` and returns raw sender/subject into `route()`, alongside `search_jobs`/`search_vault`/`company_intel`, with `access_email` `send` callable without HITL pause (limited only to known contacts).
- **MEDIUM** `src/agents/multiAgentAppGraph.ts:897`, `src/agents/applyAgent.ts:122,138`, `src/agents/employerSimulatorAgent.ts:95`: `runPartialPipeline` and `employerSimulator` pass raw `jobDescription` (skipping `sanitizeJobDescription`), `applyAgent` passes unsanitized `sharedContext`/JD-derived terms, and scraped web snippets in `multiAgentTools.ts:438-1858` enter prompts unsanitized.
- **MEDIUM** `src/lib/llm/providers.ts:19-28,166-175`: duplicate `id: "ollama"` shadows the second entry (losing `embeddings` capability).
- **MEDIUM** `src/lib/llm/stream.ts:37-46,132`: bypasses `CIRCUIT`, `loadAgentRoutesFromDb()`, and `usageRepo.log()`.
- **MEDIUM** `src/lib/llm/router.ts:253` & `src/app/api/llm/test/route.ts:39`: hardcode `"ollama"` instead of `!getProvider(...).needsKey`, dropping keyless `"custom"` or multi-slot Ollama.
- **MEDIUM** `src/lib/agents/tools/multiAgentTools.ts:1026,1167`: `letterTailor` and `interviewPrep` call `researchCompany` directly, bypassing `companyIntelCache`.
- **MEDIUM** `src/app/api/generate/route.ts:98-99`: drops real `providerId`/`model` from `LLMResult`, logging `"configured"`/`"default"`.
- **MEDIUM** `src/agents/resumeAgent.ts:246`: `parse_pdf` embeds `resumeSystemPrompt()` inside the user prompt as well as `system`.
- **LOW** Dead/hollow code (zero prod callers): `trackNodeUsage` (`router.ts:32`), `recordPerFieldHallucination` (`evaluation.ts:256`), `recordCareerOutcome` (`episodicMemory.ts:64`), `callLocalOllama` (`providers/localOllama.ts:60`), `pruneThread` (`checkpointer.ts:25`), `companyIntelPrompt`, `buildOrchestratorUserPrompt`. `api/usage/route.ts:79-88` returns permanently empty `nodeBreakdowns`/`perFieldHallucinations`.
- **LOW** `src/lib/db/agent.ts:376,397`: `r.ats_score ? ... : undefined` turns score `0` into `undefined`. `src/lib/llm/costs.ts:16-19`: keyed by slot `provider.id` instead of `providerId` and missing 4 providers. `src/lib/agents/tools/multiAgentTools.ts:506`: prompt says 11 regions vs 24 in `REGIONS` (`:392`). `tracker/explain/route.ts:88` & `vault/assist/route.ts:58` inject vault hits twice. `src/app/api/agent/health/route.ts:3` skips `agentClient.ts`.

## 4. Gaps Against Best Practice

- **Prompt/skill registry**: prompts are scattered across `src/lib/prompts/`, 7 huge literals in `multiAgentTools.ts`, and 5 other files; `GEN_BUDGETS` (`src/lib/llm/context.ts:6`) lacks entries for 10+ agent keys (`atsAudit`, `salaryIntel`, `consolidator`, `employer-simulator`, `vault_assist`, `resume_patch`).
- **Observability**: `usage_log` lacks `thread_id`/`run_id` (`src/lib/db/migrations.ts:132-145`); `agent_run_history` only records `multiAgentAppGraph.ts` (`:643`), never logs thrown errors or `"interrupted"` status, and `/api/agent/run-history` has no UI caller.
- **Coding-agent CLI provider (`claude`/`codex`/`agy`/`opencode`)**: requires adding `"cli"` to `ProviderKind` (`providers.ts:1`), a `needsKey: false` config entry, `case "cli"` in `callProvider` (`client.ts:205`) using `spawn`/`execFile` (never shell `exec`), plus `stream.ts`/`costs.ts` support. Security requirements: strict binary allowlist (absolute path), fixed argv flags (prompt via stdin), empty/read-only cwd with tools disabled, stripped env, hard timeout with process-group kill, stdout/stderr byte cap, redacted errors.

## 5. Recommended Fixes (One PR Each)

1. Add `company_intel` and `salary_intel` to `ASSISTANT_TOOLS` (`src/lib/llm/sanitize.ts:270`).
2. Enforce server-side approval checks in `/api/agent/resume/route.ts` (ack flag, `jobId` match, paused-checkpoint verification) and pause `access_email` `send` behind HITL confirmation.
3. Pass `res.sanitizedContent` downstream in `piiSanitizerNode` (`multiAgentAppGraph.ts:180`).
4. Run `sanitizeJobDescription` in `runPartialPipeline`, `applyAgent`, and `employerSimulator`, and wrap web/IMAP/vault text in untrusted-data delimiters.
5. Dedupe `id: "ollama"` in `providers.ts` and replace `"ollama"` checks with `!getProvider(...).needsKey`; key `costs.ts` on `providerId`.
6. Wire `stream.ts` to `CIRCUIT`, `loadAgentRoutesFromDb()`, and `usageRepo.log()`; return real `providerId`/`model` from `/api/generate`.
7. Route `letterTailor`/`interviewPrep` through `companyIntelCache` and remove duplicate `resumeSystemPrompt()` / double vault blocks.
8. Add `thread_id` to `usage_log`, log all agents (plus errors/`interrupted`) to `agent_run_history`, and remove or wire dead telemetry (`trackNodeUsage`, `recordPerFieldHallucination`, `recordCareerOutcome`, `callLocalOllama`).
9. Extract inline prompts into a single versioned registry with `GEN_BUDGETS` coverage and strip eval-harness phrasing.
10. Add `ProviderKind: "cli"` behind the sandboxed `execFile` contract above if CLI-backed inference is desired.

*Unverified (read-only static audit): runtime behavior, live SQLite contents (`data/`), sidecar `/apply` & `/scrape` internals in `scrapling-agent/server.py`, and test suite execution.*
