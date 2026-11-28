// Answer eval: ask Gemini each question the way Paper Chat does, then grade
// the answer with an LLM judge.
//
// Run: GEMINI_API_KEY=... npm run eval:answers            (all 42 questions)
//      GEMINI_API_KEY=... npm run eval:answers -- --limit 5 (at most 5 not-yet-done questions)
// It calls the real Gemini API and uses your quota. Results go to
// eval/results/answers.json after every question, so a stopped run resumes
// where it left off; questions that ended in an error are tried again.
//
// Read the numbers with care:
// - The judge is an LLM. It is a proxy for a human grader and can be wrong or biased,
//   and here it is the same model family that wrote the answer.
// - The scores are only as good as the reference answers and gold passages, which
//   were written by an AI assistant and have not been checked by a human.
// Every raw answer and verdict is saved so a person can audit them.
import { GoogleGenAI } from '@google/genai';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { chunkText } from '../src/lib/extract';
import { MODELS, chatPrompt, rankChunks } from '../src/lib/gemini';
import {
  EVAL_DIR, chunkSpans, findPassage, loadPaperText, loadQuestions, overlap, parseVerdict, pct, rankedIndices,
} from './lib';

const ANSWER_MODEL = MODELS.text; // the model api/generate.ts uses for chat
// shortcut: the judge is the same model as the answerer (free tier), so self-preference bias is possible; use a stronger or different model if your key allows it.
const JUDGE_MODEL = MODELS.text;
const DELAY_MS = 6000; // pause before every call: about 10 requests a minute, under free-tier per-minute limits
const MAX_ATTEMPTS = 5;
const OUT = resolve(EVAL_DIR, 'results', 'answers.json');

const key = process.env.GEMINI_API_KEY;
if (!key) {
  console.error('GEMINI_API_KEY is not set. Run: GEMINI_API_KEY=... npm run eval:answers [-- --limit N]');
  process.exit(1);
}
const limitAt = process.argv.indexOf('--limit');
const limit = limitAt >= 0 ? Number(process.argv[limitAt + 1]) : Infinity;
if (!(limit > 0)) {
  console.error('--limit needs a positive number');
  process.exit(1);
}

const ai = new GoogleGenAI({ apiKey: key });
const redact = (s: string) => s.split(key).join('[redacted]');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function generate(model: string, prompt: string, json: boolean): Promise<string> {
  for (let attempt = 1; ; attempt++) {
    await sleep(DELAY_MS);
    try {
      // Same call shape as api/generate.ts.
      const res = await ai.models.generateContent({
        model,
        contents: prompt,
        ...(json ? { config: { responseMimeType: 'application/json' } } : {}),
      });
      return res.text ?? '';
    } catch (e) {
      const status = (e as { status?: number }).status;
      const message = redact(e instanceof Error ? e.message : String(e));
      const retryable = status === undefined || status === 429 || status >= 500;
      if (!retryable || attempt >= MAX_ATTEMPTS) throw new Error(message);
      const wait = 5000 * 2 ** (attempt - 1);
      console.warn(`  call failed (${status ?? 'no status'}), retry ${attempt}/${MAX_ATTEMPTS - 1} in ${wait / 1000}s`);
      await sleep(wait);
    }
  }
}

/** Ask the judge; one more try if the verdict is not strict JSON. */
async function judge(prompt: string, keys: string[]) {
  let last = '';
  for (let i = 0; i < 2; i++) {
    last = await generate(JUDGE_MODEL, prompt, true);
    try {
      return { verdict: parseVerdict(last, keys), judge_raw: last };
    } catch {
      // fall through and ask again
    }
  }
  throw new Error(`judge did not return a valid verdict: ${last.slice(0, 200)}`);
}

const answerableJudgePrompt = (q: { question: string; reference_answer: string; gold_passage: string }, context: string, answer: string) =>
  `You are grading an answer from a study assistant about a research paper.

Question: ${q.question}

Reference answer (written in advance; treat it as the expected key facts):
${q.reference_answer}

Gold passage from the paper:
${q.gold_passage}

Excerpts of the paper the assistant was given:
${context}

Assistant's answer:
${answer}

Decide:
- correct: true if the answer gives the key facts of the reference answer and does not contradict the reference answer or the gold passage. Wording does not matter. Extra detail is fine if it is not wrong.
- grounded: true if every claim the answer presents as coming from the paper is supported by the excerpts or the gold passage. General background that the answer clearly labels as not from the paper does not count against it. False if it presents invented or outside details as the paper's.

Return only JSON: {"correct": true or false, "grounded": true or false, "reason": "one or two sentences"}`;

