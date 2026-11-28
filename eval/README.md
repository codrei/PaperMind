# PaperMind evaluation

A small evaluation of Paper Chat on 3 open-access papers: 30 questions the paper answers and 12 it does not.

Two scripts:

- `retrieval.eval.ts` measures retrieval: does the gold passage make the top 8 chunks that Paper Chat sends to Gemini? No network, no API key. **Measured, results below.**
- `answers.eval.ts` measures answers: is Gemini's answer correct and grounded, and does it admit when the paper has no answer? It calls the Gemini API and grades with an LLM judge. **Not run yet. There are no answer scores.**

Both use the app's own code: `chunkText` from `src/lib/extract.ts`, `rankChunks` and `chatPrompt` from `src/lib/gemini.ts`, and the same model id the app uses (`gemini-3.5-flash`). Nothing about chunking, ranking or the prompt is reimplemented.

## Retrieval results

Command: `npm run eval:retrieval`. Run on 2026-11-28. Full output, per question: `results/retrieval.json`.

- **hit@k**: one of the top k chunks overlaps the gold passage.
- **full hit@k**: the top k chunks together contain the whole gold passage.
- **random hit@8**: the expected hit@8 if the app picked 8 chunks at random, for scale.

Paper Chat uses k = 8. Numbers are percentages.

| | n | random hit@8 | hit@1 | full hit@1 | hit@4 | full hit@4 | **hit@8** | **full hit@8** |
|---|---|---|---|---|---|---|---|---|
| **overall** | 30 | 20.0 | 73.3 | 56.7 | 90.0 | 80.0 | **96.7** | **93.3** |
| ConvNeXt (2201.03545) | 10 | 12.3 | 60 | 50 | 80 | 80 | 100 | 100 |
| Mixtral (2401.04088) | 10 | 30.1 | 80 | 60 | 100 | 80 | 100 | 100 |
| Scam Pandemic (2103.12843) | 10 | 17.5 | 80 | 60 | 90 | 80 | 90 | 80 |
| number | 8 | 20.1 | 50 | 37.5 | 87.5 | 75 | 100 | 100 |
| fact | 6 | 23.3 | 100 | 66.7 | 100 | 83.3 | 100 | 83.3 |
| method | 5 | 18.3 | 60 | 60 | 100 | 80 | 100 | 100 |
| why | 5 | 19.9 | 100 | 100 | 100 | 100 | 100 | 100 |
| comparison | 3 | 19.9 | 66.7 | 33.3 | 66.7 | 66.7 | 100 | 100 |
| limitation | 3 | 16.1 | 66.7 | 33.3 | 66.7 | 66.7 | 66.7 | 66.7 |

One miss at 8 (A29, a limitation question): it asks for the "caveat" about COVID-19 "lures" in the "financial" organization's data. The passage says "lure", "this organization" and "skewed", so the plain words do not match and the right chunk ranks 9th of 62. `rankChunks` also counts every word of 3 or more letters, including "what", "the" and "did", which match almost any chunk and add noise to the scores. A26 is a hit but not a full hit: its passage spans two chunks and only the first made the top 8.

**Read these numbers as an upper bound.** The questions were written by someone who had just read the passage, so they reuse its words, which is exactly what lexical ranking rewards. Real students who paraphrase will see more misses. With 30 questions one question is 3.3 points, so differences under about 10 points (per type or per paper, where n is 3 to 10) are noise.

In every hit, the best top-8 chunk shares at least 242 characters with the gold passage, so the lenient "any overlap" rule is not counting edge-of-chunk slivers here.

## How to run

```bash
npm run eval:retrieval
```

Writes `results/retrieval.json`: overall, per type and per paper scores, the misses with the rank of the first chunk that overlaps the gold passage, and per question details (gold span, chunks that hold it, top 8 chunk positions).

```bash
GEMINI_API_KEY=your-key npm run eval:answers                # all 42 questions
GEMINI_API_KEY=your-key npm run eval:answers -- --limit 5   # at most 5 questions not done yet
```

On PowerShell: `$env:GEMINI_API_KEY="your-key"; npm run eval:answers`.

- 2 calls per question (answer, then judge): about 84 calls for the full set, more if the judge returns bad JSON or a call is retried.
- It waits 6 seconds before every call (about 10 calls a minute) and retries 429 and 5xx errors with backoff (5, 10, 20, 40 seconds). A full run takes at least 9 minutes. If your free-tier daily quota is lower than about 90 requests, use `--limit` and run it over more than one day.
- Results are saved to `results/answers.json` after every question. Run it again to continue; questions that ended in an error are tried again.
- It never prints the key and removes it from any error message it saves.
- For each question it saves the retrieved chunk positions, whether the gold passage was retrieved, the raw answer, the judge's raw reply and the parsed verdict, so a person can audit every score.

What the judge decides:

- answerable questions: `correct` (gives the reference answer's key facts and contradicts nothing) and `grounded` (everything it presents as the paper's is supported by the retrieved excerpts or the gold passage).
- unanswerable questions: `says_not_in_paper` (it clearly says the paper does not give this). Paper Chat's prompt allows general knowledge after saying so, so that still counts as a pass.

