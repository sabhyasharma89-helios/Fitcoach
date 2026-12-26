import type { CaptureKind, Diet, Reading } from '../db/db';
import type { Food } from '../food/foods';
import { draftFromFood, draftKey, isSweet, type DraftItem } from '../food/parse';
import { isTeaOrCoffee } from '../food/cups';

/**
 * Reads a photo (or typed/spoken words) with Google Gemini, called straight from the phone.
 * The key is stored only on this device and sent only to Google.
 *
 * Nothing here waits for ever: every try has a time limit, and when one model is slow, busy or over its free
 * limit the next one is used. If all of them fail, a ReadError says whether it is worth trying again later.
 */

/** Best first; the "lite" models are the quick fallbacks. Free-tier limits are per model, so each one is a separate allowance. */
export const MODELS: { id: string; thinking?: 'LOW' | 'MINIMAL' }[] = [
  { id: 'gemini-3.8-flash', thinking: 'LOW' },
  { id: 'gemini-3.6-flash', thinking: 'LOW' },
  { id: 'gemini-3.5-flash-lite', thinking: 'LOW' },
  { id: 'gemini-3.1-flash-lite' },
  { id: 'gemini-flash-latest' },
];

export type ReadErrorCode = 'offline' | 'slow' | 'busy' | 'limit' | 'key' | 'refused';
export class ReadError extends Error {
  constructor(
    public code: ReadErrorCode,
    message: string,
    /** try again by itself after this long; null = only when he asks */
    public retryMs: number | null,
  ) {
    super(message);
  }
}

export interface ReadInput {
  image?: { mime: string; base64: string } | null;
  audio?: { mime: string; base64: string } | null;
  text?: string | null;
  /** what he said was wrong with the last reading, and what that reading was */
  fix?: { said: string; previous: string } | null;
}
export interface ReadContext {
  foods: Food[];
  diet: Diet;
  corrections: string[];
}
export interface ReadResult {
  kind: CaptureKind;
  title: string | null;
  items: DraftItem[];
  reading: Reading;
  note: string | null;
  unsure: boolean;
  transcript: string | null;
  model: string;
}

interface AiItem {
  name: string;
  food?: number | null;
  quantity: string;
  grams: number;
  kcal: number;
  protein: number;
  carbs: number;
  fat: number;
  fibre?: number | null;
  sweet?: boolean;
}
interface AiAnswer extends Reading {
  kind: CaptureKind;
  title?: string | null;
  items?: AiItem[];
  note?: string | null;
  confidence?: 'high' | 'medium' | 'low';
  transcript?: string | null;
}

const N = { type: 'NUMBER', nullable: true };
const S = { type: 'STRING', nullable: true };
export const SCHEMA = {
  type: 'OBJECT',
  properties: {
    kind: { type: 'STRING', enum: ['meal', 'water', 'weight', 'body', 'waist', 'steps', 'workout', 'nothing'] },
    title: S,
    items: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          name: { type: 'STRING' },
          food: { type: 'INTEGER', nullable: true },
          quantity: { type: 'STRING' },
          grams: { type: 'NUMBER' },
          kcal: { type: 'NUMBER' },
          protein: { type: 'NUMBER' },
          carbs: { type: 'NUMBER' },
          fat: { type: 'NUMBER' },
          fibre: N,
          sweet: { type: 'BOOLEAN' },
        },
        required: ['name', 'quantity', 'grams', 'kcal', 'protein', 'carbs', 'fat', 'sweet'],
      },
    },
    waterMl: N,
    weightKg: N,
    bodyFatPct: N,
    muscleKg: N,
    waistCm: N,
    steps: N,
    activity: S,
    minutes: N,
    activityKcal: N,
    note: S,
    confidence: { type: 'STRING', enum: ['high', 'medium', 'low'] },
    transcript: S,
  },
  required: ['kind', 'items', 'confidence'],
};

const NON_VEG = 'Chicken, meat & fish';
/** Foods worth offering to the reader: what he eats, as served (nobody photographs raw dal). */
export function catalogueFor(foods: Food[], diet: Diet): Food[] {
  return foods.filter(
    (f) =>
      !(diet !== 'all' && f.category === NON_VEG) &&
      !(diet === 'veg' && f.category === 'Eggs') &&
      !(diet !== 'all' && /\b(chicken|mutton|fish|prawn|keema|meat)\b/i.test(f.name)) &&
      !(diet === 'veg' && /\begg\b/i.test(f.name)) &&
      !(/\b(raw|uncooked)\b/i.test(f.name) && !['Fruit', 'Vegetables (raw)', 'Nuts & seeds'].includes(f.category)) &&
      !isTeaOrCoffee(f.name),
  );
}

