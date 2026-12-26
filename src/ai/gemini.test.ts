import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BUNDLED_FOODS } from '../food/foods';
import { buildPrompt, catalogueFor, MODELS, readCapture, ReadError, resetCooldowns, toResult, type ReadContext } from './gemini';

const ctx: ReadContext = { foods: BUNDLED_FOODS, diet: 'veg', corrections: [] };
const list = catalogueFor(BUNDLED_FOODS, 'veg');
const no = (name: string) => list.findIndex((f) => f.name === name) + 1;
const roti = { name: 'Roti', food: no('Chapati / roti'), quantity: '2 rotis', grams: 72, kcal: 170, protein: 5, carbs: 32, fat: 2, fibre: 4, sweet: false };
const answer = (a: object) => JSON.stringify({ candidates: [{ content: { parts: [{ text: 'thinking', thought: true }, { text: JSON.stringify(a) }] } }] });
const ok = (a: object = { kind: 'meal', title: '2 rotis', items: [roti], confidence: 'high' }) => new Response(answer(a), { status: 200 });
const err = (status: number, body = '{}') => new Response(body, { status });
const image = { mime: 'image/jpeg', base64: 'AAAA' };
const modelOf = (u: unknown) => /models\/([^:]+):/.exec(String(u))![1];

beforeEach(() => resetCooldowns());

describe('what the reader is told', () => {
  it('never offers a vegetarian meat, fish or egg, nor raw staples', () => {
    expect(list.some((f) => /chicken|mutton|fish|egg|prawn/i.test(f.name))).toBe(false);
    expect(list.some((f) => /dal, raw|flour, raw/i.test(f.name))).toBe(false);
    expect(no('Chapati / roti')).toBeGreaterThan(0);
    expect(catalogueFor(BUNDLED_FOODS, 'all').length).toBeGreaterThan(list.length);
  });
  it('carries his corrections and his words', () => {
    const p = buildPrompt({ image, fix: { said: 'it was tofu', previous: '1 katori paneer' } }, list, { ...ctx, corrections: ['"Dal": my katori is small'] });
    expect(p).toContain('my katori is small');
    expect(p).toContain('He says: "it was tofu"');
    expect(p).toContain('does not eat eggs');
  });
});

