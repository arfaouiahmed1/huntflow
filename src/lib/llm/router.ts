import {
  getProvider,
  LLM_PROVIDERS,
  LLMProvider,
  LLMSettings,
  llmSettingsFrom,
  toLLMProvider,
  type AgentModelRoute,
  prioritizeProviderChain,
} from "./providers";
import { LLMError, callProviderDetailed, extractJson, LLMResult } from "./client";
import { callCliProvider } from "./cli";
import { createHash } from "node:crypto";
import { llmCacheRepo, settingsRepo, usageRepo } from "@/lib/db";
import { isBackground } from "./background";
import { budgetStatus, withinBudget } from "./budget";
import { budgetFor } from "./context";
import { estimateCost } from "./costs";
import { countTokens, countTokensOf } from "./tokens";

export interface NodeCostBreakdown {
  nodeName: string;
  promptTokens: number;
  completionTokens: number;
  costEst: number;
  latencyMs: number;
}

interface NodeUsageRecord extends NodeCostBreakdown {
  provider: string;
  ts: number;
}

const NODE_USAGE_WINDOW_MAX = 100;
const nodeUsageWindow: NodeUsageRecord[] = [];

export function trackNodeUsage(
  node: string,
  usage: { promptTokens: number; completionTokens: number; latencyMs: number; provider: string },
): void {
  const costEst = estimateCost(usage.provider, usage.promptTokens, usage.completionTokens) ?? 0;
  const record: NodeUsageRecord = {
    nodeName: node,
    promptTokens: usage.promptTokens,
    completionTokens: usage.completionTokens,
    costEst,
    latencyMs: usage.latencyMs,
    provider: usage.provider,
    ts: Date.now(),
  };
  nodeUsageWindow.push(record);
  if (nodeUsageWindow.length > NODE_USAGE_WINDOW_MAX) nodeUsageWindow.shift();
}

export function getNodeBreakdowns(): NodeCostBreakdown[] {
  return nodeUsageWindow.map((r) => ({
    nodeName: r.nodeName,
    promptTokens: r.promptTokens,
    completionTokens: r.completionTokens,
    costEst: r.costEst,
    latencyMs: r.latencyMs,
  }));
}

export function getNodeBreakdownsWithProvider(): Array<NodeCostBreakdown & { provider: string; ts: number }> {
  return nodeUsageWindow.map((r) => ({
    nodeName: r.nodeName,
    promptTokens: r.promptTokens,
    completionTokens: r.completionTokens,
    costEst: r.costEst,
    latencyMs: r.latencyMs,
    provider: r.provider,
    ts: r.ts,
  }));
}

export function getNodeCostStats(): {
  totalNodes: number;
  totalTokens: number;
  totalCost: number;
  avgLatencyMs: number;
  byNode: Record<string, { calls: number; tokens: number; cost: number; avgLatencyMs: number }>;
} {
  const totalNodes = nodeUsageWindow.length;
  let totalTokens = 0;
  let totalCost = 0;
  let totalLatency = 0;
  const byNode: Record<string, { calls: number; tokens: number; cost: number; avgLatencyMs: number }> = {};
  const latencySums: Record<string, number> = {};
  for (const r of nodeUsageWindow) {
    const tokens = r.promptTokens + r.completionTokens;
    totalTokens += tokens;
    totalCost += r.costEst;
    totalLatency += r.latencyMs;
    const cur = byNode[r.nodeName] ?? { calls: 0, tokens: 0, cost: 0, avgLatencyMs: 0 };
    cur.calls += 1;
    cur.tokens += tokens;
    cur.cost += r.costEst;
    byNode[r.nodeName] = cur;
    latencySums[r.nodeName] = (latencySums[r.nodeName] ?? 0) + r.latencyMs;
  }
  for (const node of Object.keys(byNode)) {
    const cur = byNode[node];
    cur.avgLatencyMs = Math.round((latencySums[node] ?? 0) / cur.calls);
  }
  return {
    totalNodes,
    totalTokens,
    totalCost,
    avgLatencyMs: totalNodes ? Math.round(totalLatency / totalNodes) : 0,
    byNode,
  };
}