const DIET_TEXT: Record<Diet, string> = {
  veg: 'He is vegetarian and does not eat eggs, meat or fish. White cubes are paneer or tofu, minced or chunky brown pieces are soya or beans, an "omelette" is a besan or moong chilla, and patties are vegetable or paneer. Never list meat, fish or egg.',
  egg: 'He eats vegetarian food and eggs, but no meat or fish. Never list meat or fish.',
  all: 'He eats everything.',
};

export function buildPrompt(input: ReadInput, list: Food[], ctx: ReadContext): string {
  const cat = list.map((f, i) => `${i + 1}|${f.name}${f.serving ? `|${f.serving.label}` : ''}`).join('\n');
  return `You read ${input.image ? 'one photo' : input.audio ? 'one voice note (Hindi, English or a mix; write it into "transcript")' : 'one short note'} for a personal food and fitness log in India and return JSON.

First choose "kind":
- meal: food or drink, or the label/packet of something he is having (use the label's own numbers).
- water: only plain water. Give waterMl.
- weight: a weighing scale or a screen showing body weight. Give weightKg exactly as displayed (convert lb).
- body: a body-composition screen (watch or app). Give weightKg, bodyFatPct, muscleKg if shown.
- waist: a tape measure round a waist, or words giving it. Give waistCm (convert inches).
- steps: a screen showing today's steps. Give steps.
- workout: a gym machine, watch or app screen showing an exercise session, or words saying so. Give activity, minutes, activityKcal if shown.
- nothing: none of these, or too dark or blurred to tell.
Copy displayed numbers exactly; never guess one that you cannot read (leave it null).

For a meal:
- ${DIET_TEXT[ctx.diet]}
- List each separate food or drink he is having. Include chutney, curd, papad, pickle, salad, butter or ghee on top. Leave out empty dishes, people's hands and food that is clearly someone else's. If several shared serving dishes are on the table with a plate, count the plate.
- Work out each portion from what you can see: count pieces; judge bowls against the plate, spoon or hand. Usual sizes: dinner plate 27 cm, thali 30 cm, katori 150 ml, small home roti 35 g, tandoori roti 60 g, naan 90 g, teacup 150 ml, glass 250 ml, idli 40 g. Photos make big portions look smaller than they are, so do not round down.
- quantity: short and starting with a number, e.g. "2 rotis", "1 katori", "1.5 cups".
- grams: the edible cooked weight (ml for drinks) of the whole portion.
- food: the number of the matching line in FOODS below, or null when none is the same dish.
- kcal, protein, carbs, fat, fibre: your own estimate for that portion, always filled in, counting the oil or ghee that dish usually has.
- sweet: true for mithai, cake, pastry, chocolate, ice cream, sweet biscuits, cola and sweet cold drinks. False for tea and coffee.
- title: the meal in at most six words, e.g. "Dal, bhindi and 2 rotis".

confidence: low when you are unsure what the main food is or cannot judge the amount.
note: at most one short sentence, only if you had to assume something that changes the calories. Otherwise null.
${ctx.corrections.length ? `\nHe corrected earlier readings like this. Use it for the same foods:\n${ctx.corrections.map((c) => `- ${c}`).join('\n')}\n` : ''}${
    input.fix ? `\nYour earlier reading of this one was: ${input.fix.previous}\nHe says: "${input.fix.said}"\nReturn the whole corrected list. Keep what he did not mention.\n` : ''
  }${input.text ? `\nHis note: "${input.text}"\n` : ''}
FOODS (number|name|usual serving)
${cat}`;
}

/** Models that just failed are skipped for a while, so the next photo doesn't wait for them again. */
const coolUntil = new Map<string, number>();
export const resetCooldowns = () => coolUntil.clear();

const retryDelayMs = (body: string): number | null => {
  const m = /"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/.exec(body);
  return m ? Math.ceil(Number(m[1]) * 1000) : null;
};

export interface ReadOptions {
  fetcher?: typeof fetch;
  /** time limit for each try, in order; the last one repeats */
  limitsMs?: number[];
  now?: () => number;
}