## The dataset

`questions.json`: 3 papers, 30 answerable questions (10 per paper) and 12 unanswerable questions (4 per paper). Each answerable question has a type, a reference answer and a gold passage copied from the paper text. Types: 8 number, 6 fact, 5 method, 5 why, 3 comparison, 3 limitation. Question ids (A1 to A30, U1 to U12) are their positions in the file.

**An AI assistant (Claude) wrote every question, reference answer and gold passage after reading the extracted text. No human has checked them yet.** Treat the reference answers as a draft. A person should read each one against the paper before the scores are used for anything important.

Aims when writing: questions a student would ask (definitions, methods, reported numbers, comparisons, limitations, "why"), no yes/no questions, nothing answerable from the title, and no gold passage from an abstract.

Unanswerable questions are on topics close to each paper (video, CIFAR, GPU hours, quantization, pretraining tokens, GPT-4, vaccines, SMS phishing and so on) whose answer the paper does not give. Each lists `absent_terms` that do not appear in the text. Two hard cases: the Mixtral paper contains the typo "47B tokens" (it means parameters), and the phishing paper cites an FTC total loss that is not the partner organization's loss.

`papers/<id>.txt` is the text the app would chunk. It was extracted with pdf.js (`pdfjs-dist` 5.7.284, the version in this repo) the same way `src/lib/extract.ts` does it: text items joined with a space per page, pages joined with a newline, then trimmed. `.gitattributes` keeps these files byte for byte so Windows checkouts do not add carriage returns and shift the offsets.

`scripts/selfcheck.py` checks the set: `python -I eval/scripts/selfcheck.py eval`. It collapses whitespace, then checks that every gold passage appears exactly once and is 80 to 400 characters, the counts and types, no duplicate or yes/no questions, no answer derivable from the title words alone, at most 4 passages before the Introduction, and that no `absent_terms` appear in the text. Latest run: all checks passed, 30/30 passages found, none from an abstract.

## Known weaknesses

- **AI-written, unchecked questions and answers.** See above. Every score is only as good as these.
- **The questions favour lexical retrieval.** They were written from the passages and reuse their words.
- **Tables and figures lose their structure.** A table becomes one run of numbers with the headers far from the values. The Mixtral MBPP question and the ConvNeXt numbers depend on such runs. Figure content is mostly lost.
- **Hyphenation and spacing.** Line-break hyphens stay in the text ("perfor- mance", "con- volutional", "COVID- 19") and some numbers are spaced out ("3 . 6", "467 , 323"). Lexical matching misses the plain words against these. This is what the app really sees, but it makes some questions harder.
- **Two-column order.** pdf.js mostly reads the two-column papers in order, but footers, footnotes and figure text get mixed into paragraphs.
- **Split passages.** Chunks are 1,000 characters with an 800-character step. A gold passage can cross a chunk boundary, which is why both hit and full hit are reported.
- **Small N.** 30 answerable questions: one question is 3.3 points, so differences under about 10 points are noise. Per type n is 3 to 8.
- **Judge bias (answers).** The judge is an LLM, the same model as the one answering, so it can be lenient towards its own style. It is a proxy for a human grader.
- **Weak unanswerable check.** A term search proves the words are missing, not the idea.

## Papers and licence

All three papers are licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), as shown on each arXiv abstract page (checked 2026-11-28). The text in `papers/` is extracted from the arXiv PDFs without changes beyond what pdf.js produces. Gold passages are short quotes from these texts.

- Zhuang Liu, Hanzi Mao, Chao-Yuan Wu, Christoph Feichtenhofer, Trevor Darrell, Saining Xie. "A ConvNet for the 2020s". https://arxiv.org/abs/2201.03545
- Albert Q. Jiang, Alexandre Sablayrolles, Antoine Roux, Arthur Mensch, Blanche Savary, Chris Bamford, Devendra Singh Chaplot, Diego de las Casas, Emma Bou Hanna, Florian Bressand, Gianna Lengyel, Guillaume Bour, Guillaume Lample, Lélio Renard Lavaud, Lucile Saulnier, Marie-Anne Lachaux, Pierre Stock, Sandeep Subramanian, Sophia Yang, Szymon Antoniak, Teven Le Scao, Théophile Gervet, Thibaut Lavril, Thomas Wang, Timothée Lacroix, William El Sayed. "Mixtral of Experts". https://arxiv.org/abs/2401.04088
- Marzieh Bitaab, Haehyun Cho, Adam Oest, Penghui Zhang, Zhibo Sun, Rana Pourmohamad, Doowon Kim, Tiffany Bao, Ruoyu Wang, Yan Shoshitaishvili, Adam Doupé, Gail-Joon Ahn. "Scam Pandemic: How Attackers Exploit Public Fear through Phishing". https://arxiv.org/abs/2103.12843

Authors, title, licence and URL are also stored with each paper in `questions.json`.
