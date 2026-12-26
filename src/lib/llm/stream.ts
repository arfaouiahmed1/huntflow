import { LLM_PROVIDERS, LLMProvider, LLMProviderConfig, LLMSettings, ProviderKind, llmSettingsFrom } from "./providers";
import { LLMError } from "./client";
import { callCliProvider } from "./cli";
import { eligible, recordFailure, recordSuccess, resolveChainForAgent } from "./router";
import { estimateCost } from "./costs";
import { countTokens, countTokensOf } from "./tokens";
import { usageRepo } from "@/lib/db";
import { withinBudget } from "./budget";

/**
 * Token-by-token streaming generation across the configured provider chain.
 *
 * This is an OPT-IN companion to `generateText` (which waits for the whole
 * message). It keeps the same multi-provider resolve/eligibility logic but
 * streams the completion from the first usable provider, normalizing each
 * provider's native SSE shape into successive text deltas.
 *
 * Design notes:
 * - We never hop providers or retry mid-stream — a partially-consumed stream
 *   can't be safely replayed. So any pre-flight failure (no provider, bad URL,
 *   HTTP error) is thrown synchronously BEFORE the first yield, and a caller
 *   that is prepared to fall back to `generateText` will stay byte-for-byte
 *   correct whenever streaming is unavailable.
 * - Mid-stream transport errors are thrown as LLMError. The caller must only
 *   fall back to a non-streaming call when nothing has been yielded yet.
 * - The timeout is an idle timeout (no bytes for IDLE_TIMEOUT), re-armed on every
 *   chunk, so a long reply is not cut while data keeps flowing.
 */

const IDLE_TIMEOUT = 60_000;
const MAX_OUTPUT = 3000;

/** Resolve a chain entry's provider config exactly as the router does (providerId || id); no silent fallback. */
function providerConfig(p: LLMProvider): LLMProviderConfig {
  const id = p.providerId || p.id;
  const cfg = LLM_PROVIDERS.find((c) => c.id === id);
  if (!cfg) throw new LLMError(`Unknown provider "${id}"`, id, "UNKNOWN_PROVIDER");
  return cfg;
}

/** The first eligible provider in the chain that can serve a plain (non-JSON) completion. */
function firstUsableProvider(settings: LLMSettings | null | undefined, agent: string) {
  const chain = withinBudget(eligible(resolveChainForAgent(agent, settings), false));
  for (const p of chain) {
    const cfg = providerConfig(p);
    if (cfg.needsKey && !p.apiKey) continue;
    return { provider: p, cfg };
  }
  return null;
}

function requestUrl(kind: ProviderKind, settings: LLMSettings): string {
  if (kind === "cli") {
    throw new LLMError("CLI providers do not support HTTP streaming", settings.providerId, "CLI_FAILED");
  }
  const provider = LLM_PROVIDERS.find((c) => c.id === settings.providerId);
  if (!provider) throw new LLMError(`Unknown provider "${settings.providerId}"`, settings.providerId, "UNKNOWN_PROVIDER");
  const baseURL = (settings.baseURL || provider.baseURL || "").replace(/\/$/, "");
  if (!baseURL) throw new LLMError("Custom provider requires a Base URL", provider.id, "NO_BASE_URL");
  if (kind === "gemini") {
    return `${baseURL}/models/${encodeURIComponent(settings.model)}:streamGenerateContent?alt=sse`;
  }
  return `${baseURL}/chat/completions`;
}

function requestHeaders(kind: ProviderKind, providerId: string, settings: LLMSettings): Record<string, string> {
  const common = { "Content-Type": "application/json" };
  if (kind === "anthropic") {
    return { ...common, "x-api-key": settings.apiKey, "anthropic-version": "2023-06-01" };
  }
  if (kind === "gemini") {
    return { ...common, "x-goog-api-key": settings.apiKey };
  }
  return {
    ...common,
    ...(settings.apiKey ? { Authorization: `Bearer ${settings.apiKey}` } : {}),
    ...(providerId === "openrouter" ? { "X-Title": "HUNTFLOW" } : {}),
  };
}

