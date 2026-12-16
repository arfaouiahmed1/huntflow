import { describe, it, expect, vi, afterEach } from "vitest";
import { generateTextStream, extractDelta } from "../stream";
import { LLMError } from "../client";
import { invalidateLLMRouterCache } from "../router";
import { settingsRepo } from "@/lib/db";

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
