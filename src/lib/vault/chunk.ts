import { estimateTokens } from "@/lib/llm/tokens";

export interface Chunk {
  text: string;
  tokens: number;
}

const CHUNK_TOKENS = 700;
const OVERLAP_TOKENS = 90;

function chunkWords(text: string): Chunk[] {
  const words = text.split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const chunks: Chunk[] = [];
  let start = 0;

  while (start < words.length) {
    const slice: string[] = [];
    let tokens = 0;
    let i = start;
    while (i < words.length && tokens < CHUNK_TOKENS) {
      const w = words[i];
      const wTokens = Math.max(1, estimateTokens(w));
      if (wTokens > CHUNK_TOKENS) {
        if (slice.length === 0) slice.push(w);
        i++;
        break;
      }
      if (tokens + wTokens > CHUNK_TOKENS) break;
      tokens += wTokens;
      slice.push(w);
      i++;
    }
    if (slice.length === 0) break;
    const chunkStr = slice.join(" ");
    chunks.push({ text: chunkStr, tokens: estimateTokens(chunkStr) });
    if (i >= words.length) break;

    let overlapTokens = 0;
    let backtrackWords = 0;
    const maxBacktrack = Math.floor((i - start) / 2);
    for (let j = i - 1; j > start && backtrackWords < maxBacktrack; j--) {
      const wTok = Math.max(1, estimateTokens(words[j]));
      if (overlapTokens + wTok > OVERLAP_TOKENS && backtrackWords > 0) break;
      overlapTokens += wTok;
      backtrackWords += 1;
      if (overlapTokens >= OVERLAP_TOKENS) break;
    }
    const minAdvance = Math.max(1, Math.ceil((i - start) / 2));
    start = Math.max(start + minAdvance, i - backtrackWords);
  }

  return chunks;
}

/**
 * Splits text into overlapping token-sized chunks. Multi-line documents preserve
 * paragraph, heading, and bullet boundaries when packing chunks; single-line text
 * uses token-aware word windowing with bounded overlap.
 */
export function chunkText(text: string): Chunk[] {
  if (!text.trim()) return [];
  if (!text.includes("\n")) return chunkWords(text);

  const rawBlocks = text
    .replace(/\r\n/g, "\n")
    .split(/\n{2,}|(?=\n(?:#{1,6}\s|[-*•]\s))/)
    .map((b) => b.trim())
    .filter(Boolean);
  if (rawBlocks.length <= 1) return chunkWords(text);

  const chunks: Chunk[] = [];
  let current: string[] = [];
  let currentTokens = 0;

  const flush = () => {
    if (!current.length) return;
    const joined = current.join("\n\n");
    chunks.push({ text: joined, tokens: estimateTokens(joined) });
  };

  for (const block of rawBlocks) {
    const bTokens = Math.max(1, estimateTokens(block));
    if (bTokens > CHUNK_TOKENS) {
      flush();
      current = [];
      currentTokens = 0;
      chunks.push(...chunkWords(block));
      continue;
    }
    if (current.length && currentTokens + bTokens > CHUNK_TOKENS) {
      flush();
      const overlap: string[] = [];
      let overlapTok = 0;
      for (let j = current.length - 1; j >= 0 && overlapTok < OVERLAP_TOKENS; j--) {
        const tok = Math.max(1, estimateTokens(current[j]));
        if (overlap.length && overlapTok + tok > OVERLAP_TOKENS) break;
        overlap.unshift(current[j]);
        overlapTok += tok;
      }
      current = overlap;
      currentTokens = overlapTok;
      while (current.length && currentTokens + bTokens > CHUNK_TOKENS) {
        const removed = current.shift()!;
        currentTokens -= Math.max(1, estimateTokens(removed));
      }
    }
    current.push(block);
    currentTokens += bTokens;
  }
  flush();

  return chunks;
}
