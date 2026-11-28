import { describe, expect, it } from 'vitest';
import { CONTEXT_BUDGET, inPaperOrder, selectContext } from '../src/lib/gemini';

// 1,000 character chunks whose text says where they sit in the paper.
const chunk = (i: number) => ({ content: `[${i}]`.padEnd(1000, '.'), index: i });
const paper = (n: number) => Array.from({ length: n }, (_, i) => chunk(i));
const positions = (context: string) =>
  [...context.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1]));

describe('selectContext', () => {
  it('sends the whole paper in order when it fits', () => {
    const shuffled = [chunk(2), chunk(0), chunk(3), chunk(1)];
    const context = selectContext(shuffled, 10_000);
    expect(positions(context)).toEqual([0, 1, 2, 3]);
    expect(context).toBe(paper(4).map((c) => c.content).join('\n'));
  });

  it('sends an in-order spread with the opening and closing chunks when too long', () => {
    const chunks = paper(300).reverse();
    const context = selectContext(chunks, 20_000);
    const got = positions(context);

    expect(got).toEqual([...got].sort((a, b) => a - b));
    expect(new Set(got).size).toBe(got.length);
    expect(got.slice(0, 4)).toEqual([0, 1, 2, 3]);
    expect(got.slice(-4)).toEqual([296, 297, 298, 299]);
    // the middle is covered too, not just the two ends
    expect(got.some((i) => i > 100 && i < 200)).toBe(true);
  });

  it('never goes over the budget', () => {
    for (const n of [61, 100, 1000]) {
      expect(selectContext(paper(n)).length).toBeLessThanOrEqual(CONTEXT_BUDGET);
    }
    const uneven = paper(90).map((c, i) => ({ ...c, content: c.content.slice(0, 200 + (i % 7) * 120) }));
    expect(selectContext(uneven, 5_000).length).toBeLessThanOrEqual(5_000);
    expect(selectContext(paper(3), 500)).toHaveLength(500);
  });

  it('keeps the first and last chunk even with room for only two', () => {
    expect(positions(selectContext(paper(50), 2_002))).toEqual([0, 49]);
  });

  it('handles old chunks without an index without throwing', () => {
    const old = paper(100).map(({ content }) => ({ content }));
    const context = selectContext(old, 10_000);
    expect(context.length).toBeLessThanOrEqual(10_000);
    expect(positions(context)[0]).toBe(0); // keeps the order it was given

    const mixed = [{ content: 'b' }, { content: 'a', index: 0 }];
    expect(selectContext(mixed)).toBe('b\na');
    expect(selectContext([])).toBe('');
    expect(selectContext([{ content: undefined as unknown as string }])).toBe('');
  });
});

describe('inPaperOrder and edge cases', () => {
  it('orders chunks by index and leaves old chunks without an index alone', () => {
    expect(inPaperOrder([chunk(2), chunk(0), chunk(1)]).map((c) => c.index)).toEqual([0, 1, 2]);
    const old = [{ content: 'b' }, { content: 'a' }];
    expect(inPaperOrder(old)).toEqual(old);
  });
  it('fits a paper whose length is exactly the budget', () => {
    const p = paper(3);
    const whole = p.map((c) => c.content).join('\n');
    expect(selectContext(p, whole.length)).toBe(whole);
  });
  it('keeps both ends and stays in order with room for only three chunks', () => {
    const picked = positions(selectContext(paper(20), 3 * 1001));
    expect(picked.length).toBe(3);
    expect(picked[0]).toBe(0);
    expect(picked[2]).toBe(19);
    expect([...picked].sort((a, b) => a - b)).toEqual(picked);
  });
  it('returns only the first chunk when only one fits', () => {
    expect(positions(selectContext(paper(20), 1001))).toEqual([0]);
  });
});
