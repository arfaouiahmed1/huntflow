"use client";

import { useCallback, useEffect, useState } from "react";

export type VaultStatusState = "loading" | "ready" | "empty" | "unavailable";

export interface VaultStatus {
  state: VaultStatusState;
  docs: number;
  chunks: number;
}

const INITIAL: VaultStatus = { state: "loading", docs: 0, chunks: 0 };

/** Pure, testable fetch of vault inventory. Never throws. */
export async function fetchVaultStatus(): Promise<VaultStatus> {
  try {
    const res = await fetch("/api/vault", { cache: "no-store" });
    if (!res.ok) return { state: "unavailable", docs: 0, chunks: 0 };
    const data = (await res.json()) as {
      docs?: unknown[];
      stats?: { docs?: number; chunks?: number };
    };
    const docs = Array.isArray(data.docs)
      ? data.docs.length
      : typeof data.stats?.docs === "number"
        ? data.stats.docs
        : 0;
    const chunks = typeof data.stats?.chunks === "number" ? data.stats.chunks : 0;
    return docs > 0
      ? { state: "ready", docs, chunks }
      : { state: "empty", docs: 0, chunks };
  } catch {
    return { state: "unavailable", docs: 0, chunks: 0 };
  }
}

export function useVaultStatus(): VaultStatus & { refresh: () => void } {
  const [status, setStatus] = useState<VaultStatus>(INITIAL);
  const load = useCallback(() => {
    let live = true;
    void fetchVaultStatus().then((s) => {
      if (live) setStatus(s);
    });
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => load(), [load]);
  const refresh = useCallback(() => {
    load();
  }, [load]);
  return { ...status, refresh };
}
