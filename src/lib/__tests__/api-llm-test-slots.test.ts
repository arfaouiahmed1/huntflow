import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { callLLM, resolveChain, loadChainFromDb } = vi.hoisted(() => ({
  callLLM: vi.fn(),
  resolveChain: vi.fn(),
  loadChainFromDb: vi.fn(),
}));
vi.mock("@/lib/llm/router", () => ({ callLLM, resolveChain, loadChainFromDb }));

import { POST } from "@/app/api/llm/test/route";

describe("POST /api/llm/test with a duplicate key slot", () => {
  beforeEach(() => {
    callLLM.mockReset();
    resolveChain.mockReset();
    loadChainFromDb.mockReset();
    resolveChain.mockReturnValue([]);
    callLLM.mockResolvedValue({
      text: "OK",
      providerId: "groq-2",
      model: "llama-3.1-8b-instant",
      attempts: 0,
    });
  });

  it("uses the slot's canonical providerId instead of treating the slot id as a provider", async () => {
    const response = await POST(
      new NextRequest("http://localhost/api/llm/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: {
            id: "groq-2",
            providerId: "groq",
            apiKey: "test-key",
            model: "llama-3.1-8b-instant",
            baseURL: "https://api.groq.com/openai/v1",
            kind: "openai",
          },
        }),
      }),
    );

    expect(response.status).toBe(200);
    expect(callLLM).toHaveBeenCalledWith(
      expect.any(Object),
      [expect.objectContaining({ id: "groq", providerId: "groq" })],
    );
  });

  it("allows a keyless local provider to pass its connectivity test", async () => {
    resolveChain.mockReturnValue([
      {
        id: "ollama",
        providerId: "ollama",
        label: "Ollama (local)",
        kind: "openai",
        apiKey: "",
        model: "llama3.2",
        baseURL: "http://localhost:11434/v1",
        temperature: 0.7,
        enabled: true,
        capabilities: ["json"],
      },
    ]);
    callLLM.mockResolvedValue({ text: "OK", providerId: "ollama", model: "llama3.2", attempts: 0 });

    const response = await POST(
      new NextRequest("http://localhost/api/llm/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ providerId: "ollama", model: "llama3.2" }),
      }),
    );

    expect(response.status).toBe(200);
    expect(callLLM).toHaveBeenCalledWith(expect.any(Object), [expect.objectContaining({ id: "ollama" })]);
  });

  it("allows a keyless custom provider or multi-slot ollama when testing the default chain", async () => {
    resolveChain.mockReturnValue([
      {
        id: "custom-local",
        providerId: "custom",
        label: "LM Studio",
        kind: "openai",
        apiKey: "",
        model: "local-model",
        baseURL: "http://127.0.0.1:1234/v1",
        temperature: 0.7,
        enabled: true,
        capabilities: ["json"],
      },
    ]);
    callLLM.mockResolvedValue({ text: "OK", providerId: "custom-local", model: "local-model", attempts: 0 });

    const customRes = await POST(
      new NextRequest("http://localhost/api/llm/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      }),
    );
    expect(customRes.status).toBe(200);

    resolveChain.mockReturnValue([
      {
        id: "ollama-2",
        providerId: "ollama",
        label: "Ollama 2",
        kind: "openai",
        apiKey: "",
        model: "qwen2.5-coder:7b",
        baseURL: "http://127.0.0.1:11434/v1",
        temperature: 0.7,
        enabled: true,
        capabilities: ["json", "embeddings", "cheap"],
      },
    ]);
    callLLM.mockResolvedValue({ text: "OK", providerId: "ollama-2", model: "qwen2.5-coder:7b", attempts: 0 });

    const ollamaRes = await POST(
      new NextRequest("http://localhost/api/llm/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      }),
    );
    expect(ollamaRes.status).toBe(200);

    resolveChain.mockReturnValue([
      {
        id: "openai",
        providerId: "openai",
        label: "OpenAI",
        kind: "openai",
        apiKey: "",
        model: "gpt-4o-mini",
        baseURL: "https://api.openai.com/v1",
        temperature: 0.7,
        enabled: true,
        capabilities: ["json"],
      },
    ]);
    const missingKeyRes = await POST(
      new NextRequest("http://localhost/api/llm/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      }),
    );
    expect(missingKeyRes.status).toBe(400);
  });
});
