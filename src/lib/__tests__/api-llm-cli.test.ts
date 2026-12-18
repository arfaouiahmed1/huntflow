import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { settingsRepo } from "@/lib/db";
import { invalidateLLMRouterCache } from "@/lib/llm/router";
import { redactSettings, restoreRedactedSetting } from "@/lib/masking";

const { probeCliMock } = vi.hoisted(() => ({
  probeCliMock: vi.fn(),
}));

vi.mock("@/lib/llm/cliProbe", () => ({
  probeCli: probeCliMock,
}));

import { POST as probePost } from "@/app/api/llm/cli-probe/route";
import { POST as testPost } from "@/app/api/llm/test/route";

beforeEach(() => {
  probeCliMock.mockReset();
  settingsRepo.set("llm_providers", "[]");
  invalidateLLMRouterCache();
});

describe("POST /api/llm/cli-probe", () => {
  it("returns probe result for a supported CLI", async () => {
    probeCliMock.mockResolvedValue({
      cli: "agy",
      installed: true,
      path: "/usr/local/bin/agy",
      version: "1.6.1",
      loggedIn: true,
    });
    const res = await probePost(
      new NextRequest("http://localhost/api/llm/cli-probe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cli: "agy" }),
      }),
    );
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      cli: "agy",
      installed: true,
      path: "/usr/local/bin/agy",
      version: "1.6.1",
      loggedIn: true,
    });
  });

  it("rejects unknown CLI ids and invalid JSON with 400", async () => {
    const badCli = await probePost(
      new NextRequest("http://localhost/api/llm/cli-probe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cli: "bash" }),
      }),
    );
    expect(badCli.status).toBe(400);

    const badJson = await probePost(
      new NextRequest("http://localhost/api/llm/cli-probe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{oops",
      }),
    );
    expect(badJson.status).toBe(400);
    expect(probeCliMock).not.toHaveBeenCalled();
  });
});

describe("POST /api/llm/test for CLI providers", () => {
  it("reports not installed", async () => {
    probeCliMock.mockResolvedValue({
      cli: "claude",
      installed: false,
      path: null,
      version: null,
      loggedIn: null,
    });
    const res = await testPost(
      new NextRequest("http://localhost/api/llm/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: { id: "claude", providerId: "claude", kind: "cli", apiKey: "", model: "" } }),
      }),
    );
    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toMatchObject({
      ok: false,
      code: "CLI_NOT_INSTALLED",
      error: "claude CLI is not installed.",
    });
  });

  it("reports not logged in", async () => {
    probeCliMock.mockResolvedValue({
      cli: "codex",
      installed: true,
      path: "/usr/bin/codex",
      version: "codex-cli 0.179.0",
      loggedIn: false,
    });
    const res = await testPost(
      new NextRequest("http://localhost/api/llm/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ providerId: "codex" }),
      }),
    );
    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toMatchObject({
      ok: false,
      code: "CLI_NOT_LOGGED_IN",
      error: "codex CLI is not logged in.",
    });
  });

  it("reports ok with version for saved CLI slot ids", async () => {
    settingsRepo.set(
      "llm_providers",
      JSON.stringify([
        {
          id: "codex-2",
          providerId: "codex",
          label: "Codex CLI",
          kind: "cli",
          apiKey: "",
          model: "",
          timeoutMs: 45_000,
          enabled: true,
          capabilities: ["json"],
        },
      ]),
    );
    invalidateLLMRouterCache();
    probeCliMock.mockResolvedValue({
      cli: "codex",
      installed: true,
      path: "/usr/bin/codex",
      version: "codex-cli 0.179.0",
      loggedIn: true,
    });

    const res = await testPost(
      new NextRequest("http://localhost/api/llm/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ providerId: "codex-2" }),
      }),
    );
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({
      ok: true,
      providerId: "codex-2",
      version: "codex-cli 0.179.0",
      loggedIn: true,
    });
    expect(probeCliMock).toHaveBeenCalledWith("codex");
  });

  it("preserves CLI provider shape through masking and restore", () => {
    const raw = JSON.stringify([
      {
        id: "agy",
        providerId: "agy",
        label: "Antigravity CLI (agy)",
        kind: "cli",
        apiKey: "",
        model: "",
        timeoutMs: 45_000,
        enabled: true,
        capabilities: ["json"],
      },
    ]);
    const redacted = redactSettings({ llm_providers: raw }).llm_providers;
    expect(JSON.parse(redacted)).toEqual(JSON.parse(raw));
    expect(restoreRedactedSetting("llm_providers", redacted, raw)).toBe(raw);
  });
});
