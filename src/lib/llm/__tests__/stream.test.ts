import { describe, it, expect, vi, afterEach } from "vitest";
import { generateTextStream, extractDelta } from "../stream";
import { LLMError } from "../client";
import { invalidateLLMRouterCache } from "../router";
import { estimateCost } from "../costs";
import { settingsRepo, usageRepo } from "@/lib/db";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function sse(frames: string[], opts: { failAfter?: boolean } = {}) {
  const enc = new TextEncoder();
  let i = 0;
  return new Response(
    new ReadableStream({
      pull(controller) {
        if (i < frames.length) controller.enqueue(enc.encode(frames[i++]));
        else if (opts.failAfter) controller.error(new Error("socket reset"));
        else controller.close();
      },
    }),
    { status: 200 },
  );
}

async function collect(gen: AsyncGenerator<string>) {
  const out: string[] = [];
  for await (const d of gen) out.push(d);
  return out;
}

const anthropicSettings = { providerId: "anthropic", apiKey: "k", model: "claude-test" };

describe("Anthropic SSE parsing", () => {
  it("reads content_block_delta frames with delta.text", () => {
    expect(extractDelta("anthropic", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Hello" } })).toBe("Hello");
    expect(extractDelta("anthropic", { type: "message_start", message: { content: [] } })).toBe("");
    expect(extractDelta("anthropic", { type: "content_block_delta", delta: { type: "input_json_delta", partial_json: "{" } })).toBe("");
  });

  it("surfaces an Anthropic error frame instead of dropping it", () => {
    expect(() => extractDelta("anthropic", { type: "error", error: { type: "overloaded_error", message: "Overloaded" } })).toThrow(LLMError);
  });

  it("streams real-shaped frames end to end", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        sse([
          'event: message_start\ndata: {"type":"message_start","message":{"content":[]}}\n\n',
          'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Hel"}}\n\n',
          'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"lo"}}\n\n',
          'event: message_stop\ndata: {"type":"message_stop"}\n\n',
        ]),
      ),
    );
    expect(await collect(generateTextStream(anthropicSettings, "s", "u"))).toEqual(["Hel", "lo"]);
  });
});

describe("generateTextStream failure behaviour", () => {
  it("throws a NETWORK LLMError when the stream breaks mid-read", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        sse(['data: {"choices":[{"delta":{"content":"partial"}}]}\n\n'], { failAfter: true }),
      ),
    );
    const got: string[] = [];
    await expect(
      (async () => {
        for await (const d of generateTextStream({ providerId: "groq", apiKey: "k", model: "m" }, "s", "u")) got.push(d);
      })(),
    ).rejects.toMatchObject({ code: "NETWORK" });
    expect(got).toEqual(["partial"]);
  });

  it("rejects an unknown provider id instead of silently using another one", async () => {
    settingsRepo.set(
      "llm_providers",
      JSON.stringify([{ id: "ghost", providerId: "ghost", label: "Ghost", kind: "openai", apiKey: "k", model: "m", enabled: true }]),
    );
    invalidateLLMRouterCache();
    try {
      await expect(collect(generateTextStream(undefined, "s", "u"))).rejects.toMatchObject({ code: "UNKNOWN_PROVIDER" });
    } finally {
      settingsRepo.set("llm_providers", "[]");
      invalidateLLMRouterCache();
    }
  });

  it("times out on idle, not on total duration", async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init: RequestInit) =>
        Promise.resolve(
          new Response(
            new ReadableStream({
              start(controller) {
                init.signal?.addEventListener("abort", () => controller.error(new Error("aborted")));
              },
            }),
            { status: 200 },
          ),
        ),
      ),
    );
    const settled = collect(generateTextStream({ providerId: "groq", apiKey: "k", model: "m" }, "s", "u")).then(
      () => null,
      (e) => e,
    );
    await vi.advanceTimersByTimeAsync(61_000);
    expect(await settled).toMatchObject({ code: "TIMEOUT" });
  });
});

