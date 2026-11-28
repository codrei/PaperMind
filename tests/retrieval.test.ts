import { describe, expect, it, vi } from 'vitest';

// extract.ts loads pdf.js at import time, which needs browser APIs. The
// chunking under test does not use it, so stub the file parsers.
vi.mock('pdfjs-dist', () => ({ GlobalWorkerOptions: {} }));
vi.mock('pdfjs-dist/build/pdf.worker.min.mjs?url', () => ({ default: '' }));
vi.mock('mammoth', () => ({ default: {} }));

import { chunkText, toChunkDocs } from '../src/lib/extract';
import { chatPrompt, rankChunks } from '../src/lib/gemini';

describe('chunkText', () => {
  it('returns no chunks for empty text', () => {
    expect(chunkText('')).toEqual([]);
  });

  it('makes 1,000 character chunks that overlap by 200', () => {
    const text = 'abcdefghij'.repeat(250); // 2,500 characters
    const chunks = chunkText(text);
    expect(chunks.map((c) => c.length)).toEqual([1000, 1000, 900, 100]);
    expect(chunks[1].slice(0, 200)).toBe(chunks[0].slice(800));
    expect(chunks[1].startsWith(text.slice(800, 1000))).toBe(true);
  });

  it('keeps every character of the text', () => {
    const text = Array.from({ length: 3333 }, (_, i) => String.fromCharCode(97 + (i % 26))).join('');
    const chunks = chunkText(text);
    const rebuilt = chunks[0] + chunks.slice(1).map((c) => c.slice(200)).join('');
    expect(rebuilt).toBe(text);
  });
});

describe('rankChunks', () => {
  const chunks = [
    'intro about datasets',
    'the transformer uses attention layers',
    'attention is computed per head',
    'results table',
  ];

  it('puts chunks with more query terms first', () => {
    const top = rankChunks('How does transformer attention work?', chunks, 2);
    expect(top).toEqual([chunks[1], chunks[2]]);
  });

  it('ignores case and words shorter than 3 characters', () => {
    expect(rankChunks('RESULTS of it', chunks, 1)).toEqual([chunks[3]]);
  });

  it('keeps the original order when scores tie', () => {
    expect(rankChunks('nothing matches here', chunks, 4)).toEqual(chunks);
  });

  it('falls back to the first k chunks when the query has no usable terms', () => {
    expect(rankChunks('? !', chunks, 2)).toEqual(chunks.slice(0, 2));
  });

  it('returns 8 chunks by default', () => {
    const many = Array.from({ length: 20 }, (_, i) => `chunk ${i}`);
    expect(rankChunks('chunk', many)).toHaveLength(8);
  });
});

describe('toChunkDocs', () => {
  it('stores each chunk with its position in the paper', () => {
    const chunks = Array.from({ length: 450 }, (_, i) => `chunk ${i}`); // more than one 400-chunk batch
    const docs = toChunkDocs(chunks, 'paper1', 'user1');
    expect(docs).toHaveLength(450);
    expect(docs[0]).toEqual({ paperId: 'paper1', content: 'chunk 0', userId: 'user1', index: 0 });
    expect(docs.every((d, i) => d.index === i && d.content === chunks[i])).toBe(true);
  });
});

describe('chatPrompt', () => {
  it('keeps the chat prompt text the eval relies on, including its whitespace-only line', () => {
    const p = chatPrompt('T', 'C', 'Q');
    expect(p.startsWith('You are a Research Assistant helping a student understand a research paper titled "T".\n      \nContext from the paper:\nC\n\nUser question: Q\n\nInstructions:\n')).toBe(true);
    expect(p.endsWith('- Format with markdown.')).toBe(true);
  });
});