export function clearNodeBreakdowns(): void {
  nodeUsageWindow.length = 0;
}


/* -------------------------------------------------------------------------- *
 *  LLM Router — multi-provider with classified retries, circuit breaking,
 *  capability filtering and a usage ledger.
 * -------------------------------------------------------------------------- */

export interface LLMRouterRequest {
  system: string;
  user: string;
  json?: boolean;
  maxOutput?: number;
  agent?: string;
  /** Reuse the answer to an identical request. For work that is re-run, never for chat. */
  cache?: boolean;
}

const CACHE_DAYS = 7;

interface CircuitState {
  failures: number;
  cooldownUntil: number;
}

const CIRCUIT: Record<string, CircuitState> = {};
const COOLDOWN_MS = 90_000; // one failed provider stays out for 90s
const MAX_FAILURES = 3;
const PER_PROVIDER_ATTEMPTS = 3; // free-tier 429s need extra retry + jitter

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

let _cachedChain: LLMProvider[] | null = null;
let _cachedChainAt = 0;
let _cachedAgentRoutes: AgentModelRoute[] | null = null;
let _cachedAgentRoutesAt = 0;

/** Reset process-local settings caches after the Settings API persists a change. */
export function invalidateLLMRouterCache() {
  _cachedChain = null;
  _cachedChainAt = 0;
  _cachedAgentRoutes = null;
  _cachedAgentRoutesAt = 0;
}

function storedProvider(provider: LLMProvider): LLMProvider {
  return {
    ...provider,
    // Old backups predate key slots. Preserve them by treating the entry id as
    // the provider id until the user edits the provider row.
    providerId: provider.providerId || provider.id,
  };
}

/** Persisted per-agent overrides from the settings table. */
export function loadAgentRoutesFromDb(): AgentModelRoute[] {
  const now = Date.now();
  if (_cachedAgentRoutes && now - _cachedAgentRoutesAt < 10_000) return _cachedAgentRoutes;
  try {
    const raw = settingsRepo.get("llm_agent_routes");
    const parsed = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    _cachedAgentRoutes = parsed.filter(
      (route): route is AgentModelRoute =>
        route &&
        typeof route === "object" &&
        typeof route.agent === "string" &&
        typeof route.providerSlotId === "string" &&
        typeof route.model === "string",
    );
    _cachedAgentRoutesAt = now;
    return _cachedAgentRoutes;
  } catch {
    return [];
  }
}

/** Persisted provider chain from the settings table (source of truth). */
export function loadChainFromDb(): LLMProvider[] | null {
  const now = Date.now();
  if (_cachedChain && now - _cachedChainAt < 10000) return _cachedChain;
  try {
    const raw = settingsRepo.get("llm_providers");
    if (!raw) return null;
    const parsed = JSON.parse(raw) as LLMProvider[];
    if (!Array.isArray(parsed)) return null;
    _cachedChain = parsed
      .filter((p) => p && typeof p === "object" && p.enabled !== false)
      .map((p) => storedProvider(p));
    _cachedChainAt = now;
    return _cachedChain;
  } catch {
    return null;
  }
}

/** Merge sources into one ordered chain:
 *  1. DB chain (Settings UI)
 *  2. environment-configured providers (missing from the DB chain)
 *  3. legacy single-provider settings (old localStorage path)
 *  4. default
 */
