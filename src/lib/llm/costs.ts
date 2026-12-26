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

/** Anthropic prices differ too much between models for one figure per provider. */
const ANTHROPIC_MODEL_PRICES: [RegExp, { in: number; out: number }][] = [
  [/haiku-5/, { in: 0.1, out: 0.5 }],
  [/haiku/, { in: 1, out: 5 }],
  [/sonnet-5/, { in: 2, out: 10 }],
  [/opus-5-[56]/, { in: 4, out: 20 }],
  [/opus/, { in: 5, out: 25 }],
  [/fable|mythos/, { in: 10, out: 50 }],
];

export interface CacheUsage {
  model?: string;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
}

/** `promptTokens` is the whole prompt; the cached parts inside it are priced separately. */
export function estimateCost(
  providerId: string | undefined,
  promptTokens: number,
  completionTokens: number,
  cache: CacheUsage = {}
): number | null {
  if (providerId === "ollama" || providerId === "custom") return 0;
  const key = providerId ?? "";
  let price: { in: number; out: number } | null = Object.hasOwn(PRICES, key) ? PRICES[key] : FALLBACK;
  if (key === "anthropic" && cache.model) {
    price = ANTHROPIC_MODEL_PRICES.find(([pattern]) => pattern.test(cache.model!))?.[1] ?? price;
  }
  if (price === null) return null;
  const read = cache.cacheReadTokens ?? 0;
  const write = cache.cacheWriteTokens ?? 0;
  // Anthropic reads cost a tenth and writes a quarter more. Elsewhere the read discount varies,
  // so half price is assumed: a budget should overstate rather than understate.
  const input = Math.max(0, promptTokens - read - write) + write * 1.25 + read * (key === "anthropic" ? 0.1 : 0.5);
  return (input / 1_000_000) * price.in + (completionTokens / 1_000_000) * price.out;
}
