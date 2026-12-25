import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, llmCacheRepo, settingsRepo, usageRepo } from "@/lib/db";
import { BUDGET_SETTING_KEY, budgetStatus } from "@/lib/llm/budget";
import { estimateCost } from "@/lib/llm/costs";
import { toLLMProvider } from "@/lib/llm/providers";
import { callLLM, recordSuccess } from "@/lib/llm/router";

const openai = toLLMProvider({ providerId: "openai", apiKey: "fake-key-1234", model: "gpt-4o-mini" });
const local = toLLMProvider({ providerId: "ollama", apiKey: "", model: "qwen" });
const bodies: Record<string, unknown>[] = [];

function reply(body: object) {
  return vi.fn(async (_url: string, init: RequestInit) => {
    bodies.push(JSON.parse(String(init.body)));
    return new Response(JSON.stringify(body), { status: 200 });
  });
}

const completion = {
  choices: [{ message: { content: "hi" }, finish_reason: "stop" }],
  usage: { prompt_tokens: 1000, completion_tokens: 200, prompt_tokens_details: { cached_tokens: 400 } },
};

beforeEach(() => {
  bodies.length = 0;
  usageRepo.wipe();
  getDb().exec("DELETE FROM llm_cache");
  settingsRepo.set(BUDGET_SETTING_KEY, "10");
  recordSuccess(openai.id);
  recordSuccess(local.id);
});
afterEach(() => vi.unstubAllGlobals());

const spend = (usd: number) =>
  usageRepo.log({ agent: "test", kind: "completion", status: "ok", promptTokens: 0, completionTokens: 0, latencyMs: 0, costEst: usd });

describe("monthly budget", () => {
  it("stops paid calls at the cap and says why", async () => {
    const fetchMock = reply(completion);
    vi.stubGlobal("fetch", fetchMock);
    spend(10);
    await expect(callLLM({ system: "s", user: "u" }, [openai])).rejects.toMatchObject({ code: "BUDGET_EXCEEDED" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("keeps free models running past the cap", async () => {
    vi.stubGlobal("fetch", reply(completion));
    spend(50);
    await expect(callLLM({ system: "s", user: "u" }, [openai, local])).resolves.toMatchObject({ providerId: local.id });
  });

  it("falls back to the default cap when the setting is unusable", () => {
    settingsRepo.set(BUDGET_SETTING_KEY, "lots");
    expect(budgetStatus().capUsd).toBe(10);
    settingsRepo.set(BUDGET_SETTING_KEY, "0");
    expect(budgetStatus()).toMatchObject({ capUsd: 0, exhausted: true });
  });
});

describe("billed tokens and cache", () => {
  it("records what the provider billed, with the cached part discounted", async () => {
    vi.stubGlobal("fetch", reply(completion));
    await callLLM({ system: "s", user: "u" }, [openai]);
    const [entry] = usageRepo.recent(1);
    expect(entry).toMatchObject({ promptTokens: 1000, completionTokens: 200 });
    expect(entry.costEst).toBeCloseTo(estimateCost("openai", 1000, 200, { cacheReadTokens: 400 })!, 10);
    expect(entry.costEst).toBeLessThan(estimateCost("openai", 1000, 200)!);
  });

  it("marks the Anthropic instructions for prompt caching and prices by model", async () => {
    vi.stubGlobal(
      "fetch",
      reply({
        content: [{ type: "text", text: "hi" }],
        usage: { input_tokens: 10, cache_read_input_tokens: 990, output_tokens: 5 },
      }),
    );
    const claude = toLLMProvider({ providerId: "anthropic", apiKey: "fake-key-9999", model: "claude-haiku-5-5" });
    recordSuccess(claude.id);
    await callLLM({ system: "stable", user: "u" }, [claude]);
    expect(bodies[0].system).toEqual([{ type: "text", text: "stable", cache_control: { type: "ephemeral" } }]);
    expect(usageRepo.recent(1)[0].promptTokens).toBe(1000);
    // Haiku: 10 fresh tokens at $0.10, 990 read at a tenth of that, 5 out at $0.50 (per million).
    expect(usageRepo.recent(1)[0].costEst).toBeCloseTo((10 * 0.1 + 990 * 0.01 + 5 * 0.5) / 1_000_000, 12);
  });

  it("answers a repeated request from the cache, only when asked to", async () => {
    const fetchMock = reply(completion);
    vi.stubGlobal("fetch", fetchMock);
    const request = { system: "s", user: "same", cache: true };
    await callLLM(request, [openai]);
    spend(100);
    await expect(callLLM(request, [openai])).resolves.toMatchObject({ text: "hi", costEst: 0 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(llmCacheRepo.hits()).toBe(1);
    await expect(callLLM({ system: "s", user: "same" }, [openai])).rejects.toMatchObject({ code: "BUDGET_EXCEEDED" });
  });
});