export function resolveChain(llmSettings?: LLMSettings | null): LLMProvider[] {
  const chain: LLMProvider[] = [];
  const seen = new Set<string>();

  const dbChain = loadChainFromDb();
  if (dbChain) {
    for (const p of dbChain) {
      if (!seen.has(p.id)) {
        chain.push(p);
        seen.add(p.id);
      }
    }
  }

  const envMap: { id: string; keyVar: string; modelVar: string }[] = [
    { id: "openrouter", keyVar: "OPENROUTER_API_KEY", modelVar: "OPENROUTER_MODEL" },
    { id: "gemini", keyVar: "GEMINI_API_KEY", modelVar: "GEMINI_MODEL" },
    { id: "anthropic", keyVar: "ANTHROPIC_API_KEY", modelVar: "ANTHROPIC_MODEL" },
    { id: "openai", keyVar: "OPENAI_API_KEY", modelVar: "OPENAI_MODEL" },
    { id: "groq", keyVar: "GROQ_API_KEY", modelVar: "GROQ_MODEL" },
    { id: "deepseek", keyVar: "DEEPSEEK_API_KEY", modelVar: "DEEPSEEK_MODEL" },
    { id: "cerebras", keyVar: "CEREBRAS_API_KEY", modelVar: "CEREBRAS_MODEL" },
    { id: "fireworks", keyVar: "FIREWORKS_API_KEY", modelVar: "FIREWORKS_MODEL" },
    { id: "perplexity", keyVar: "PERPLEXITY_API_KEY", modelVar: "PERPLEXITY_MODEL" },
    { id: "nvidia", keyVar: "NVIDIA_API_KEY", modelVar: "NVIDIA_MODEL" },
  ];
  for (const e of envMap) {
    if (seen.has(e.id)) continue;
    const key = process.env[e.keyVar] || "";
    if (!key) continue;
    const cfg = getProvider(e.id);
    const p = toLLMProvider({
      providerId: e.id,
      apiKey: key,
      model: process.env[e.modelVar] || cfg.defaultModel,
      baseURL: cfg.baseURL,
    });
    chain.push(p);
    seen.add(p.id);
  }

  const legacyCfg = llmSettings?.providerId
    ? LLM_PROVIDERS.find((p) => p.id === llmSettings.providerId)
    : undefined;
  if (llmSettings && (llmSettings.apiKey || (legacyCfg && !getProvider(legacyCfg.id).needsKey))) {
    const id = llmSettings.providerId || "openrouter";
    if (!seen.has(id)) {
      chain.push(toLLMProvider(llmSettings));
      seen.add(id);
    }
  }

  if (chain.length === 0) {
    // No provider configured — callers will receive "No eligible provider in chain" via callLLM.
    // Pushing a provider with an empty apiKey would be immediately excluded by eligible() anyway.
    return chain;
  }
  return chain;
}

/**
 * Resolve an ordered chain for one workflow. The selected slot/model is first;
 * every remaining enabled provider remains available for the existing 429/5xx
 * rotation loop in callLLM.
 */
export function resolveChainForAgent(agent: string, llmSettings?: LLMSettings | null): LLMProvider[] {
  const route = loadAgentRoutesFromDb().find((candidate) => candidate.agent === agent);
  return prioritizeProviderChain(resolveChain(llmSettings), route);
}

/** Find the first provider capable of the request that isn't cooling down. */
export function eligible(chain: LLMProvider[], needsJson: boolean): LLMProvider[] {
  const now = Date.now();
  return chain.filter((p) => {
    if (!p.enabled) return false;
    const cfg = getProvider(p.providerId || p.id);
    if (cfg.kind === "cli" && isBackground()) return false;
    if (needsJson && cfg.capabilities && !cfg.capabilities.includes("json") && (p.providerId || p.id) !== "custom") {
      return false;
    }
    if (!p.apiKey && cfg.needsKey) return false;
    const c = CIRCUIT[p.id];
    if (c && c.failures >= MAX_FAILURES && c.cooldownUntil > now) return false;
    return true;
  });
}

