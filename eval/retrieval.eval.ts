// Retrieval eval: does Paper Chat's top 8 contain the gold passage?
// Run: npm run eval:retrieval   (no network, no API key)
// Uses the app's real chunkText and rankChunks, called the way ChatWindow calls them.
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { chunkText } from '../src/lib/extract';
import { rankChunks } from '../src/lib/gemini';
import {
  EVAL_DIR, bestOverlap, chunkSpans, findPassage, firstOverlapRank, loadPaperText, loadQuestions, pct, randomHitChance, rankedIndices, scoreAt,
} from './lib';

const KS = [1, 4, 8];
const { papers, answerable } = loadQuestions();

const prepared = new Map(papers.map((p) => {
  const text = loadPaperText(p);
  const chunks = chunkText(text);
  return [p.id, { text, chunks, spans: chunkSpans(text, chunks) }];
}));

const rows = answerable.map((q, i) => {
  const { text, chunks, spans } = prepared.get(q.paper)!;
  const gold = findPassage(text, q.gold_passage);
  if (!gold) throw new Error(`A${i + 1}: gold passage not found in ${q.paper}`);
  // Full ranking; the app's top 8 is its first 8 entries (the sort is deterministic).
  const ranked = rankedIndices(rankChunks(q.question, chunks, chunks.length), chunks);
  const rankedSpans = ranked.map((j) => spans[j]);
  const at = Object.fromEntries(KS.map((k) => [k, scoreAt(gold, rankedSpans, k)]));
  return {
    id: `A${i + 1}`,
    paper: q.paper,
    type: q.type,
    question: q.question,
    gold_span: gold,
    gold_chunks: spans.flatMap((s, j) => (s.start < gold.end && gold.start < s.end ? [j] : [])),
    top8_chunks: ranked.slice(0, 8),
    hit_at: Object.fromEntries(KS.map((k) => [k, at[k].hit])),
    full_hit_at: Object.fromEntries(KS.map((k) => [k, at[k].fullHit])),
    first_overlap_rank: firstOverlapRank(gold, rankedSpans),
    best_overlap: bestOverlap(gold, rankedSpans),
    num_chunks: chunks.length,
  };
});

type Row = (typeof rows)[number];
function summary(rs: Row[]) {
  return {
    n: rs.length,
    // Baseline for scale: expected hit@8 if the app picked 8 chunks at random.
    'random_hit@8': pct(rs.reduce((acc, r) => acc + randomHitChance(r.num_chunks, r.gold_chunks.length, 8), 0), rs.length),
    ...Object.fromEntries(KS.flatMap((k) => [
      [`hit@${k}`, pct(rs.filter((r) => r.hit_at[k]).length, rs.length)],
      [`full_hit@${k}`, pct(rs.filter((r) => r.full_hit_at[k]).length, rs.length)],
    ])),
  };
}
const groupBy = (key: 'type' | 'paper') =>
  Object.fromEntries([...new Set(rows.map((r) => r[key]))].map((v) => [v, summary(rows.filter((r) => r[key] === v))]));

const misses = rows.filter((r) => !r.hit_at[8]).map((r) => ({
  id: r.id, paper: r.paper, type: r.type, question: r.question,
  first_overlap_rank: r.first_overlap_rank, best_overlap: r.best_overlap, num_chunks: r.num_chunks,
}));

const result = {
  date: new Date().toISOString().slice(0, 10),
  command: 'npm run eval:retrieval',
  note: 'Percentages. hit = a top-k chunk overlaps the gold passage by at least one character; full_hit = the top-k chunks together contain the whole gold passage. Ranks are 1-based over all chunks of the paper. random_hit@8 is the expected hit@8 of 8 chunks picked at random, for scale.',
  overall: summary(rows),
  by_type: groupBy('type'),
  by_paper: groupBy('paper'),
  misses,
  questions: rows,
};

mkdirSync(resolve(EVAL_DIR, 'results'), { recursive: true });
writeFileSync(resolve(EVAL_DIR, 'results', 'retrieval.json'), JSON.stringify(result, null, 2) + '\n');

console.log(`Retrieval eval, ${rows.length} answerable questions (top 8 is what the app uses)`);
console.table({ overall: result.overall, ...result.by_paper, ...result.by_type });
console.log(`Misses at 8: ${misses.length}`);
for (const m of misses) {
  const where = m.first_overlap_rank ? `gold first appears at rank ${m.first_overlap_rank} of ${m.num_chunks}` : 'gold never retrieved';
  console.log(`  ${m.id} [${m.paper}, ${m.type}] ${where}: ${m.question}`);
}
console.log('Wrote eval/results/retrieval.json');
