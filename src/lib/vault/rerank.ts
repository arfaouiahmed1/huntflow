/**
 * Hybrid vault reranker — deterministic, no external models.
 * Scoring components:
 *  - BM25-style term frequency + inverse document frequency + saturation
 *  - Exact phrase match boost (weighted higher)
 *  - Keyword density & positional proximity (terms close together)
 *  - Length normalization penalty (short/bloated chunks)
 *  - Original vector / RRF score fusion
 *  - Clean 160-char excerpt around best query-term hit
 */

export interface ChunkProvenance {
  docName: string;
  chunkIndex: number;
  similarity: number;
  excerpt: string;
}

export interface RerankedVaultChunk {
  id: string;
  docId: string;
  docName: string;
  chunkIndex: number;
  text: string;
  score: number;
  provenance: ChunkProvenance;
}

const STOP_WORDS = new Set([
  "a",
  "an",
  "and",
  "are",
  "as",
  "at",
  "be",
  "by",
  "for",
  "from",
  "in",
  "is",
  "it",
  "of",
  "on",
  "or",
  "that",
  "the",
  "this",
  "to",
  "with",
]);

const K1 = 1.2;
const B = 0.75;
const PHRASE_BOOST_BASE = 4.0;
const PHRASE_BOOST_MULTI_TERM_EXTRA = 2.0;
const DENSITY_WEIGHT = 1.8;
const PROXIMITY_WEIGHT = 2.2;
const LEXICAL_FUSION_WEIGHT = 0.62;
const ORIGINAL_FUSION_WEIGHT = 0.38;
const LENGTH_PENALTY_STRENGTH = 0.55;
const EXCERPT_LEN = 160;

