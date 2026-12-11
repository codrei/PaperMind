# PaperMind

A study tool for research papers. You upload a paper and get a summary, flashcards, a practice quiz, and a chat that answers from the paper's text.

Live demo: https://papermind-sand.vercel.app (sign in with Google)

## What it does

- Upload one PDF or DOCX at a time. The text is extracted in the browser with pdf.js and mammoth.
- The text is split into chunks of 1,000 characters with 200 characters of overlap. The chunks are saved in Firestore, each with its position in the paper.
- Paper Chat: your question is matched against every chunk of the paper. The 8 best chunks go into the prompt.
- AI Summary, Architecture, Insights, Practice Quiz and Flashcards: each one sends the paper's text in order, up to 60,000 characters, and asks for a structured answer. A longer paper is cut down to its opening, its ending and an even spread of the middle (see below).
- Quizzes, flashcards, chat messages and an activity log are saved per user.

## Architecture

```
Browser (React, TypeScript, Vite, Tailwind)
  - extracts text from the file, chunks it
  - ranks chunks for a chat question (lexical, see below)
  - reads and writes Firestore
        |
        | POST /api/generate  { prompt, json, model }
        v
Vercel serverless function (api/generate.ts)
  - holds GEMINI_API_KEY, never sent to the browser
  - checks origin, model, prompt size, rate limits
        |
        v
Google Gemini (gemini-3.5-flash)
```

Firebase is used for three things:

- Authentication: Google sign-in.
- Firestore: papers, chunks, chat messages, quizzes, flashcards, activity log. `firestore.rules` limits each user to their own data.
- Analytics: page views and a few usage events (upload, chat, quiz, flashcard).

Firebase Storage is not used. The original file is not uploaded, only its text.

### Retrieval

Retrieval is lexical, not embeddings. `rankChunks` in `src/lib/gemini.ts` lowercases the question, keeps words of 3 or more letters or digits, and scores each chunk by how many of those words it contains. Ties keep their stored order. The top 8 chunks become the context.

### Whole-paper context

`selectContext` in `src/lib/gemini.ts` builds the context for the summary, quiz, flashcards, insights and architecture. It sorts the chunks by their stored position. If all of them fit in 60,000 characters (about 15,000 tokens) they are all sent. If not, it keeps the first quarter of the slots for the opening chunks, the last quarter for the closing chunks, and spreads the rest evenly over the middle, still in order.

### The proxy

`api/generate.ts` is the only place that talks to Gemini. It:

- rejects requests whose Origin header is another site (a request with no Origin header, such as curl, is not blocked)
- accepts two model names and falls back to gemini-3.5-flash for anything else
- rejects prompts over 200,000 characters
- rate limits to 30 requests per IP per 10 minutes and 150 requests in total per hour

The rate limits are kept in memory, so they reset when the function cold starts.

## Run locally

```bash
npm install
npm run dev
```

The dev server forwards `/api` to the deployed function at papermind-sand.vercel.app, so you do not need a Gemini key to run the frontend.

Other commands:

```bash
npm run build   # production build
npm run lint    # TypeScript type check
npm test        # unit tests (vitest)
npm run eval:retrieval   # retrieval eval, no network (see eval/README.md)
```

## Environment variables

- `GEMINI_API_KEY`: server side only, read by `api/generate.ts`. Set it in the Vercel project settings. See `.env.example`.

The Firebase web config is in `firebase-config.json`. A Firebase web config is not a secret. Access is controlled by Firebase Auth and the Firestore rules.

## Tests

`tests/` has unit tests for:

- `chunkText`: chunk sizes, overlap, no text lost
- `rankChunks`: ordering, case, short words, ties, default of 8
- `toChunkDocs`: every saved chunk gets its position
- `selectContext`: whole paper in order, cut-down spread that keeps the first and last chunks, the 60,000 character budget, old chunks with no position
- `eval/lib.ts`: locating gold passages and chunk offsets, overlap, hit and full-hit scoring, strict parsing of judge verdicts
- `chatPrompt`: the chat prompt text the eval relies on
- `api/generate.ts`: method, origin, empty and oversized prompts, model allowlist, missing key, per-IP rate limit. The Gemini SDK is mocked, so the tests make no network calls.

The tests do not cover the React components or the Firestore reads and writes.

## Limits

- The answers have not been evaluated yet (see Evaluation). I do not know how often they are correct.
- One paper at a time. Chat only searches the paper you have open.
- Lexical retrieval only matches words that appear in the paper. A question that uses different words (a paraphrase or a synonym) can miss the right chunk.
- If the best chunks do not answer the question, the chat prompt lets the model answer from general knowledge. So not every chat answer comes from the paper.
- Summary, quiz, flashcards, insights and architecture see at most 60,000 characters. For a long paper that is a sample, not the whole text. The chunks overlap by 200 characters, so part of that budget is repeated text. The "ending" is the end of the extracted text, which is often the references, not the conclusion.
- Papers uploaded before positions were saved have no stored order. For those, the same 60,000 character budget applies, but the chunks come in Firestore's order, which is random, so the opening and ending are not guaranteed. Re-uploading the paper fixes it.
- Scanned PDFs with no text layer do not work.
- The public demo has the rate limits above, so it can refuse requests when it is busy.

## Evaluation

`eval/` has a small evaluation set: 3 CC BY 4.0 arXiv papers, 30 questions they answer and 12 they do not. The questions, reference answers and gold passages were written by an AI assistant and have not been checked by a human yet. See `eval/README.md` for the details and the weaknesses.

Retrieval (measured 2026-11-28 with `npm run eval:retrieval`): the gold passage is in Paper Chat's top 8 chunks for 29 of 30 questions (hit@8 96.7%), and the top 8 hold the whole passage for 28 of 30 (93.3%). Eight random chunks would hit 20% of the time. The questions reuse the papers' wording, which suits lexical ranking, so treat this as an upper bound.

Answers: not scored yet. `npm run eval:answers` (needs a Gemini key) asks Gemini with the app's chat prompt and grades each answer with an LLM judge, but it has not been run, so I still do not know how often the answers are correct.

## License

MIT. See `LICENSE`.

## Author

Marco Andrei R. Belen, Computer Science (Machine Learning) student, NU Lipa

[Portfolio](https://marcobelen.vercel.app) · [GitHub](https://github.com/codrei) · [LinkedIn](https://www.linkedin.com/in/marco-andrei-belen/)