describe('reading is never stuck', () => {
  it('uses the food table for a match', async () => {
    const r = await readCapture({ image }, ctx, 'k', { fetcher: async () => ok() });
    expect(r.items[0].foodId).toBe('indb-ASC096');
    expect(r.items[0].nutrients.kcal).toBeCloseTo(145.7, 0);
  });

  it('goes to the next model when the first one hangs', async () => {
    const seen: string[] = [];
    const fetcher = vi.fn((u: unknown, o?: RequestInit) => {
      seen.push(modelOf(u));
      if (seen.length === 1) return new Promise<Response>((_, rej) => o!.signal!.addEventListener('abort', () => rej(new DOMException('x', 'AbortError'))));
      return Promise.resolve(ok());
    });
    const r = await readCapture({ image }, ctx, 'k', { fetcher: fetcher as never, limitsMs: [20] });
    expect(seen).toEqual([MODELS[0].id, MODELS[1].id]);
    expect(r.model).toBe(MODELS[1].id);
  });

  it('counts a reply that starts and then stalls as slow', async () => {
    const fetcher = (_: unknown, o?: RequestInit) =>
      Promise.resolve({ status: 200, text: () => new Promise((_r, rej) => o!.signal!.addEventListener('abort', () => rej(new Error('aborted')))) } as unknown as Response);
    await expect(readCapture({ image }, ctx, 'k', { fetcher: fetcher as never, limitsMs: [10] })).rejects.toMatchObject({ code: 'slow', retryMs: 30_000 });
  });

  it('a used-up free limit on one model moves on to the next, and is remembered', async () => {
    const seen: string[] = [];
    const fetcher = async (u: unknown) => {
      seen.push(modelOf(u));
      return modelOf(u) === MODELS[0].id ? err(429, '{"error":{"details":[{"retryDelay":"34s"}]}}') : ok();
    };
    await readCapture({ image }, ctx, 'k', { fetcher: fetcher as never });
    await readCapture({ image }, ctx, 'k', { fetcher: fetcher as never });
    expect(seen).toEqual([MODELS[0].id, MODELS[1].id, MODELS[1].id]);
  });

  it('says when to try again if every model is over its limit', async () => {
    await expect(readCapture({ image }, ctx, 'k', { fetcher: (async () => err(429, '"retryDelay": "34s"')) as never })).rejects.toMatchObject({ code: 'limit', retryMs: 34_000 });
  });

  it('retries without the speed setting if a model refuses it', async () => {
    const bodies: string[] = [];
    const fetcher = async (_: unknown, o?: RequestInit) => {
      bodies.push(String(o!.body));
      return bodies.length === 1 ? err(400, '{"error":{"message":"thinkingLevel is not supported"}}') : ok();
    };
    const r = await readCapture({ image }, ctx, 'k', { fetcher: fetcher as never });
    expect(bodies[0]).toContain('thinkingLevel');
    expect(bodies[1]).not.toContain('thinkingLevel');
    expect(r.model).toBe(MODELS[0].id);
  });

  it('tells apart a bad key, no internet, a refusal and a busy service', async () => {
    const run = (f: () => Promise<Response>) => readCapture({ image }, ctx, 'k', { fetcher: f as never }).catch((e: ReadError) => e.code);
    expect(await run(async () => err(400, 'API key not valid. API_KEY_INVALID'))).toBe('key');
    expect(await run(async () => Promise.reject(new TypeError('Failed to fetch')))).toBe('offline');
    expect(await run(async () => new Response('{"promptFeedback":{"blockReason":"SAFETY"}}'))).toBe('refused');
    resetCooldowns();
    expect(await run(async () => err(503))).toBe('busy');
  });

  it('a cut-off answer goes to the next model', async () => {
    let n = 0;
    const r = await readCapture({ image }, ctx, 'k', { fetcher: (async () => (n++ ? ok() : new Response('{"candidates":[{"content":{"parts":[{"text":"{\\"kind\\":\\"me"}]}}]}'))) as never });
    expect(r.kind).toBe('meal');
  });
});

describe('checking the answer', () => {
  const meal = (i: object) => toResult({ kind: 'meal', items: [{ ...roti, ...i }], confidence: 'high' } as never, list, 'm', true).items[0];
  it('drops a table match that is a different food', () => {
    const d = meal({ name: 'Cheese pizza', food: no('Idli'), quantity: '2 slices', grams: 200, kcal: 540, protein: 22, carbs: 62, fat: 22 });
    expect(d.foodId).toBeNull();
    expect(d.nutrients.kcal).toBe(540);
    expect(d.source).toMatch(/Estimate by Google AI/);
  });
  it('fixes calories that disagree with the macros', () => {
    expect(meal({ name: 'Pasta', food: null, grams: 300, kcal: 45, protein: 12, carbs: 60, fat: 14 }).nutrients.kcal).toBe(4 * 12 + 4 * 60 + 9 * 14);
  });
  it('chai is not a sweet for the Sunday rule', () => {
    expect(meal({ name: 'Chai with sugar', food: null, sweet: true, grams: 150, kcal: 75 }).sweet).toBe(false);
    expect(meal({ name: 'Gulab jamun', food: null, grams: 80, kcal: 250 }).sweet).toBe(true);
  });
  it('ignores impossible readings', () => {
    const r = toResult({ kind: 'weight', weightKg: 9.8, items: [], confidence: 'high' }, list, 'm', true);
    expect(r.kind).toBe('nothing');
    expect(toResult({ kind: 'weight', weightKg: 98.4, items: [], confidence: 'high' }, list, 'm', true)).toMatchObject({ kind: 'weight', reading: { weightKg: 98.4 } });
  });
});
