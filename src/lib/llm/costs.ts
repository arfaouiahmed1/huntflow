/** Approximate USD per 1M tokens for completion calls, keyed by canonical providerId. */
const PRICES: Record<string, { in: number; out: number } | null> = {
  openrouter: { in: 0.25, out: 1.0 },
  gemini: { in: 0.3, out: 2.5 },
  anthropic: { in: 3.0, out: 15.0 },
  openai: { in: 0.15, out: 0.6 },
  groq: { in: 0.15, out: 0.6 },
  mistral: { in: 0.2, out: 0.6 },
  deepseek: { in: 0.27, out: 1.1 },
  together: { in: 0.2, out: 0.6 },
  xai: { in: 0.15, out: 0.6 },
  // No documented pricing in the provider catalog; return null instead of guessing.
  cerebras: null,
  fireworks: null,
  perplexity: null,
  nvidia: null,
  // Subscription CLIs are not billed per token; return null instead of guessing.
  claude: null,
  codex: null,
  agy: null,
  opencode: null,
};

const FALLBACK = { in: 0.25, out: 1.0 };

export function estimateCost(
  providerId: string | undefined,
  promptTokens: number,
  completionTokens: number
): number | null {
  if (providerId === "ollama" || providerId === "custom") return 0;
  const key = providerId ?? "";
  if (Object.hasOwn(PRICES, key)) {
    const p = PRICES[key];
    if (p === null) return null;
    return (promptTokens / 1_000_000) * p.in + (completionTokens / 1_000_000) * p.out;
  }
  return (promptTokens / 1_000_000) * FALLBACK.in + (completionTokens / 1_000_000) * FALLBACK.out;
}