function tokenizeForRerank(text: string): string[] {
  const lowered = text.toLowerCase();
  const rawMatches = lowered.match(/[\p{L}\p{N}+#.-]+/gu) ?? [];
  const cleaned: string[] = [];
  for (const term of rawMatches) {
    const stripped = term.replace(/^[.-]+|[.-]+$/g, "");
    if (stripped.length > 1 && !STOP_WORDS.has(stripped)) cleaned.push(stripped);
  }
  return cleaned;
}

function normalizePhrase(text: string): string {
  const trimmed = text.trim();
  const lower = trimmed.toLowerCase();
  const collapsed = lower.replace(/\s+/g, " ");
  return collapsed;
}

function extractExcerpt(
  text: string,
  queryLower: string,
  queryTerms: string[],
  maxLen: number = EXCERPT_LEN
): string {
  if (!text) return "";
  const cleanedText = text.replace(/\s+/g, " ").trim();
  if (!cleanedText) return "";
  if (cleanedText.length <= maxLen) return cleanedText;

  const lower = text.toLowerCase();
  let bestIdx = -1;
  let bestTerm = "";

  if (queryLower.length > 3) {
    const phraseIdx = lower.indexOf(queryLower);
    if (phraseIdx !== -1) {
      bestIdx = phraseIdx;
      bestTerm = queryLower;
    }
  }

  if (bestIdx === -1 && queryTerms.length) {
    let earliest = Infinity;
    for (const term of queryTerms) {
      const idx = lower.indexOf(term);
      if (idx !== -1 && idx < earliest) {
        earliest = idx;
        bestIdx = idx;
        bestTerm = term;
      }
    }
    if (bestIdx === -1) {
      const rawWords = queryLower.split(/\s+/).filter((w) => w.length > 2);
      for (const w of rawWords) {
        const idx = lower.indexOf(w);
        if (idx !== -1 && idx < earliest) {
          earliest = idx;
          bestIdx = idx;
          bestTerm = w;
        }
      }
    }
  }

  if (bestIdx === -1) {
    return cleanedText.slice(0, maxLen).trim();
  }

  const half = Math.floor(maxLen / 2);
  const termCenter = bestIdx + Math.floor(bestTerm.length / 2);
  let start = Math.max(0, termCenter - half);
  let end = start + maxLen;

  if (end > text.length) {
    end = text.length;
    start = Math.max(0, end - maxLen);
  }

  let excerpt = text.slice(start, end).replace(/\s+/g, " ").trim();

  if (excerpt.length > maxLen) {
    excerpt = excerpt.slice(0, maxLen).trim();
  }

  const hasBefore = start > 0;
  const hasAfter = end < text.length;
  if (hasBefore || hasAfter) {
    const prefix = hasBefore ? "…" : "";
    const suffix = hasAfter ? "…" : "";
    const reserve = prefix.length + suffix.length;
    if (excerpt.length + reserve > maxLen) {
      excerpt = excerpt.slice(0, maxLen - reserve).trimEnd();
    }
    excerpt = prefix + excerpt + suffix;
  }

  return excerpt;
}

/** Return a whitespace-normalized excerpt window centered on the query match. */
export function extractCenteredWindow(text: string, query: string, maxLen: number = 800): string {
  const normalizedQuery = normalizePhrase(query);
  const queryTerms = [...new Set(tokenizeForRerank(normalizedQuery))];
  return extractExcerpt(text, normalizedQuery, queryTerms, Math.max(40, maxLen));
}

function proximityRatio(tokens: string[], queryTerms: string[]): number {
  const matchedTerms = queryTerms.filter((t) => tokens.includes(t));
  if (matchedTerms.length < 2) return 0;

  const positions: Array<{ pos: number; term: string }> = [];
  tokens.forEach((tok, idx) => {
    if (matchedTerms.includes(tok)) positions.push({ pos: idx, term: tok });
  });

  const need = new Set(matchedTerms).size;
  let bestWindow = Infinity;
  let left = 0;
  const count = new Map<string, number>();
  let have = 0;

  for (let right = 0; right < positions.length; right++) {
    const term = positions[right].term;
    const prev = count.get(term) ?? 0;
    count.set(term, prev + 1);
    if (prev === 0) have++;

    while (have === need && left <= right) {
      const windowSize = positions[right].pos - positions[left].pos + 1;
      if (windowSize < bestWindow) bestWindow = windowSize;
      const leftTerm = positions[left].term;
      const leftCount = count.get(leftTerm) ?? 1;
      if (leftCount === 1) {
        count.set(leftTerm, 0);
        have--;
      } else {
        count.set(leftTerm, leftCount - 1);
      }
      left++;
    }
  }

  if (!Number.isFinite(bestWindow) || bestWindow === Infinity) return 0;
  return matchedTerms.length / bestWindow;
}

export interface RerankOptions {
  expandedQueries?: string[];
  corpusDocFreq?: Map<string, number>;
  corpusSize?: number;
}

export function rerankVaultChunks<
  T extends {
    id: string;
    docId?: string;
    docName?: string;
    chunkIndex?: number;
    text?: string;
    score?: number;
  },
>(
  query: string,
  candidates: T[],
  limit?: number,
  options?: RerankOptions
): Array<T & { rerankScore: number; provenance: ChunkProvenance }> {
  if (!candidates.length) return [];
  const normalizedQuery = normalizePhrase(query);
  const effectiveLimit =
    typeof limit === "number" && Number.isFinite(limit) && limit >= 0
      ? Math.min(Math.floor(limit), candidates.length)
      : candidates.length;

  if (effectiveLimit === 0) return [];

  const queryTerms = [...new Set(tokenizeForRerank(normalizedQuery))];
  const expandedTermSet = new Set<string>();
  for (const eq of options?.expandedQueries ?? []) {
    for (const term of tokenizeForRerank(normalizePhrase(eq))) {
      if (!queryTerms.includes(term)) expandedTermSet.add(term);
    }
  }
  const expandedTerms = [...expandedTermSet];
  const hasMeaningfulQuery = queryTerms.length > 0 || expandedTerms.length > 0;

  interface ScoredInternal {
    candidate: T;
    tokens: string[];
    lowerText: string;
    bm25: number;
    phraseBoost: number;
    densityBoost: number;
    proximityBoost: number;
    rawLexical: number;
    originalScore: number;
    originalBoost: number;
    lengthPenalty: number;
    rerankScore: number;
    excerpt: string;
  }

  const tokenized = candidates.map((c) => {
    const text = c.text ?? "";
    return {
      candidate: c,
      tokens: tokenizeForRerank(text),
      lowerText: text.toLowerCase(),
      text,
    };
  });

  const avgLen =
    tokenized.reduce((sum, t) => sum + t.tokens.length, 0) / tokenized.length || 1;

  const docFreq = new Map<string, number>();
  if (hasMeaningfulQuery) {
    for (const term of [...queryTerms, ...expandedTerms]) {
      const corpusDf = options?.corpusDocFreq?.get(term);
      if (typeof corpusDf === "number" && Number.isFinite(corpusDf)) {
        docFreq.set(term, corpusDf);
        continue;
      }
      let df = 0;
      for (const tc of tokenized) {
        if (tc.tokens.includes(term)) df++;
      }
      docFreq.set(term, df);
    }
  }

  const N = Math.max(candidates.length, options?.corpusSize ?? candidates.length);

  const preScored = tokenized.map((tc) => {
    const { candidate, tokens, lowerText, text } = tc;

    const freq = new Map<string, number>();
    for (const tok of tokens) freq.set(tok, (freq.get(tok) ?? 0) + 1);

    let bm25 = 0;
    let matchedUnique = 0;
    if (queryTerms.length) {
      for (const term of queryTerms) {
        const tf = freq.get(term) ?? 0;
        if (!tf) continue;
        matchedUnique++;
        const df = docFreq.get(term) ?? 0;
        const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
        const lenNorm = tf + K1 * (1 - B + B * (tokens.length / avgLen));
        const termScore = idf * ((tf * (K1 + 1)) / lenNorm);
        bm25 += termScore;
      }
    }
    if (expandedTerms.length) {
      for (const term of expandedTerms) {
        const tf = freq.get(term) ?? 0;
        if (!tf) continue;
        const df = docFreq.get(term) ?? 0;
        const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
        const lenNorm = tf + K1 * (1 - B + B * (tokens.length / avgLen));
        bm25 += 0.5 * idf * ((tf * (K1 + 1)) / lenNorm);
      }
    }

    let phraseBoost = 0;
    if (normalizedQuery.length > 2 && lowerText.includes(normalizedQuery)) {
      const extra = queryTerms.length > 1 ? PHRASE_BOOST_MULTI_TERM_EXTRA : 0;
      phraseBoost = PHRASE_BOOST_BASE + extra;
      phraseBoost += bm25 * 0.15;
    }

    let densityBoost = 0;
    if (queryTerms.length) {
      const density = matchedUnique / queryTerms.length;
      densityBoost = density * DENSITY_WEIGHT;
      if (matchedUnique === queryTerms.length && queryTerms.length > 1) {
        densityBoost += 0.6;
      }
    }

    let proximityBoost = 0;
    if (queryTerms.length) {
      const ratio = proximityRatio(tokens, queryTerms);
      proximityBoost = ratio * PROXIMITY_WEIGHT;
    }

    const originalScore =
      typeof candidate.score === "number" && Number.isFinite(candidate.score)
        ? Math.max(0, candidate.score)
        : 0;
    const rawLexical = bm25 + phraseBoost + densityBoost + proximityBoost;

    const len = tokens.length || 1;
    const ratio = len / avgLen;
    const deviation = Math.abs(Math.log(ratio));
    const bloatFactor = len > avgLen * 2 ? (len / avgLen) * 0.4 : 0;
    const lengthPenalty = 1 / (1 + (deviation + bloatFactor) * LENGTH_PENALTY_STRENGTH);

    const excerpt = extractExcerpt(text, normalizedQuery, [...queryTerms, ...expandedTerms]);

    return {
      candidate,
      tokens,
      lowerText,
      bm25,
      phraseBoost,
      densityBoost,
      proximityBoost,
      rawLexical,
      originalScore,
      lengthPenalty,
      excerpt,
    };
  });

  const maxLexical = Math.max(...preScored.map((s) => s.rawLexical), 0);
  const maxOrig = Math.max(...preScored.map((s) => s.originalScore), 0);

  const scored: ScoredInternal[] = preScored.map((item) => {
    const normLexical = maxLexical > 0 ? item.rawLexical / maxLexical : 0;
    const normOrig = maxOrig > 0 ? item.originalScore / maxOrig : 0;
    const originalBoost = normOrig * ORIGINAL_FUSION_WEIGHT;
    const withoutPenalty = normLexical * LEXICAL_FUSION_WEIGHT + originalBoost;
    const rerankScore = withoutPenalty * item.lengthPenalty;
    return {
      ...item,
      originalBoost,
      rerankScore,
    };
  });

  scored.sort((a, b) => {
    if (b.rerankScore !== a.rerankScore) return b.rerankScore - a.rerankScore;
    const aOrig = a.candidate.score ?? 0;
    const bOrig = b.candidate.score ?? 0;
    if (bOrig !== aOrig) return bOrig - aOrig;
    return a.candidate.id.localeCompare(b.candidate.id);
  });

  const top = scored.slice(0, effectiveLimit);
  const maxScore = Math.max(...top.map((s) => s.rerankScore), 0);

  return top.map((s) => {
    const c = s.candidate;
    const docName = c.docName ?? c.docId ?? "unknown";
    const chunkIndex =
      typeof c.chunkIndex === "number" && Number.isFinite(c.chunkIndex) ? c.chunkIndex : 0;
    const similarity = maxScore > 0 ? s.rerankScore / maxScore : 0;
    const provenance: ChunkProvenance = {
      docName,
      chunkIndex,
      similarity,
      excerpt: s.excerpt,
    };
    return {
      ...c,
      rerankScore: s.rerankScore,
      provenance,
    };
  });
}
