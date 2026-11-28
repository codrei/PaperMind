import { describe, expect, it, vi } from 'vitest';

// Same stubs as retrieval.test.ts: extract.ts loads pdf.js at import time.
vi.mock('pdfjs-dist', () => ({ GlobalWorkerOptions: {} }));
vi.mock('pdfjs-dist/build/pdf.worker.min.mjs?url', () => ({ default: '' }));
vi.mock('mammoth', () => ({ default: {} }));

import { chunkText } from '../src/lib/extract';
import {
  bestOverlap, chunkSpans, covers, findPassage, firstOverlapRank, overlap, parseVerdict, randomHitChance, rankedIndices, scoreAt,
} from '../eval/lib';

const letters = (n: number) => Array.from({ length: n }, (_, i) => String.fromCharCode(97 + (i % 26))).join('');

describe('findPassage', () => {
  it('finds a passage whose whitespace differs from the text', () => {
    const text = 'intro. The  model\nuses   attention. end';
    expect(findPassage(text, 'The model uses attention.')).toEqual({ start: 7, end: 35 });
  });

  it('treats regex characters literally and returns null when absent', () => {
    expect(findPassage('a (b+c) [1] d', '(b+c) [1]')).toEqual({ start: 2, end: 11 });
    expect(findPassage('a b c', 'b d')).toBeNull();
  });
});

describe('chunkSpans', () => {
  it('maps real chunkText chunks to their offsets', () => {
    const text = letters(2500);
    const spans = chunkSpans(text, chunkText(text));
    expect(spans).toEqual([
      { start: 0, end: 1000 }, { start: 800, end: 1800 }, { start: 1600, end: 2500 }, { start: 2400, end: 2500 },
    ]);
  });

  it('throws when the chunks do not follow the offset rule', () => {
    expect(() => chunkSpans('abcdef', ['abc', 'def'], 3, 1)).toThrow(/offset 2/);
  });
});

describe('rankedIndices', () => {
  it('gives identical chunks distinct positions in order', () => {
    const chunks = ['x', 'dup', 'y', 'dup'];
    expect(rankedIndices(['dup', 'dup', 'x'], chunks)).toEqual([1, 3, 0]);
  });
});

describe('overlap and coverage', () => {
  const gold = { start: 900, end: 1100 };
  it('counts shared characters', () => {
    expect(overlap(gold, { start: 0, end: 1000 })).toBe(100);
    expect(overlap(gold, { start: 1100, end: 2100 })).toBe(0); // touching is not overlapping
  });

  it('covers a passage split across two chunks only when both are there', () => {
    const g = { start: 950, end: 1050 };
    expect(covers(g, [{ start: 1000, end: 2000 }, { start: 0, end: 1000 }])).toBe(true);
    expect(covers(g, [{ start: 0, end: 1000 }])).toBe(false);
    expect(covers(g, [{ start: 0, end: 990 }, { start: 1000, end: 2000 }])).toBe(false); // gap
  });
});

describe('scoring', () => {
  // A gold passage at 950-1050 is split: chunk 0 is 0-1000, chunk 2 is 1600-2600, chunk 1 (800-1800) holds all of it.
  const gold = { start: 950, end: 1050 };
  const c0 = { start: 0, end: 1000 };
  const c1 = { start: 800, end: 1800 };
  const c2 = { start: 1600, end: 2600 };

  it('scores a partial overlap as a hit but not a full hit', () => {
    expect(scoreAt(gold, [c2, c0, c1], 2)).toEqual({ hit: true, fullHit: false });
    expect(scoreAt(gold, [c2, c0, c1], 3)).toEqual({ hit: true, fullHit: true });
    expect(scoreAt(gold, [c2, c0, c1], 1)).toEqual({ hit: false, fullHit: false });
  });

  it('reports the rank of the first and of the largest overlap', () => {
    expect(firstOverlapRank(gold, [c2, c0, c1])).toBe(2);
    expect(bestOverlap(gold, [c2, c0, c1])).toEqual({ rank: 3, chars: 100 });
    expect(firstOverlapRank(gold, [c2])).toBeNull();
    expect(bestOverlap(gold, [c2])).toBeNull();
  });

  it('computes the random baseline', () => {
    expect(randomHitChance(10, 1, 1)).toBeCloseTo(0.1);
    expect(randomHitChance(10, 2, 2)).toBeCloseTo(1 - (8 / 10) * (7 / 9));
    expect(randomHitChance(5, 1, 8)).toBe(1);
  });
});

describe('parseVerdict', () => {
  const keys = ['correct', 'grounded'];
  it('accepts a strict verdict, with or without a code fence, and drops extra fields', () => {
    const v = { correct: true, grounded: false, reason: 'r', extra: 1 };
    expect(parseVerdict(JSON.stringify(v), keys)).toEqual({ correct: true, grounded: false, reason: 'r' });
    expect(parseVerdict('```json\n' + JSON.stringify(v) + '\n```', keys)).toEqual({ correct: true, grounded: false, reason: 'r' });
  });

  it('rejects non-boolean fields, a missing reason and non-JSON', () => {
    expect(() => parseVerdict('{"correct":"yes","grounded":true,"reason":"r"}', keys)).toThrow(/correct/);
    expect(() => parseVerdict('{"correct":true,"grounded":true}', keys)).toThrow(/reason/);
    expect(() => parseVerdict('[]', keys)).toThrow();
    expect(() => parseVerdict('Correct: yes', keys)).toThrow();
  });
});
