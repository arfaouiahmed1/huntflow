import { NextRequest } from "next/server";
import { routeError } from "@/lib/errors";
import { resolveChain, callLLM, loadChainFromDb } from "@/lib/llm/router";
import { toLLMProvider, getProvider, isCliProviderId } from "@/lib/llm/providers";
import { probeCli } from "@/lib/llm/cliProbe";
import { isMasked } from "@/lib/masking";

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as {
      providerId?: string;
      model?: string;
      provider?: { id?: string; providerId?: string; apiKey?: string; model?: string; baseURL?: string; kind?: string };
    };
    let chain = resolveChain();

    const requestedId = body.providerId || (body.provider && (body.provider.id || body.provider.providerId)) || "";

    if (requestedId) {
      const stored = loadChainFromDb();
      const matchedStored = stored?.find((p) => p.id === requestedId);
      const canonicalId = body.provider?.providerId || matchedStored?.providerId || requestedId;
      const isCliTarget =
        body.provider?.kind === "cli" ||
        matchedStored?.kind === "cli" ||
        isCliProviderId(canonicalId);

      if (isCliTarget) {
        if (!isCliProviderId(canonicalId)) {
          return Response.json({ ok: false, error: "Unsupported CLI provider." }, { status: 400 });
        }
        const started = Date.now();
        const probe = await probeCli(canonicalId);
        if (!probe.installed) {
          return Response.json(
            { ok: false, error: `${canonicalId} CLI is not installed.`, code: "CLI_NOT_INSTALLED", probe },
            { status: 400 },
          );
        }
        if (probe.loggedIn === false) {
          return Response.json(
            { ok: false, error: `${canonicalId} CLI is not logged in.`, code: "CLI_NOT_LOGGED_IN", probe },
            { status: 400 },
          );
        }
        return Response.json({
          ok: true,
          providerId: requestedId,
          model: body.model || body.provider?.model || matchedStored?.model || "",
          latencyMs: Date.now() - started,
          attempts: 0,
          label: matchedStored?.label ?? getProvider(canonicalId).label,
          version: probe.version,
          loggedIn: probe.loggedIn,
          reply: probe.version
            ? probe.loggedIn === null
              ? `${probe.version} (login not checked)`
              : probe.version
            : "installed",
        });
      }

      let apiKey = body.provider?.apiKey ?? "";
      let reusingStoredKey = false;
      let storedSlot: ReturnType<typeof loadChainFromDb> extends Array<infer T> | null ? T | undefined : undefined;
      if (isMasked(apiKey)) {
        storedSlot = matchedStored;
        apiKey = matchedStored?.apiKey ?? "";
        reusingStoredKey = Boolean(apiKey);
      }
      if (reusingStoredKey && storedSlot) {
        const storedBaseURL = (storedSlot.baseURL || getProvider(storedSlot.providerId || storedSlot.id).baseURL || "").trim();
        const requestedBaseURL = body.provider?.baseURL?.trim() || "";
        if (requestedBaseURL && requestedBaseURL !== storedBaseURL) {
          return Response.json(
            { error: "Re-enter your API key when changing the provider URL." },
            { status: 400 }
          );
        }
      }
      const target = apiKey
        ? toLLMProvider({
            providerId: body.provider?.providerId || requestedId,
            apiKey,
            model: body.model || body.provider?.model || "",
            baseURL: body.provider?.baseURL,
          })
        : chain.find((p) => p.id === requestedId);
      if (!target) {
        return Response.json({ error: "Provider not configured." }, { status: 400 });
      }
      if (!target.apiKey && getProvider(target.providerId || target.id).needsKey) {
        return Response.json({ error: "This provider has no API key yet." }, { status: 400 });
      }
      chain = [{ ...target, model: body.model || body.provider?.model || target.model }];
    } else if (chain.every((p) => !p.apiKey && getProvider(p.providerId || p.id).needsKey)) {
      return Response.json({ error: "No API keys configured — add a provider key first." }, { status: 400 });
    }

    const started = Date.now();
    const result = await callLLM(
      {
        system: "You are a connectivity test. Reply with the single word: OK",
        user: "Ping.",
        maxOutput: 16,
        agent: "llm_test",
      },
      chain
    );
    const provider = chain.find((p) => p.id === result.providerId);
    return Response.json({
      ok: true,
      providerId: result.providerId,
      model: result.model,
      latencyMs: Date.now() - started,
      attempts: result.attempts,
      label: provider?.label ?? result.providerId,
      reply: result.text.trim().slice(0, 60),
    });
  } catch (err) {
    return routeError(err);
  }
}