export async function readCapture(input: ReadInput, ctx: ReadContext, key: string, o: ReadOptions = {}): Promise<ReadResult> {
  const fetcher = o.fetcher ?? fetch;
  const limits = o.limitsMs ?? [35_000, 45_000, 60_000];
  const now = o.now ?? Date.now;
  const list = catalogueFor(ctx.foods, ctx.diet);

  const parts: unknown[] = [{ text: buildPrompt(input, list, ctx) }];
  if (input.image) parts.push({ inline_data: { mime_type: input.image.mime, data: input.image.base64 } });
  if (input.audio) parts.push({ inline_data: { mime_type: input.audio.mime, data: input.audio.base64 } });

  const open = MODELS.filter((m) => (coolUntil.get(m.id) ?? 0) <= now());
  const queue = open.length ? open : MODELS;
  let tries = 0;
  let sawLimit = false;
  let sawSlow = false;
  let soonest = Infinity;

  for (const m of queue) {
    for (const plain of m.thinking ? [false, true] : [true]) {
      const body = JSON.stringify({
        contents: [{ role: 'user', parts }],
        generationConfig: {
          responseMimeType: 'application/json',
          responseSchema: SCHEMA,
          temperature: 0.2,
          ...(plain ? {} : { thinkingConfig: { thinkingLevel: m.thinking } }),
        },
      });
      const ctl = new AbortController();
      const limit = limits[Math.min(tries++, limits.length - 1)];
      const timer = setTimeout(() => ctl.abort(), limit);
      let status: number;
      let text: string;
      try {
        const res = await fetcher(`https://generativelanguage.googleapis.com/v1beta/models/${m.id}:generateContent`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
          body,
          signal: ctl.signal,
        });
        status = res.status;
        text = await res.text(); // the body can stall too, so it is inside the time limit
      } catch {
        if (!ctl.signal.aborted) throw new ReadError('offline', 'No internet right now.', 60_000);
        sawSlow = true;
        coolUntil.set(m.id, now() + 5 * 60_000);
        break; // next model
      } finally {
        clearTimeout(timer);
      }

      if (status === 200) {
        const parsed = parseAnswer(text);
        if (parsed) {
          coolUntil.delete(m.id);
          return toResult(parsed, list, m.id, !!input.image);
        }
        if (/"blockReason"|"PROHIBITED_CONTENT"|"SAFETY"/.test(text)) throw new ReadError('refused', 'Google would not read this photo.', null);
        break; // cut-off or empty answer: next model
      }
      if (/API[_ ]key/i.test(text) && (status === 400 || status === 401 || status === 403)) {
        throw new ReadError('key', 'Google did not accept the AI key.', null);
      }
      if (status === 401) throw new ReadError('key', 'Google did not accept the AI key.', null);
      if (status === 400 && !plain) continue; // same model, without the speed setting
      if (status === 429) {
        const wait = retryDelayMs(text) ?? 60_000;
        // a daily limit resets at midnight Pacific; don't keep knocking
        const cool = /PerDay/i.test(text) ? 60 * 60_000 : wait;
        coolUntil.set(m.id, now() + cool);
        soonest = Math.min(soonest, cool);
        sawLimit = true;
      } else if (status === 404 || status === 403) coolUntil.set(m.id, now() + 24 * 3600_000);
      else coolUntil.set(m.id, now() + 60_000);
      break;
    }
  }
  if (sawLimit) throw new ReadError('limit', 'Google’s free limit is used up for now.', Math.max(15_000, Number.isFinite(soonest) ? soonest : 60_000));
  if (sawSlow) throw new ReadError('slow', 'Google is taking too long.', 30_000);
  throw new ReadError('busy', 'Google could not read it just now.', 60_000);
}

function parseAnswer(text: string): AiAnswer | null {
  try {
    const j = JSON.parse(text);
    const t: string = (j?.candidates?.[0]?.content?.parts ?? []).filter((p: { thought?: boolean }) => !p.thought).map((p: { text?: string }) => p.text ?? '').join('');
    if (!t.trim()) return null;
    const a = JSON.parse(t.replace(/^```(?:json)?\s*|\s*```$/g, '')) as AiAnswer;
    return a && typeof a.kind === 'string' ? a : null;
  } catch {
    return null;
  }
}

const num = (v: unknown, lo: number, hi: number): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : null);