describe("generateTextStream router integration", () => {
  it("honors persisted agent routes and logs ok usage keyed by canonical providerId", async () => {
    settingsRepo.set(
      "llm_providers",
      JSON.stringify([
        {
          id: "openai-primary",
          providerId: "openai",
          label: "OpenAI",
          kind: "openai",
          apiKey: "k-openai",
          model: "gpt-4o-mini",
          baseURL: "https://api.openai.com/v1",
          temperature: 0.7,
          enabled: true,
          capabilities: ["json"],
        },
        {
          id: "anthropic-slot",
          providerId: "anthropic",
          label: "Anthropic 2",
          kind: "anthropic",
          apiKey: "k-anthropic",
          model: "claude-default",
          baseURL: "https://api.anthropic.com/v1",
          temperature: 0.7,
          enabled: true,
          capabilities: ["json"],
        },
      ]),
    );
    settingsRepo.set(
      "llm_agent_routes",
      JSON.stringify([
        {
          agent: "stream-routed-agent",
          providerSlotId: "anthropic-slot",
          model: "claude-route-override",
        },
      ]),
    );
    invalidateLLMRouterCache();
    const fetchMock = vi.fn().mockResolvedValue(
      sse(['data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Hi there"}}\n\n']),
    );
    vi.stubGlobal("fetch", fetchMock);

    try {
      const out = await collect(generateTextStream(undefined, "sys", "usr", "stream-routed-agent"));
      expect(out).toEqual(["Hi there"]);
      expect(String(fetchMock.mock.calls[0][0])).toContain("api.anthropic.com");
      const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
      expect(body.model).toBe("claude-route-override");

      const entry = usageRepo.recent(1)[0];
      expect(entry).toMatchObject({
        agent: "stream-routed-agent",
        kind: "completion",
        provider: "anthropic-slot",
        model: "claude-route-override",
        status: "ok",
      });
      expect(entry.promptTokens).toBeGreaterThan(0);
      expect(entry.completionTokens).toBeGreaterThan(0);
      expect(entry.costEst).toBeCloseTo(
        estimateCost("anthropic", entry.promptTokens, entry.completionTokens)!,
        8,
      );
    } finally {
      settingsRepo.set("llm_providers", "[]");
      settingsRepo.set("llm_agent_routes", "[]");
      invalidateLLMRouterCache();
    }
  });

  it("opens the shared circuit breaker after failures, skips cooling providers, and logs errors", async () => {
    settingsRepo.set(
      "llm_providers",
      JSON.stringify([
        {
          id: "groq-cb-slot",
          providerId: "groq",
          label: "Groq flaky",
          kind: "openai",
          apiKey: "k-groq",
          model: "llama-3.3-70b-versatile",
          baseURL: "https://api.groq.com/openai/v1",
          temperature: 0.7,
          enabled: true,
          capabilities: ["json"],
        },
        {
          id: "ollama-cb-fallback",
          providerId: "ollama",
          label: "Ollama fallback",
          kind: "openai",
          apiKey: "",
          model: "qwen2.5-coder:7b",
          baseURL: "http://127.0.0.1:11434/v1",
          temperature: 0.7,
          enabled: true,
          capabilities: ["json", "embeddings", "cheap"],
        },
      ]),
    );
    settingsRepo.set("llm_agent_routes", "[]");
    invalidateLLMRouterCache();

    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).includes("api.groq.com")) {
        return new Response("down", { status: 503 });
      }
      return sse(['data: {"choices":[{"delta":{"content":"fallback ok"}}]}\n\n']);
    });
    vi.stubGlobal("fetch", fetchMock);

    try {
      for (let i = 0; i < 3; i++) {
        await expect(collect(generateTextStream(undefined, "s", "u", "stream-cb-test"))).rejects.toMatchObject({
          code: "HTTP_503",
        });
        const errEntry = usageRepo.recent(1)[0];
        expect(errEntry).toMatchObject({
          agent: "stream-cb-test",
          provider: "groq-cb-slot",
          status: "error",
        });
      }

      const out = await collect(generateTextStream(undefined, "s", "u", "stream-cb-test"));
      expect(out).toEqual(["fallback ok"]);
      expect(String(fetchMock.mock.calls[3][0])).toContain("127.0.0.1:11434");

      const okEntry = usageRepo.recent(1)[0];
      expect(okEntry).toMatchObject({
        agent: "stream-cb-test",
        provider: "ollama-cb-fallback",
        model: "qwen2.5-coder:7b",
        status: "ok",
        costEst: 0,
      });
    } finally {
      settingsRepo.set("llm_providers", "[]");
      settingsRepo.set("llm_agent_routes", "[]");
      invalidateLLMRouterCache();
    }
  });
});
