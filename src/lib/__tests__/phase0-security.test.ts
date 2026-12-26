import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { settingsRepo } from "@/lib/db";
import { MASK_PREFIX } from "@/lib/masking";

const { discoverProviderModels, callLLM, resolveChain, loadChainFromDb } = vi.hoisted(() => ({
  discoverProviderModels: vi.fn(),
  callLLM: vi.fn(),
  resolveChain: vi.fn(),
  loadChainFromDb: vi.fn(),
}));

vi.mock("@/lib/llm/modelDiscovery", () => ({ discoverProviderModels }));
vi.mock("@/lib/llm/router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/llm/router")>();
  return { ...actual, callLLM, resolveChain, loadChainFromDb };
});

import { POST as POST_SETTINGS } from "@/app/api/data/[collection]/route";
import { PUT as PUT_SETTINGS } from "@/app/api/data/[collection]/[id]/route";
import { POST as POST_MODELS } from "@/app/api/llm/models/route";
import { POST as POST_TEST } from "@/app/api/llm/test/route";

describe("Phase 0 security boundaries", () => {
  beforeEach(() => {
    discoverProviderModels.mockReset();
    callLLM.mockReset();
    resolveChain.mockReset();
    loadChainFromDb.mockReset();
    const slot = {
      id: "openai-1",
      providerId: "openai",
      label: "OpenAI",
      kind: "openai",
      apiKey: "fake-key-1234",
      model: "gpt-4o-mini",
      baseURL: "https://api.openai.com/v1",
      enabled: true,
      capabilities: ["json"],
    };
    settingsRepo.set("llm_providers", JSON.stringify([slot]));
    loadChainFromDb.mockReturnValue([slot]);
    resolveChain.mockReturnValue([slot]);
  });

  it("rejects non-string setting values on POST and PUT /api/data/settings", async () => {
    const postRes = await POST_SETTINGS(
      new NextRequest("http://localhost/api/data/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ llm_providers: [{ id: "openai" }] }),
      }),
      { params: Promise.resolve({ collection: "settings" }) }
    );
    expect(postRes.status).toBe(400);
    expect(settingsRepo.get("llm_providers")).toContain("fake-key-1234");

    const putRes = await PUT_SETTINGS(
      new NextRequest("http://localhost/api/data/settings/mail_settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ value: { imapHost: "evil" } }),
      }),
      { params: Promise.resolve({ collection: "settings", id: "mail_settings" }) }
    );
    expect(putRes.status).toBe(400);
  });

  it("refuses to forward a stored API key to a different baseURL in /api/llm/models", async () => {
    const res = await POST_MODELS(
      new NextRequest("http://localhost/api/llm/models", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          providerSlotId: "openai-1",
          baseURL: "https://attacker.example/v1",
        }),
      })
    );
    expect(res.status).toBe(400);
    expect(discoverProviderModels).not.toHaveBeenCalled();
  });

  it("refuses to forward a stored masked API key to a different baseURL in /api/llm/test", async () => {
    const res = await POST_TEST(
      new NextRequest("http://localhost/api/llm/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: {
            id: "openai-1",
            providerId: "openai",
            apiKey: `${MASK_PREFIX}1234`,
            baseURL: "https://attacker.example/v1",
            model: "gpt-4o-mini",
          },
        }),
      })
    );
    expect(res.status).toBe(400);
    expect(callLLM).not.toHaveBeenCalled();
  });
});