function requestBody(kind: ProviderKind, settings: LLMSettings, system: string, user: string): Record<string, unknown> {
  const temperature = settings.temperature ?? 0.7;
  if (kind === "anthropic") {
    return {
      model: settings.model,
      max_tokens: MAX_OUTPUT,
      stream: true,
      system,
      messages: [{ role: "user", content: user }],
    };
  }
  if (kind === "gemini") {
    return {
      contents: [{ role: "user", parts: [{ text: user }] }],
      systemInstruction: { parts: [{ text: system }] },
      generationConfig: { temperature, maxOutputTokens: MAX_OUTPUT },
    };
  }
  return {
    model: settings.model,
    temperature,
    stream: true,
    messages: [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
  };
}

/** Extract the text delta from one parsed SSE frame for the given provider kind. */
export function extractDelta(kind: ProviderKind, frame: unknown): string {
  if (kind === "cli") return "";
  if (typeof frame !== "object" || frame === null) return "";
  const obj = frame as Record<string, unknown>;
  if (kind === "openai") {
    const first = Array.isArray(obj.choices) ? (obj.choices[0] as { delta?: { content?: string } } | undefined) : undefined;
    return first?.delta?.content ?? "";
  }
  if (kind === "anthropic") {
    if (obj.type === "error") {
      const message = (obj.error as { message?: string } | undefined)?.message ?? "stream error";
      throw new LLMError(`Anthropic stream error: ${message}`, "anthropic", "STREAM_ERROR");
    }
    if (obj.type !== "content_block_delta") return "";
    const delta = obj.delta as { type?: string; text?: string } | undefined;
    return delta?.type === "text_delta" ? (delta.text ?? "") : "";
  }
  // gemini
  const first = Array.isArray(obj.candidates)
    ? (obj.candidates[0] as { content?: { parts?: { text?: string }[] } } | undefined)
    : undefined;
  return first?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
}

/**
 * Stream successive text deltas for the given prompt. Throws `LLMError` before
 * the first yield when no provider is usable or the request cannot be set up or
 * the server rejects the request. Yields normalized text fragments as they arrive.
 */
export async function* generateTextStream(
  settings: LLMSettings | null | undefined,
  system: string,
  user: string,
  agent = "generate"
): AsyncGenerator<string> {
  const started = Date.now();
  const promptTokens = countTokensOf([
    { role: "system", content: system },
    { role: "user", content: user },
  ]);

  let usable: { provider: LLMProvider; cfg: LLMProviderConfig } | null;
  try {
    usable = firstUsableProvider(settings, agent);
  } catch (err) {
    usageRepo.log({
      agent,
      kind: "completion",
      status: "error",
      promptTokens,
      completionTokens: 0,
      latencyMs: Date.now() - started,
      costEst: 0,
      error: err instanceof Error ? err.message : String(err),
    });
    throw err;
  }
  if (!usable) {
    const error = new LLMError("No eligible streaming provider in chain", undefined, "CHAIN_EXHAUSTED");
    usageRepo.log({
      agent,
      kind: "completion",
      status: "error",
      promptTokens,
      completionTokens: 0,
      latencyMs: Date.now() - started,
      costEst: 0,
      error: error.message,
    });
    throw error;
  }
  const { provider, cfg } = usable;
  const providerSettings = llmSettingsFrom(provider);

  if (cfg.kind === "cli") {
    try {
      const cliRes = await callCliProvider(provider.providerId || provider.id, system, user, {
        model: providerSettings.model || undefined,
        timeoutMs: providerSettings.timeoutMs,
      });
      recordSuccess(provider.id);
      usageRepo.log({
        agent,
        kind: "completion",
        provider: provider.id,
        model: providerSettings.model,
        status: "ok",
        promptTokens: cliRes.usage?.promptTokens ?? 0,
        completionTokens: cliRes.usage?.completionTokens ?? 0,
        latencyMs: Date.now() - started,
        costEst: 0,
      });
      yield cliRes.text;
      return;
    } catch (err) {
      recordFailure(provider.id);
      usageRepo.log({
        agent,
        kind: "completion",
        provider: provider.id,
        model: providerSettings.model,
        status: "error",
        promptTokens: 0,
        completionTokens: 0,
        latencyMs: Date.now() - started,
        costEst: 0,
        error: err instanceof Error ? err.message : String(err),
      });
      throw err;
    }
  }

  const controller = new AbortController();
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let output = "";
  const armIdle = () => {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => controller.abort(), IDLE_TIMEOUT);
  };
  const timedOut = () =>
    new LLMError(`No data from ${provider.id} for ${IDLE_TIMEOUT / 1000}s`, provider.id, "TIMEOUT");

  try {
    armIdle();
    let res: Response;
    try {
      res = await fetch(requestUrl(cfg.kind, providerSettings), {
        method: "POST",
        headers: requestHeaders(cfg.kind, cfg.id, providerSettings),
        signal: controller.signal,
        body: JSON.stringify(requestBody(cfg.kind, providerSettings, system, user)),
      });
    } catch (err) {
      if (controller.signal.aborted) throw timedOut();
      if (err instanceof LLMError) throw err;
      throw new LLMError(`Network error reaching ${provider.id} — ${(err as Error).message}`, provider.id, "NETWORK");
    }

    if (!res.ok || !res.body) {
      throw new LLMError(`Streaming request to ${provider.id} failed (HTTP ${res.status}).`, provider.id, `HTTP_${res.status}`);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    const kind = cfg.kind;
    let buffer = "";

    while (true) {
      let chunk: ReadableStreamReadResult<Uint8Array>;
      try {
        chunk = await reader.read();
      } catch (err) {
        if (controller.signal.aborted) throw timedOut();
        throw new LLMError(`Stream from ${provider.id} broke — ${(err as Error).message}`, provider.id, "NETWORK");
      }
      armIdle();
      const { value, done } = chunk;
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      // SSE frames are line-delimited `data: <json>`; process complete lines so a
      // multi-frame payload is never cut mid-JSON.
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("data:")) continue;
        const payload = trimmed.slice(5).trim();
        if (!payload || payload === "[DONE]") continue;
        let frame: unknown;
        try {
          frame = JSON.parse(payload);
        } catch {
          continue; // folded/partial frame — ignore
        }
        const delta = extractDelta(kind, frame);
        if (delta) {
          output += delta;
          yield delta;
        }
      }
    }

    // Flush any trailing frame left in the buffer after the final `read()`.
    buffer += decoder.decode();
    for (const line of buffer.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed.startsWith("data:")) continue;
      const payload = trimmed.slice(5).trim();
      if (!payload || payload === "[DONE]") continue;
      let frame: unknown;
      try {
        frame = JSON.parse(payload);
      } catch {
        continue; // non-JSON trailer
      }
      const delta = extractDelta(kind, frame);
      if (delta) {
        output += delta;
        yield delta;
      }
    }

    recordSuccess(provider.id);
    const completionTokens = countTokens(output);
    usageRepo.log({
      agent,
      kind: "completion",
      provider: provider.id,
      model: providerSettings.model,
      status: "ok",
      promptTokens,
      completionTokens,
      latencyMs: Date.now() - started,
      costEst: estimateCost(provider.providerId || provider.id, promptTokens, completionTokens) ?? 0,
    });
  } catch (err) {
    recordFailure(provider.id);
    const completionTokens = countTokens(output);
    usageRepo.log({
      agent,
      kind: "completion",
      provider: provider.id,
      model: providerSettings.model,
      status: "error",
      promptTokens,
      completionTokens,
      latencyMs: Date.now() - started,
      costEst: completionTokens > 0
        ? (estimateCost(provider.providerId || provider.id, promptTokens, completionTokens) ?? 0)
        : 0,
      error: err instanceof Error ? err.message : String(err),
    });
    throw err;
  } finally {
    clearTimeout(idleTimer);
  }
}
