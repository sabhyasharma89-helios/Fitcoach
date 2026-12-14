import type { Food } from '../food/foods';
import { draftFromFood, draftKey, isSweet, type DraftItem } from '../food/parse';

/**
 * Photo / voice / text meal recognition with Google Gemini, called straight from the phone.
 * The key is stored only on this device (Settings) and sent only to Google.
 * Gemini picks foods from FitOS's sourced database where it can, so most numbers stay IFCT/INDB-based;
 * anything it can't match (cake, pastry, cola…) comes back as a clearly labelled AI estimate.
 */

export const DEFAULT_MODELS = ['gemini-3.6-flash', 'gemini-3.5-flash', 'gemini-flash-latest', 'gemini-2.5-flash'];

export interface MealInput {
  text?: string;
  image?: { mime: string; base64: string };
  audio?: { mime: string; base64: string };
}

interface AiItem {
  name: string;
  foodId: string | null;
  quantity: string;
  grams: number;
  kcal: number;
  protein: number;
  carbs: number;
  fat: number;
  fibre: number | null;
  sweet: boolean;
}

export interface MealResult {
  items: DraftItem[];
  transcript: string | null;
  note: string | null;
  model: string;
}

function catalogue(foods: Food[]): string {
  return foods.map((f) => `${f.id}|${f.name}${f.serving ? `|${f.serving.label}` : ''}`).join('\n');
}

const SCHEMA = {
  type: 'OBJECT',
  properties: {
    transcript: { type: 'STRING', nullable: true },
    note: { type: 'STRING', nullable: true },
    items: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          name: { type: 'STRING' },
          foodId: { type: 'STRING', nullable: true },
          quantity: { type: 'STRING' },
          grams: { type: 'NUMBER' },
          kcal: { type: 'NUMBER' },
          protein: { type: 'NUMBER' },
          carbs: { type: 'NUMBER' },
          fat: { type: 'NUMBER' },
          fibre: { type: 'NUMBER', nullable: true },
          sweet: { type: 'BOOLEAN' },
        },
        required: ['name', 'quantity', 'grams', 'kcal', 'protein', 'carbs', 'fat', 'sweet'],
      },
    },
  },
  required: ['items'],
};

function prompt(foods: Food[], hasImage: boolean, hasAudio: boolean): string {
  return `You are a nutrition logger for an Indian man in Gurugram who is trying to lose fat. ${
    hasImage ? 'The photo shows what he is eating.' : ''
  } ${hasAudio ? 'The audio is him describing what he ate (Hindi, English or Hinglish) — transcribe it into "transcript".' : ''}
List every separate food or drink item with a realistic portion for an Indian home or restaurant serving.
- If an item matches one in the CATALOGUE below, set foodId to that id exactly; otherwise foodId = null.
- grams = edible cooked weight (ml for drinks) of the portion he had. quantity = a short human description, e.g. "2 rotis" or "1 katori".
- kcal, protein, carbs, fat, fibre = your best estimate for that portion (used only when foodId is null).
- sweet = true for mithai, cakes, pastries, chocolates, ice cream, sugary drinks, colas, sweetened tea/coffee.
- If something is unclear (e.g. ghee/oil amount), assume typical home cooking and say so briefly in "note".
- Never invent items that are not in the photo/audio/text.
CATALOGUE (id|name|serving):
${catalogue(foods)}`;
}

async function call(key: string, model: string, body: unknown): Promise<Response> {
  return fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify(body),
  });
}

