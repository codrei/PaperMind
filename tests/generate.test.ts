import { beforeEach, describe, expect, it, vi } from 'vitest';

// Stand-in for the Gemini SDK so no test ever calls the network.
const generateContent = vi.fn(async (_args: { model: string }) => ({ text: 'ok' }));
vi.mock('@google/genai', () => ({
  GoogleGenAI: class {
    models = { generateContent };
  },
}));

import handler from '../api/generate';

let ipCounter = 0;

function call(opts: { method?: string; origin?: string; ip?: string; body?: unknown } = {}) {
  const ip = opts.ip ?? `10.0.0.${++ipCounter}`;
  const out = { status: 0, body: undefined as unknown, headers: {} as Record<string, string> };
  const res = {
    setHeader(name: string, value: string) {
      out.headers[name] = value;
    },
    status(code: number) {
      out.status = code;
      return res;
    },
    json(body: unknown) {
      out.body = body;
    },
    end() {},
  };
  const req = {
    method: opts.method ?? 'POST',
    headers: { 'x-forwarded-for': ip, ...(opts.origin ? { origin: opts.origin } : {}) },
    body: opts.body ?? { prompt: 'hello' },
  };
  return handler(req, res).then(() => out);
}

beforeEach(() => {
  process.env.GEMINI_API_KEY = 'test-key';
  generateContent.mockClear();
});

describe('api/generate request checks', () => {
  it('rejects methods other than POST', async () => {
    expect((await call({ method: 'GET' })).status).toBe(405);
  });

  it('answers the CORS preflight', async () => {
    expect((await call({ method: 'OPTIONS' })).status).toBe(204);
  });

  it('blocks origins that are not on the allowlist', async () => {
    const out = await call({ origin: 'https://evil.example' });
    expect(out.status).toBe(403);
    expect(out.headers['Access-Control-Allow-Origin']).toBeUndefined();
  });

  it('allows the live site and localhost', async () => {
    for (const origin of ['https://papermind-sand.vercel.app', 'http://localhost:5173']) {
      const out = await call({ origin });
      expect(out.status).toBe(200);
      expect(out.headers['Access-Control-Allow-Origin']).toBe(origin);
    }
  });

  it('rejects an empty or missing prompt', async () => {
    expect((await call({ body: { prompt: '   ' } })).status).toBe(400);
    expect((await call({ body: {} })).status).toBe(400);
  });

  it('rejects prompts over 200,000 characters', async () => {
    expect((await call({ body: { prompt: 'a'.repeat(200_001) } })).status).toBe(413);
    expect((await call({ body: { prompt: 'a'.repeat(200_000) } })).status).toBe(200);
  });

  it('only passes allowlisted models to Gemini', async () => {
    await call({ body: { prompt: 'hi', model: 'gemini-3.1-pro-preview' } });
    await call({ body: { prompt: 'hi', model: 'some-expensive-model' } });
    expect(generateContent.mock.calls.map(([args]) => args.model)).toEqual([
      'gemini-3.1-pro-preview',
      'gemini-3.5-flash',
    ]);
  });

  it('returns 500 when the server has no API key', async () => {
    delete process.env.GEMINI_API_KEY;
    expect((await call()).status).toBe(500);
    expect(generateContent).not.toHaveBeenCalled();
  });

  it('limits one IP to 30 requests per 10 minutes', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 31; i++) statuses.push((await call({ ip: '192.168.1.1' })).status);
    expect(statuses.slice(0, 30).every((s) => s === 200)).toBe(true);
    expect(statuses[30]).toBe(429);
  });
});
