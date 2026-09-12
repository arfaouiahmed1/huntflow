import { beforeEach, describe, expect, it, vi } from "vitest";
import { fetchVaultStatus } from "@/hooks/useVaultStatus";

beforeEach(() => {
  globalThis.fetch = vi.fn();
});

describe("fetchVaultStatus", () => {
  it("reports ready with doc count when the vault holds documents", async () => {
    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({ docs: [{ id: "a" }, { id: "b" }], stats: { docs: 2, chunks: 9 } }),
    })) as unknown as typeof fetch;
    await expect(fetchVaultStatus()).resolves.toEqual({ state: "ready", docs: 2, chunks: 9 });
  });

  it("reports empty when the vault holds no documents", async () => {
    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({ docs: [], stats: { docs: 0, chunks: 0 } }),
    })) as unknown as typeof fetch;
    await expect(fetchVaultStatus()).resolves.toEqual({ state: "empty", docs: 0, chunks: 0 });
  });

  it("reports unavailable on HTTP errors and network failures", async () => {
    globalThis.fetch = vi.fn(async () => ({ ok: false, json: async () => ({}) })) as unknown as typeof fetch;
    await expect(fetchVaultStatus()).resolves.toEqual({ state: "unavailable", docs: 0, chunks: 0 });
    globalThis.fetch = vi.fn(async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    await expect(fetchVaultStatus()).resolves.toEqual({ state: "unavailable", docs: 0, chunks: 0 });
  });
});
