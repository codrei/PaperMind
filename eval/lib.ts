// Shared helpers for the eval scripts. Pure functions, no network, unit tested
// in tests/eval.test.ts.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export interface Paper { id: string; title: string; text_file: string }
export interface Answerable { paper: string; type: string; question: string; reference_answer: string; gold_passage: string }
export interface Unanswerable { paper: string; question: string; why_unanswerable: string; absent_terms: string[] }
export interface Span { start: number; end: number } // end is exclusive

export const EVAL_DIR = resolve('eval');

export function loadQuestions() {
  return JSON.parse(readFileSync(resolve(EVAL_DIR, 'questions.json'), 'utf8')) as {
    papers: Paper[]; answerable: Answerable[]; unanswerable: Unanswerable[];
  };
}

/** The paper text exactly as the app chunks it (extractFileText trims before chunkText). */
export function loadPaperText(paper: Paper): string {
  return readFileSync(resolve(EVAL_DIR, paper.text_file), 'utf8').trim();
}

/**
 * Character span of `passage` in `text`. Runs of whitespace match any run of
 * whitespace, because the gold passages were checked with whitespace collapsed.
 */
export function findPassage(text: string, passage: string): Span | null {
  const words = passage.trim().split(/\s+/).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const m = new RegExp(words.join('\\s+')).exec(text);
  return m ? { start: m.index, end: m.index + m[0].length } : null;
}

/**
 * Span of each chunk from chunkText(text, size, overlap): chunk i starts at
 * i * (size - overlap). Each span is checked against the text, so a change to
 * chunkText's behaviour fails loudly here instead of skewing the numbers.
 */
export function chunkSpans(text: string, chunks: string[], size = 1000, overlap = 200): Span[] {
  return chunks.map((chunk, i) => {
    const start = i * (size - overlap);
    if (text.slice(start, start + chunk.length) !== chunk) {
      throw new Error(`chunk ${i} is not at offset ${start}; chunkText no longer matches the eval's offset rule`);
    }
    return { start, end: start + chunk.length };
  });
}

/**
 * rankChunks returns chunk strings. Map them back to positions; identical
 * chunks take the next unused position (rankChunks keeps paper order on ties).
 */
export function rankedIndices(ranked: string[], chunks: string[]): number[] {
  const used = new Set<number>();
  return ranked.map((content) => {
    const i = chunks.findIndex((c, j) => c === content && !used.has(j));
    if (i < 0) throw new Error('ranked chunk not found among the chunks');
    used.add(i);
    return i;
  });
}

export function overlap(a: Span, b: Span): number {
  return Math.max(0, Math.min(a.end, b.end) - Math.max(a.start, b.start));
}

/** True when the spans together cover every character of `gold`. */
export function covers(gold: Span, spans: Span[]): boolean {
  let reached = gold.start;
  for (const s of [...spans].sort((a, b) => a.start - b.start)) {
    if (s.start > reached) break;
    reached = Math.max(reached, s.end);
  }
  return reached >= gold.end;
}

/**
 * Score one question against chunk spans in ranked order.
 * hit: some chunk in the top k overlaps the gold passage by at least one character.
 * fullHit: the top k chunks together contain the whole gold passage.
 */
export function scoreAt(gold: Span, rankedSpans: Span[], k: number) {
  const top = rankedSpans.slice(0, k);
  return { hit: top.some((s) => overlap(s, gold) > 0), fullHit: covers(gold, top) };
}

/** 1-based rank of the first chunk (in the full ranking) that overlaps the gold passage. */
export function firstOverlapRank(gold: Span, rankedSpans: Span[]): number | null {
  const i = rankedSpans.findIndex((s) => overlap(s, gold) > 0);
  return i < 0 ? null : i + 1;
}

/** Rank (1-based, full ranking) and size of the chunk with the largest overlap with the gold passage. */
export function bestOverlap(gold: Span, rankedSpans: Span[]): { rank: number; chars: number } | null {
  let best: { rank: number; chars: number } | null = null;
  rankedSpans.forEach((s, i) => {
    const chars = overlap(s, gold);
    if (chars > 0 && (!best || chars > best.chars)) best = { rank: i + 1, chars };
  });
  return best;
}

/** Chance that k chunks picked at random from n include at least one of the g gold chunks: 1 - C(n-g, k) / C(n, k). */
export function randomHitChance(n: number, g: number, k: number): number {
  let miss = 1;
  for (let i = 0; i < Math.min(k, n); i++) miss *= Math.max(0, n - g - i) / (n - i);
  return 1 - miss;
}

export const pct = (n: number, d: number) => (d ? Math.round((1000 * n) / d) / 10 : 0);

/**
 * Parse a judge verdict strictly: a JSON object with a boolean for each key and
 * a string `reason`. A code fence around the JSON is tolerated. Throws otherwise.
 */
export function parseVerdict(raw: string, keys: string[]): Record<string, boolean | string> {
  const body = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  const v = JSON.parse(body) as Record<string, unknown>;
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('verdict is not a JSON object');
  for (const k of keys) if (typeof v[k] !== 'boolean') throw new Error(`verdict field "${k}" is not true or false`);
  if (typeof v.reason !== 'string') throw new Error('verdict has no reason');
  return Object.fromEntries([...keys, 'reason'].map((k) => [k, v[k] as boolean | string]));
}