export function recordFailure(providerId: string) {
  const c = CIRCUIT[providerId] ?? { failures: 0, cooldownUntil: 0 };
  c.failures += 1;
  if (c.failures >= MAX_FAILURES) c.cooldownUntil = Date.now() + COOLDOWN_MS;
  CIRCUIT[providerId] = c;
}

export function recordSuccess(providerId: string) {
  CIRCUIT[providerId] = { failures: 0, cooldownUntil: 0 };
}

const JSON_HINT = "\n\nRespond with valid JSON only — no markdown fences, no commentary.";
const CLI_NON_RETRYABLE_CODES = new Set([
  "CLI_NOT_INSTALLED",
  "CLI_NOT_LOGGED_IN",
  "CLI_TIMEOUT",
  "CLI_OUTPUT_TOO_LARGE",
  "CLI_FAILED",
  "CLI_PARSE_ERROR",
  "UNKNOWN_PROVIDER",
]);

export async function callLLM(req: LLMRouterRequest, chain: LLMProvider[]): Promise<LLMResult> {
  const { system, user, json = false, maxOutput, agent = "generate" } = req;
  const budget = budgetFor(agent);
  const attempts: string[] = [];
  const started = Date.now();
  let lastError: unknown = null;

  const candidates = eligible(
    prioritizeProviderChain(
      chain,
      loadAgentRoutesFromDb().find((candidate) => candidate.agent === agent),
    ),
    json,
  );

  const cacheKey =
    req.cache && candidates.length
      ? createHash("sha256")
          .update(JSON.stringify([agent, candidates[0].id, candidates[0].model, system, user, json, maxOutput ?? null]))
          .digest("hex")
      : null;
  if (cacheKey) {
    const text = llmCacheRepo.get(cacheKey, CACHE_DAYS);
    if (text !== null) {
      return { text, providerId: candidates[0].id, model: candidates[0].model, attempts: 0, costEst: 0 };
    }
  }

  const providers = withinBudget(candidates);
  if (candidates.length && !providers.length) {
    const { capUsd, spentUsd } = budgetStatus();
    throw new LLMError(
      `Monthly budget reached ($${spentUsd.toFixed(2)} of $${capUsd.toFixed(2)}). Raise it in Settings or add a local model.`,
      undefined,
      "BUDGET_EXCEEDED",
    );
  }

  for (const provider of providers) {
    const settings = llmSettingsFrom(provider);
    const cfg = getProvider(provider.providerId || provider.id);
    const sys = json ? `${system}${JSON_HINT}` : system;

    let currentMaxOutput = maxOutput ?? budget.maxOutput;
    let retriedTruncation = false;

    for (let attempt = 0; attempt < PER_PROVIDER_ATTEMPTS; attempt++) {
      try {
        let text: string;
        let promptTokens: number;
        let completionTokens: number;
        let cliUsage: LLMResult["usage"];
        let cacheUsage: { cacheReadTokens?: number; cacheWriteTokens?: number } = {};
        const canonicalId = provider.providerId || provider.id;
        if (cfg.kind === "cli") {
          const cliResult = await callCliProvider(canonicalId, sys, user, {
            model: settings.model || undefined,
            timeoutMs: settings.timeoutMs,
          });
          text = cliResult.text;
          cliUsage = cliResult.usage;
          // Never estimate tokens for CLI providers; store 0 only to satisfy NOT NULL columns.
          promptTokens = cliResult.usage?.promptTokens ?? 0;
          completionTokens = cliResult.usage?.completionTokens ?? 0;
        } else {
          const res = await callProviderDetailed(cfg.kind, settings, sys, user, json, currentMaxOutput);
          if (res.truncated && !retriedTruncation && currentMaxOutput < 8192) {
            currentMaxOutput = Math.min(currentMaxOutput * 2, 8192);
            retriedTruncation = true;
            attempt -= 1;
            continue;
          }
          if (res.truncated && json) {
            throw new LLMError("Model output truncated at token limit", provider.id, "TRUNCATED");
          }
          text = res.text;
          // Billed counts when the provider sends them; the local estimate otherwise.
          promptTokens =
            res.usage?.promptTokens ??
            countTokensOf([
              { role: "system", content: sys },
              { role: "user", content: user },
            ]);
          completionTokens = res.usage?.completionTokens || countTokens(text);
          cacheUsage = res.usage ?? {};
        }
        // A prose reply in JSON mode is a provider failure: throws PARSE_ERROR before success is recorded.
        if (json) extractJson(text);
        recordSuccess(provider.id);
        const estimatedCost = estimateCost(canonicalId, promptTokens, completionTokens, {
          ...cacheUsage,
          model: settings.model,
        });
        if (cacheKey) llmCacheRepo.set(cacheKey, text, CACHE_DAYS);
        usageRepo.log({
          agent,
          kind: "completion",
          provider: provider.id,
          model: settings.model,
          status: "ok",
          promptTokens,
          completionTokens,
          latencyMs: Date.now() - started,
          costEst: estimatedCost ?? 0,
        });
        return {
          text,
          providerId: provider.id,
          model: settings.model,
          attempts: attempts.length,
          ...(cfg.kind === "cli" ? { usage: cliUsage ?? null, costEst: null } : {}),
        };
      } catch (err) {
        lastError = err;
        attempts.push(provider.id);
        const code = err instanceof LLMError ? err.code : undefined;

        if (code && CLI_NON_RETRYABLE_CODES.has(code)) {
          recordFailure(provider.id);
          break;
        }

        if (code === "HTTP_429" || code === "HTTP_408") {
          // rate limit / timeout — backoff + jitter, retry same provider
          if (attempt < PER_PROVIDER_ATTEMPTS - 1) {
            await sleep(1000 * Math.pow(2, attempt) + Math.random() * 300);
            continue;
          }
          recordFailure(provider.id);
          break;
        }
        if (code === "HTTP_5xx" || code === "TIMEOUT" || code === "NETWORK") {
          recordFailure(provider.id);
          break;
        }
        if (code === "TRUNCATED") {
          recordFailure(provider.id);
          break;
        }
        if (code === "PARSE_ERROR" && json) {
          // json mode failed on this provider — move on (json-hint hop)
          recordFailure(provider.id);
          break;
        }
        if (code === "HTTP_401" || code === "HTTP_403") {
          recordFailure(provider.id);
          break;
        }
        if (code && /^HTTP_4\d\d$/.test(code)) {
          // other client errors (400, 404, …) are deterministic — retrying the same request cannot help
          recordFailure(provider.id);
          break;
        }
        // unknown errors — retry once, then hop
        if (attempt < PER_PROVIDER_ATTEMPTS - 1) {
          await sleep(700);
          continue;
        }
        recordFailure(provider.id);
        break;
      }
    }
  }

  const allCli =
    providers.length > 0 &&
    providers.every((p) => getProvider(p.providerId || p.id).kind === "cli");
  usageRepo.log({
    agent,
    kind: "completion",
    status: "error",
    promptTokens: allCli
      ? 0
      : countTokensOf([
          { role: "system", content: system },
          { role: "user", content: user },
        ]),
    completionTokens: 0,
    latencyMs: Date.now() - started,
    costEst: 0,
    error: lastError instanceof Error ? lastError.message : lastError != null ? String(lastError) : "No eligible provider in chain",
  });

  throw lastError instanceof Error ? lastError : new LLMError("All providers failed", undefined, "CHAIN_EXHAUSTED");
}

/** JSON-mode: callLLM already hops providers on unparseable replies, so this parse cannot fail on a returned result. */
export async function callLLMJSON<T>(req: LLMRouterRequest, chain: LLMProvider[]): Promise<T> {
  const result = await callLLM({ ...req, json: true }, chain);
  return extractJson(result.text) as T;
}
