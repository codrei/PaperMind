// All Gemini calls go through /api/generate (a Vercel serverless function),
// so the API key never ships to the browser.

export const MODELS = {
  text: "gemini-3.5-flash",
  pro: "gemini-3.1-pro-preview",
};

/** Single entry point for text generation, proxied through the backend. */
export async function generateText(
  prompt: string,
  opts: { json?: boolean; model?: string } = {},
): Promise<string> {
  const res = await fetch("/api/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      prompt,
      json: opts.json === true,
      ...(opts.model ? { model: opts.model } : {}),
    }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    text?: string;
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || `Generation failed (${res.status})`);
  }
  return data.text ?? "";
}

/** The Paper Chat prompt. Shared with eval/answers.eval.ts so the eval asks
 * Gemini exactly what the app asks. */
export function chatPrompt(title: string, context: string, question: string): string {
  return `You are a Research Assistant helping a student understand a research paper titled "${title}".
      
Context from the paper:
${context}

User question: ${question}

Instructions:
- Base your answer ONLY on the provided context if possible.
- If the answer isn't in the context, state that and use your general knowledge to explain the concept related to the paper.
- Use clear, academic yet accessible language.
- Format with markdown.`;
}

/**
 * Lexical retrieval: rank chunks by how many of the query's terms they
 * contain and return the top k as grounding context.
 */
export function rankChunks(query: string, chunks: string[], k = 8): string[] {
  const terms: string[] = query.toLowerCase().match(/[a-z0-9]{3,}/g) ?? [];
  if (terms.length === 0) return chunks.slice(0, k);

  return chunks
    .map((content, index) => {
      const haystack = content.toLowerCase();
      const score = terms.reduce(
        (acc, term) => acc + (haystack.includes(term) ? 1 : 0),
        0,
      );
      return { content, score, index };
    })
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, k)
    .map((entry) => entry.content);
}

/** A chunk as stored in Firestore. Papers uploaded before positions were
 * stored have no `index`. */
export interface StoredChunk {
  content: string;
  index?: number;
}

/** About 15k tokens: a whole short paper fits, and it stays far under the
 * proxy's 200,000-character prompt cap in api/generate.ts. */
export const CONTEXT_BUDGET = 60_000;

/** Paper order by `index`; papers stored before `index` existed keep the stored order. */
export function inPaperOrder(chunks: StoredChunk[]): StoredChunk[] {
  return chunks.every((c) => typeof c.index === 'number') ? [...chunks].sort((a, b) => a.index! - b.index!) : chunks;
}

/**
 * Build the model context for whole-paper features (summary, quiz, etc.).
 * Chunks are put in paper order. If the whole paper fits the budget it is
 * sent in full; otherwise the first and last quarter of the slots go to the
 * opening and closing chunks and the rest are spread evenly over the middle,
 * kept in order.
 *
 * Old papers have no `index`, so their order is whatever Firestore returns
 * (document ID order, which is random). Their `createdAt` does not help: it
 * is the same server time for every chunk in a write batch. For those papers
 * the selection is still budgeted but is not the true opening or ending.
 */
export function selectContext(chunks: StoredChunk[], budget = CONTEXT_BUDGET): string {
  const ordered = inPaperOrder(chunks);
  const texts = ordered.map((c) => (typeof c.content === 'string' ? c.content : ''));

  const whole = texts.join('\n');
  if (whole.length <= budget) return whole;

  // Every chunk plus its separator fits in maxLen + 1, so k chunks fit the budget.
  const maxLen = texts.reduce((m, t) => Math.max(m, t.length), 0);
  const k = Math.floor(budget / (maxLen + 1));
  if (k < 1) return texts[0].slice(0, budget);

  const n = texts.length; // n > k here, since the whole text did not fit
  const edge = k >= 2 ? Math.max(1, Math.floor(k / 4)) : 0;
  const middle = k - 2 * edge;
  const span = n - 2 * edge;
  const picks: number[] = [];
  for (let i = 0; i < edge; i++) picks.push(i);
  for (let j = 0; j < middle; j++) picks.push(edge + Math.floor((j * span) / middle));
  for (let i = n - edge; i < n; i++) picks.push(i);
  return picks.map((i) => texts[i]).join('\n');
}