export async function analyseMeal(input: MealInput, foods: Food[], key: string, preferredModel?: string | null): Promise<MealResult> {
  const parts: unknown[] = [{ text: prompt(foods, !!input.image, !!input.audio) }];
  if (input.image) parts.push({ inline_data: { mime_type: input.image.mime, data: input.image.base64 } });
  if (input.audio) parts.push({ inline_data: { mime_type: input.audio.mime, data: input.audio.base64 } });
  if (input.text) parts.push({ text: `He says: ${input.text}` });
  const body = {
    contents: [{ role: 'user', parts }],
    generationConfig: { responseMimeType: 'application/json', responseSchema: SCHEMA, temperature: 0.2 },
  };

  const models = [...new Set([preferredModel, ...DEFAULT_MODELS].filter(Boolean) as string[])];
  let lastErr = '';
  for (const model of models) {
    let res: Response;
    try {
      res = await call(key, model, body);
    } catch {
      throw new Error('No internet connection — photo and voice logging need to reach Google. Type the meal instead, it works offline.');
    }
    if (res.status === 404) {
      lastErr = `${model} not available`;
      continue; // try the next model name
    }
    if (res.status === 400 || res.status === 401 || res.status === 403) {
      const t = await res.text();
      if (/API key|API_KEY|permission|PERMISSION_DENIED/i.test(t)) throw new Error('Google rejected the AI key. Check it in More › AI food logging.');
      lastErr = t.slice(0, 200);
      continue;
    }
    if (res.status === 429) throw new Error('Google’s free limit for the AI key is used up for now. Try again in a minute, or type the meal.');
    if (!res.ok) {
      lastErr = `${res.status} ${(await res.text()).slice(0, 200)}`;
      continue;
    }
    const json = await res.json();
    const text: string | undefined = json?.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text ?? '').join('');
    if (!text) throw new Error('The AI returned nothing. Try a clearer photo or say it again.');
    const parsed = JSON.parse(text) as { items: AiItem[]; transcript?: string | null; note?: string | null };
    return { items: toDrafts(parsed.items ?? [], foods, model, !!input.image), transcript: parsed.transcript ?? null, note: parsed.note ?? null, model };
  }
  throw new Error(`The AI service could not be reached (${lastErr}).`);
}

export function toDrafts(items: AiItem[], foods: Food[], model: string, fromPhoto: boolean): DraftItem[] {
  const byId = new Map(foods.map((f) => [f.id, f]));
  return items
    .filter((i) => i && i.name && i.grams > 0)
    .map((i) => {
      const f = i.foodId ? byId.get(i.foodId) : undefined;
      if (f) return draftFromFood(f, i.grams, i.quantity || `${Math.round(i.grams)} g`);
      return {
        key: draftKey(),
        name: i.name,
        foodId: null,
        grams: Math.round(i.grams),
        amount: i.quantity || `${Math.round(i.grams)} g`,
        nutrients: { kcal: i.kcal, protein: i.protein, carbs: i.carbs, fat: i.fat, fibre: i.fibre ?? null },
        source: `AI estimate (${model}${fromPhoto ? ', from photo' : ''}) — not from a food table`,
        sweet: i.sweet || isSweet(i.name),
      };
    });
}

/** Quick key check used on the settings screen. */
export async function testKey(key: string): Promise<string> {
  const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=50', { headers: { 'x-goog-api-key': key } });
  if (!res.ok) throw new Error(res.status === 400 || res.status === 403 ? 'Google rejected this key.' : `Google answered ${res.status}.`);
  const j = (await res.json()) as { models?: { name: string }[] };
  const names = (j.models ?? []).map((m) => m.name.replace('models/', ''));
  return DEFAULT_MODELS.find((m) => names.includes(m)) ?? names.find((n) => /flash/.test(n) && !/lite|tts|image|live|audio/.test(n)) ?? DEFAULT_MODELS[0];
}

/** Shrink a camera photo to ~1024 px JPEG before sending (faster, cheaper). */
export async function photoToBase64(file: File, max = 1024): Promise<{ mime: string; base64: string; preview: string }> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = () => rej(new Error('Could not read that photo.'));
      i.src = url;
    });
    const s = Math.min(1, max / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * s);
    c.height = Math.round(img.height * s);
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
    const preview = c.toDataURL('image/jpeg', 0.82);
    return { mime: 'image/jpeg', base64: preview.split(',')[1], preview };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function blobToBase64(b: Blob): Promise<string> {
  const buf = new Uint8Array(await b.arrayBuffer());
  let s = '';
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(s);
}
