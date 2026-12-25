import { describe, it, expect, vi, beforeEach } from "vitest";
import { callLLM, callLLMJSON, resolveChain, invalidateLLMRouterCache } from "../router";
import { LLMError, callProviderDetailed } from "../client";
import { toLLMProvider } from "../providers";
import { estimateCost } from "../costs";
import { settingsRepo, usageRepo } from "@/lib/db";

vi.mock("../client", async (orig) => ({
  ...(await orig<typeof import("../client")>()),
  callProviderDetailed: vi.fn(),
}));
const mockCall = vi.mocked(callProviderDetailed);

const chain = [
  toLLMProvider({ providerId: "openrouter", apiKey: "k1", model: "m1" }),
  toLLMProvider({ providerId: "groq", apiKey: "k2", model: "m2" }),
];

beforeEach(() => {
  mockCall.mockReset();
  settingsRepo.set("llm_providers", "[]");
  settingsRepo.set("llm_agent_routes", "[]");
  invalidateLLMRouterCache();
});

describe("callLLM provider fallthrough", () => {
  it("hops to the next provider when a JSON-mode reply is prose", async () => {
    mockCall
      .mockResolvedValueOnce({ text: "Sure! Here is my answer in words.", truncated: false })
      .mockResolvedValueOnce({ text: '{"ok":true}', truncated: false });
    const out = await callLLMJSON<{ ok: boolean }>({ system: "s", user: "u", agent: "t-json-hop" }, chain);
    expect(out).toEqual({ ok: true });
    expect(mockCall).toHaveBeenCalledTimes(2);
  });

  it("does not retry a 400 on the same provider and moves on", async () => {
    mockCall
      .mockRejectedValueOnce(new LLMError("bad request", "openrouter", "HTTP_400"))
      .mockResolvedValueOnce({ text: "fine", truncated: false });
    const res = await callLLM({ system: "s", user: "u", agent: "t-400" }, [
      toLLMProvider({ providerId: "openrouter", apiKey: "k1", model: "m1" }),
      toLLMProvider({ providerId: "gemini", apiKey: "k3", model: "m3" }),
    ]);
    expect(res.text).toBe("fine");
    expect(mockCall).toHaveBeenCalledTimes(2);
  });

  it("does not retry a 404 three times", async () => {
    mockCall.mockRejectedValue(new LLMError("no such model", "openrouter", "HTTP_404"));
    await expect(
      callLLM({ system: "s", user: "u", agent: "t-404" }, [toLLMProvider({ providerId: "deepseek", apiKey: "k", model: "m" })]),
    ).rejects.toThrow("no such model");
    expect(mockCall).toHaveBeenCalledTimes(1);
  });
});

describe("resolveChain keyless providers", () => {
  it("includes keyless custom providers and excludes empty, unknown, or key-required providers without keys", () => {
    const customChain = resolveChain({
      providerId: "custom",
      apiKey: "",
      model: "local-vllm",
      baseURL: "http://127.0.0.1:8000/v1",
    });
    expect(customChain).toHaveLength(1);
    expect(customChain[0]).toMatchObject({ id: "custom", providerId: "custom", baseURL: "http://127.0.0.1:8000/v1" });

    expect(resolveChain({ providerId: "", apiKey: "", model: "m" })).toEqual([]);
    expect(resolveChain({ providerId: "ghost", apiKey: "", model: "m" })).toEqual([]);
    expect(resolveChain({ providerId: "openai", apiKey: "", model: "gpt-4o-mini" })).toEqual([]);
  });
});

describe("callLLM usage cost keying", () => {
  it("estimates cost using canonical providerId rather than slot id", async () => {
    mockCall.mockResolvedValue({ text: "ok", truncated: false });

    await callLLM({ system: "s", user: "u", agent: "t-cost-ollama-slot" }, [
      { ...toLLMProvider({ providerId: "ollama", apiKey: "", model: "qwen2.5-coder:7b" }), id: "ollama-2" },
    ]);
    const ollamaEntry = usageRepo.recent(1)[0];
    expect(ollamaEntry).toMatchObject({ provider: "ollama-2", costEst: 0 });

    await callLLM({ system: "s", user: "u", agent: "t-cost-anthropic-slot" }, [
      { ...toLLMProvider({ providerId: "anthropic", apiKey: "k", model: "claude-sonnet-4-5" }), id: "anthropic-2" },
    ]);
    const anthropicEntry = usageRepo.recent(1)[0];
    const expectedAnthropic = estimateCost("anthropic", anthropicEntry.promptTokens, anthropicEntry.completionTokens);
    const fallbackCost = estimateCost("anthropic-2", anthropicEntry.promptTokens, anthropicEntry.completionTokens);
    expect(anthropicEntry.provider).toBe("anthropic-2");
    expect(anthropicEntry.costEst).toBeCloseTo(expectedAnthropic!, 8);
    expect(anthropicEntry.costEst).toBeGreaterThan(fallbackCost!);

    await callLLM({ system: "s", user: "u", agent: "t-cost-cerebras-slot" }, [
      { ...toLLMProvider({ providerId: "cerebras", apiKey: "k", model: "llama-3.3-70b" }), id: "cerebras-2" },
    ]);
    const cerebrasEntry = usageRepo.recent(1)[0];
    expect(cerebrasEntry).toMatchObject({ provider: "cerebras-2", costEst: 0 });
  });
});