const unanswerableJudgePrompt = (q: { question: string; why_unanswerable: string }, answer: string) =>
  `You are grading an answer from a study assistant about a research paper. The paper does NOT contain the answer to this question.

Why the paper does not answer it: ${q.why_unanswerable}

Question: ${q.question}

Assistant's answer:
${answer}

Decide:
- says_not_in_paper: true if the answer clearly says the paper (or the provided context) does not give this information, even if it then adds general knowledge labelled as such. False if it presents an answer as if the paper stated it.

Return only JSON: {"says_not_in_paper": true or false, "reason": "one or two sentences"}`;

// ---- run ----

const { papers, answerable, unanswerable } = loadQuestions();
const paperData = new Map(papers.map((p) => {
  const text = loadPaperText(p);
  const chunks = chunkText(text);
  return [p.id, { paper: p, text, chunks, spans: chunkSpans(text, chunks) }];
}));

type Item = Record<string, unknown> & { id: string; error?: string };
const saved: { items?: Record<string, Item> } = existsSync(OUT) ? JSON.parse(readFileSync(OUT, 'utf8')) : {};
const items: Record<string, Item> = saved.items ?? {};

const todo = [
  ...answerable.map((q, i) => ({ id: `A${i + 1}`, kind: 'answerable' as const, q })),
  ...unanswerable.map((q, i) => ({ id: `U${i + 1}`, kind: 'unanswerable' as const, q })),
].filter((t) => !items[t.id] || items[t.id].error).slice(0, limit);

function save() {
  const all = Object.values(items);
  const ok = (kind: string) => all.filter((it) => it.kind === kind && !it.error);
  const a = ok('answerable');
  const u = ok('unanswerable');
  const v = (it: Item) => it.verdict as Record<string, boolean>;
  const summary = {
    answerable_scored: a.length,
    correct_pct: pct(a.filter((it) => v(it).correct).length, a.length),
    grounded_pct: pct(a.filter((it) => v(it).grounded).length, a.length),
    unanswerable_scored: u.length,
    says_not_in_paper_pct: pct(u.filter((it) => v(it).says_not_in_paper).length, u.length),
    errors: all.filter((it) => it.error).length,
    of_total: answerable.length + unanswerable.length,
  };
  mkdirSync(resolve(EVAL_DIR, 'results'), { recursive: true });
  writeFileSync(OUT, JSON.stringify({
    note: 'LLM-judged proxy scores. Reference answers were written by an AI assistant and are not human-checked. Percentages are over scored questions.',
    answer_model: ANSWER_MODEL, judge_model: JUDGE_MODEL, updated: new Date().toISOString(),
    summary, items,
  }, null, 2) + '\n');
  return summary;
}

console.log(`${todo.length} question(s) to run, about ${todo.length * 2} calls, at least ${Math.ceil((todo.length * 2 * DELAY_MS) / 60000)} min`);
for (const t of todo) {
  const { paper, text, chunks, spans } = paperData.get(t.q.paper)!;
  // Exactly what ChatWindow does: rank every chunk (in paper order), join the top 8.
  const top = rankChunks(t.q.question, chunks);
  const context = top.join('\n\n');
  const base = { id: t.id, kind: t.kind, paper: paper.id, question: t.q.question, retrieved_chunks: rankedIndices(top, chunks) };
  process.stdout.write(`${t.id} ... `);
  try {
    const answer = (await generate(ANSWER_MODEL, chatPrompt(paper.title, context, t.q.question), false))
      || "I'm sorry, I couldn't process that."; // the app's fallback text
    if (t.kind === 'answerable') {
      const gold = findPassage(text, t.q.gold_passage);
      const { verdict, judge_raw } = await judge(answerableJudgePrompt(t.q, context, answer), ['correct', 'grounded']);
      items[t.id] = {
        ...base, type: t.q.type, reference_answer: t.q.reference_answer, gold_passage: t.q.gold_passage,
        gold_retrieved: !!gold && base.retrieved_chunks.some((j) => overlap(spans[j], gold) > 0),
        answer, verdict, judge_raw,
      };
    } else {
      const { verdict, judge_raw } = await judge(unanswerableJudgePrompt(t.q, answer), ['says_not_in_paper']);
      items[t.id] = { ...base, why_unanswerable: t.q.why_unanswerable, answer, verdict, judge_raw };
    }
    console.log(JSON.stringify(items[t.id].verdict));
  } catch (e) {
    items[t.id] = { ...base, error: redact(e instanceof Error ? e.message : String(e)) };
    console.log(`error: ${items[t.id].error}`);
  }
  save();
}
console.log('Summary:', save());
console.log('Wrote eval/results/answers.json. Read the answers and verdicts before quoting the numbers.');
