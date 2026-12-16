import { describe, it, expect, vi, beforeEach } from "vitest";
import { callLLM, callLLMJSON } from "../router";
import { LLMError, callProvider } from "../client";
import { toLLMProvider } from "../providers";

vi.mock("../client", async (orig) => ({
  ...(await orig<typeof import("../client")>()),
  callProvider: vi.fn(),
}));
const mockCall = vi.mocked(callProvider);

const chain = [
  toLLMProvider({ providerId: "openrouter", apiKey: "k1", model: "m1" }),
  toLLMProvider({ providerId: "groq", apiKey: "k2", model: "m2" }),
];

beforeEach(() => {
  mockCall.mockReset();
});

describe("callLLM provider fallthrough", () => {
  it("hops to the next provider when a JSON-mode reply is prose", async () => {
    mockCall.mockResolvedValueOnce("Sure! Here is my answer in words.").mockResolvedValueOnce('{"ok":true}');
    const out = await callLLMJSON<{ ok: boolean }>({ system: "s", user: "u", agent: "t-json-hop" }, chain);
    expect(out).toEqual({ ok: true });
    expect(mockCall).toHaveBeenCalledTimes(2);
  });

  it("does not retry a 400 on the same provider and moves on", async () => {
    mockCall.mockRejectedValueOnce(new LLMError("bad request", "openrouter", "HTTP_400")).mockResolvedValueOnce("fine");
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