export function toResult(a: AiAnswer, list: Food[], model: string, fromPhoto: boolean): ReadResult {
  const reading: Reading = {
    waterMl: num(a.waterMl, 30, 5000),
    weightKg: num(a.weightKg, 30, 300),
    bodyFatPct: num(a.bodyFatPct, 3, 70),
    muscleKg: num(a.muscleKg, 10, 100),
    waistCm: num(a.waistCm, 40, 250),
    steps: num(a.steps, 1, 100_000),
    activity: a.activity?.trim() || null,
    minutes: num(a.minutes, 1, 600),
    activityKcal: num(a.activityKcal, 1, 5000),
  };
  const items = toDrafts(a.items ?? [], list, model, fromPhoto);
  let kind: CaptureKind = a.kind;
  // the kind must come with its number, otherwise there is nothing to save
  const needs: Partial<Record<CaptureKind, unknown>> = {
    meal: items.length || null,
    water: reading.waterMl,
    weight: reading.weightKg,
    body: reading.bodyFatPct ?? reading.muscleKg ?? reading.weightKg,
    waist: reading.waistCm,
    steps: reading.steps,
    workout: reading.minutes,
  };
  if (kind !== 'nothing' && needs[kind] == null) kind = items.length ? 'meal' : 'nothing';
  return {
    kind,
    title: a.title?.trim() || null,
    items: kind === 'meal' ? items : [],
    reading,
    note: a.note?.trim() || null,
    unsure: a.confidence === 'low',
    transcript: a.transcript?.trim() || null,
    model,
  };
}

const words = (s: string) => new Set(s.toLowerCase().replace(/[^a-z ]/g, ' ').split(/\s+/).filter((w) => w.length > 2));

/** Use the food table when the match holds up; otherwise keep the reader's own estimate, labelled as one. */
export function toDrafts(items: AiItem[], list: Food[], model: string, fromPhoto: boolean): DraftItem[] {
  return items
    .filter((i) => i && i.name && i.grams > 0)
    .map((i) => {
      const grams = Math.min(2500, i.grams);
      const amount = i.quantity?.trim() || `${Math.round(grams)} g`;
      const own = saneNutrients(i, grams);
      const f = i.food ? list[i.food - 1] : undefined;
      if (f) {
        const d = draftFromFood(f, grams, amount);
        const shared = [...words(i.name)].some((w) => words(f.name).has(w));
        const ratio = own.kcal > 0 ? d.nutrients.kcal / own.kcal : 1;
        if (shared ? ratio > 0.45 && ratio < 2.2 : ratio > 0.7 && ratio < 1.4) return { ...d, sweet: isTeaOrCoffee(f.name) ? false : d.sweet || !!i.sweet };
      }
      return {
        key: draftKey(),
        name: i.name.charAt(0).toUpperCase() + i.name.slice(1),
        foodId: null,
        grams: Math.round(grams),
        amount,
        nutrients: own,
        source: `Estimate by Google AI (${model}${fromPhoto ? ', from the photo' : ''})`,
        sweet: isTeaOrCoffee(i.name) ? false : !!i.sweet || isSweet(i.name),
      };
    });
}

/** The calories must agree with the protein, carbs and fat, and with what a gram of food can hold. */
function saneNutrients(i: AiItem, grams: number) {
  const p = Math.max(0, i.protein || 0);
  const c = Math.max(0, i.carbs || 0);
  const f = Math.max(0, i.fat || 0);
  const fromMacros = 4 * p + 4 * c + 9 * f;
  let kcal = Math.max(0, i.kcal || 0);
  if (fromMacros > 20 && (kcal < fromMacros * 0.65 || kcal > fromMacros * 1.5)) kcal = fromMacros;
  kcal = Math.min(kcal, grams * 9);
  return { kcal, protein: p, carbs: c, fat: f, fibre: i.fibre ?? null };
}

/** Quick key check used on the settings screen. */
export async function testKey(key: string): Promise<void> {
  let res: Response;
  try {
    res = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1', { headers: { 'x-goog-api-key': key }, signal: AbortSignal.timeout(20_000) });
  } catch {
    throw new Error('Could not reach Google. Check the internet and try again.');
  }
  if (!res.ok) throw new Error(res.status === 400 || res.status === 401 || res.status === 403 ? 'Google did not accept this key. Copy the whole key and try again.' : `Google answered with an error (${res.status}). Try again in a minute.`);
}

export async function blobToBase64(b: Blob): Promise<string> {
  const buf = new Uint8Array(await b.arrayBuffer());
  let s = '';
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(s);
}
