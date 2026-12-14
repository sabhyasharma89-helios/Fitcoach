import { useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useSearchParams } from 'react-router-dom';
import { db, type CustomFood, type FoodLog, type Meal } from '../db/db';
import { addDaysKey, formatDay, todayKey } from '../lib/date';
import { fmtCm, fmtInt, fmtKg, round1 } from '../lib/format';
import { ageFrom, calorieTarget, FIBRE_TARGET_G, proteinTarget } from '../engine/nutrition';
import { stepTarget } from '../engine/steps';
import { bmi, bmiBand } from '../engine/coach';
import { BUNDLED_FOODS, customToFood, searchFoods, type Food } from '../food/foods';
import { scale, sumNutrients } from '../food/foodMath';
import { lookupBarcode } from '../food/off';
import { isSweet, parseMealText, type DraftItem } from '../food/parse';
import { analyseMeal, blobToBase64, photoToBase64 } from '../ai/gemini';
import { startDictation, startRecording, voiceMode, type VoiceMode } from '../lib/voice';
import { istHourNow, mealLabel, MEAL_SLOTS, nextExtraId, slotForHour, sortMeals } from '../lib/meals';
import { parseSamsungSteps } from '../lib/samsungCsv';
import { BarcodeScanner } from '../components/BarcodeScanner';
import { Bar, Button, Card, Eyebrow, Field, H1, H2, Icon, ICONS, Notice, Pills, Segmented, Sheet, inputCls } from '../components/ui';
import { isNative, syncHealth } from '../health/health';

type Tab = 'food' | 'body' | 'steps';

export default function Log() {
  const [params, setParams] = useSearchParams();
  const tab = (params.get('tab') as Tab) || 'food';
  return (
    <div className="space-y-4">
      <H1>Log</H1>
      <Pills
        options={[
          { value: 'food', label: 'Food & water' },
          { value: 'body', label: 'Weight & body' },
          { value: 'steps', label: 'Steps' },
        ]}
        value={tab}
        onChange={(t) => setParams({ tab: t }, { replace: true })}
      />
      {tab === 'food' && <FoodTab />}
      {tab === 'body' && <BodyTab />}
      {tab === 'steps' && <StepsTab />}
    </div>
  );
}

function DateNav({ date, setDate }: { date: string; setDate: (d: string) => void }) {
  const today = todayKey();
  return (
    <div className="flex items-center justify-between rounded-full bg-surface px-1">
      <Button variant="ghost" aria-label="Previous day" onClick={() => setDate(addDaysKey(date, -1))}>
        ‹
      </Button>
      <span className="font-bold">{date === today ? 'Today' : formatDay(date, 'EEE d MMM')}</span>
      <Button variant="ghost" aria-label="Next day" disabled={date >= today} onClick={() => setDate(addDaysKey(date, 1))}>
        ›
      </Button>
    </div>
  );
}

function FoodTab() {
  const [params, setParams] = useSearchParams();
  const [date, setDate] = useState(todayKey());
  const [smartFor, setSmartFor] = useState<Meal | null>(null);
  const [adding, setAdding] = useState<Meal | null>(null);
  const [savingMeal, setSavingMeal] = useState<Meal | null>(null);
  const [usingSaved, setUsingSaved] = useState<Meal | null>(null);
  const [extraSlots, setExtraSlots] = useState<Meal[]>([]);
  const [showEmpty, setShowEmpty] = useState(false);

  // "+" in the nav bar and reminder taps open the quick logger straight away
  useEffect(() => {
    if (params.get('add')) {
      setSmartFor(params.get('meal') || slotForHour(istHourNow()));
      const p = new URLSearchParams(params);
      p.delete('add');
      p.delete('meal');
      setParams(p, { replace: true });
    }
  }, [params, setParams]);

  const d = useLiveQuery(async () => {
    const [logs, settings, water, savedMeals] = await Promise.all([
      db.foodLogs.where('date').equals(date).toArray(),
      db.settings.get('me'),
      db.water.get(date),
      db.savedMeals.toArray(),
    ]);
    return { logs, settings: settings!, water: water?.ml ?? 0, savedMeals };
  }, [date]);
  if (!d) return null;
  const s = d.settings;
  const kcalT = calorieTarget({ sex: s.sex, weightKg: s.calorieBasisKg ?? s.startWeightKg, heightCm: s.heightCm, age: ageFrom(s.birthYear, date), activity: s.activity });
  const protT = proteinTarget(s.goalWeightKg);
  const tot = sumNutrients(d.logs);
  const used = d.logs.map((l) => l.meal);
  const slots = sortMeals([...MEAL_SLOTS.map((m) => m.id), ...used, ...extraSlots]);
  const visible = slots.filter((m) => showEmpty || used.includes(m) || extraSlots.includes(m) || ['breakfast', 'lunch', 'snacks', 'dinner'].includes(m));

  const copyYesterday = async () => {
    const y = await db.foodLogs.where('date').equals(addDaysKey(date, -1)).toArray();
    if (!y.length) return alert('Nothing was logged yesterday.');
    await db.foodLogs.bulkAdd(y.map(({ id: _id, ...r }) => ({ ...r, date, at: Date.now() })));
  };

  return (
    <div className="space-y-4">
      <DateNav date={date} setDate={setDate} />

      <Card className="hero-glow">
        <div className="flex items-end justify-between">
          <div>
            <Eyebrow>Calories left</Eyebrow>
            <div className="num text-4xl font-extrabold">{fmtInt(kcalT - tot.kcal)}</div>
            <div className="text-sm text-muted">
              {fmtInt(tot.kcal)} eaten of {fmtInt(kcalT)}
            </div>
          </div>
          <Button variant="primary" onClick={() => setSmartFor(slotForHour(istHourNow()))}>
            <span className="flex items-center gap-2">
              <Icon d={ICONS.sparkle} size={18} /> Quick log
            </span>
          </Button>
        </div>
        <div className="mt-3">
          <Bar value={tot.kcal} max={kcalT} color={tot.kcal > kcalT ? 'bg-bad' : undefined} />
        </div>
        <div className="mt-4 grid grid-cols-3 gap-3">
          <Macro label="Protein" v={tot.protein} t={protT} />
          <Macro label="Fibre" v={tot.fibre ?? 0} t={FIBRE_TARGET_G} />
          <div>
            <Eyebrow>Carbs · fat</Eyebrow>
            <div className="num text-lg font-bold">
              {fmtInt(tot.carbs)} · {fmtInt(tot.fat)} g
            </div>
          </div>
        </div>
      </Card>

      <Card>
        <H2 right={<span className="num text-sm font-semibold text-muted">{fmtInt(d.water)} / {fmtInt(s.waterTargetMl)} ml</span>}>
          <span className="flex items-center gap-2">
            <Icon d={ICONS.drop} size={18} className="text-partial" /> Water
          </span>
        </H2>
        <div className="mb-3">
          <Bar value={d.water} max={s.waterTargetMl} color="bg-partial" />
        </div>
        <div className="grid grid-cols-4 gap-2">
          {[250, 500].map((ml) => (
            <Button key={ml} onClick={() => db.water.put({ date, ml: d.water + ml })}>
              +{ml}
            </Button>
          ))}
          <Button onClick={() => db.water.put({ date, ml: Math.max(0, d.water - 250) })}>−250</Button>
          <Button onClick={() => db.water.put({ date, ml: 0 })}>Reset</Button>
        </div>
      </Card>

      {visible.map((m) => {
        const items = d.logs.filter((l) => l.meal === m);
        const mt = sumNutrients(items);
        return (
          <Card key={m}>
            <H2 right={items.length ? <span className="num text-sm font-semibold text-muted">{fmtInt(mt.kcal)} kcal · {fmtInt(mt.protein)} g protein</span> : null}>{mealLabel(m)}</H2>
            {items.length > 0 && (
              <ul className="mb-3 divide-y divide-line">
                {items.map((it) => (
                  <li key={it.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                    <div className="min-w-0">
                      <div className="truncate font-semibold">
                        {it.name} {(it.sweet ?? isSweet(it.name)) && <span className="ml-1 rounded-full bg-warn/20 px-2 py-0.5 text-[10px] font-bold text-warn">SWEET</span>}
                      </div>
                      <div className="text-xs text-muted">{it.amount}</div>
                    </div>
                    <div className="flex items-center gap-1">
                      <span className="num font-semibold">{fmtInt(it.kcal)}</span>
                      <button aria-label={`Delete ${it.name}`} className="min-h-11 min-w-11 text-muted" onClick={() => db.foodLogs.delete(it.id!)}>
                        ✕
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            <div className="flex flex-wrap gap-2">
              <Button variant={items.length ? 'secondary' : 'primary'} onClick={() => setSmartFor(m)}>
                <span className="flex items-center gap-1.5">
                  <Icon d={ICONS.camera} size={16} />
                  <Icon d={ICONS.mic} size={16} /> Add
                </span>
              </Button>
              <Button onClick={() => setAdding(m)}>Search</Button>
              {d.savedMeals.length > 0 && <Button onClick={() => setUsingSaved(m)}>My meals</Button>}
              {items.length > 0 && (
                <Button variant="ghost" onClick={() => setSavingMeal(m)}>
                  Save meal
                </Button>
              )}
            </div>
          </Card>
        );
      })}

      <div className="grid grid-cols-2 gap-2">
        <Button onClick={() => setExtraSlots([...extraSlots, nextExtraId(slots)])}>+ Another meal</Button>
        <Button onClick={() => setShowEmpty(!showEmpty)}>{showEmpty ? 'Hide empty slots' : 'Show all 6 slots'}</Button>
      </div>
      <Button className="w-full" onClick={copyYesterday}>
        Copy yesterday’s food to {date === todayKey() ? 'today' : formatDay(date, 'd MMM')}
      </Button>

      <Sheet open={!!smartFor} onClose={() => setSmartFor(null)} title={`Log ${smartFor ? mealLabel(smartFor).toLowerCase() : ''}`}>
        {smartFor && (
          <SmartAdd
            date={date}
            meal={smartFor}
            onMeal={setSmartFor}
            slots={slots}
            aiKey={s.aiKey ?? null}
            aiModel={s.aiModel ?? null}
            onSearch={() => {
              setAdding(smartFor);
              setSmartFor(null);
            }}
            onDone={() => setSmartFor(null)}
          />
        )}
      </Sheet>
      <Sheet open={!!adding} onClose={() => setAdding(null)} title={`Add to ${adding ? mealLabel(adding) : ''}`}>
        {adding && <AddFood date={date} meal={adding} onDone={() => setAdding(null)} />}
      </Sheet>
      <Sheet open={!!savingMeal} onClose={() => setSavingMeal(null)} title="Save as a usual meal">
        {savingMeal && <SaveMeal items={d.logs.filter((l) => l.meal === savingMeal)} onDone={() => setSavingMeal(null)} />}
      </Sheet>
      <Sheet open={!!usingSaved} onClose={() => setUsingSaved(null)} title="My usual meals">
        <ul className="space-y-2">
          {d.savedMeals.map((sm) => (
            <li key={sm.id} className="flex items-center gap-2">
              <Button
                className="flex-1 text-left"
                onClick={async () => {
                  await db.foodLogs.bulkAdd(sm.items.map((i) => ({ ...i, meal: usingSaved!, date, at: Date.now() })));
                  setUsingSaved(null);
                }}
              >
                {sm.name} · {fmtInt(sumNutrients(sm.items).kcal)} kcal
              </Button>
              <button aria-label={`Delete ${sm.name}`} className="min-h-11 min-w-11 text-muted" onClick={() => db.savedMeals.delete(sm.id!)}>
                ✕
              </button>
            </li>
          ))}
        </ul>
      </Sheet>
    </div>
  );
}

function Macro({ label, v, t }: { label: string; v: number; t: number }) {
  return (
    <div>
      <Eyebrow>{label}</Eyebrow>
      <div className="num text-lg font-bold">
        {fmtInt(v)}
        <span className="text-xs font-medium text-muted">/{fmtInt(t)} g</span>
      </div>
      <div className="mt-1">
        <Bar value={v} max={t} />
      </div>
    </div>
  );
}

/** Photo, voice or plain words → a list of items to confirm. */
function SmartAdd({
  date,
  meal,
  onMeal,
  slots,
  aiKey,
  aiModel,
  onSearch,
  onDone,
}: {
  date: string;
  meal: Meal;
  onMeal: (m: Meal) => void;
  slots: Meal[];
  aiKey: string | null;
  aiModel: string | null;
  onSearch: () => void;
  onDone: () => void;
}) {
  const custom = useLiveQuery(() => db.customFoods.toArray(), []);
  const foods = useMemo(() => [...(custom ?? []).map(customToFood), ...BUNDLED_FOODS], [custom]);
  const [text, setText] = useState('');
  const [photo, setPhoto] = useState<{ mime: string; base64: string; preview: string } | null>(null);
  const [items, setItems] = useState<DraftItem[] | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [mode, setMode] = useState<VoiceMode>('none');
  const [listening, setListening] = useState(false);
  const stopRef = useRef<null | (() => Promise<unknown>)>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    voiceMode().then(setMode);
  }, []);

  const analyse = async (input: { text?: string; image?: { mime: string; base64: string }; audio?: { mime: string; base64: string } }) => {
    setErr(null);
    setNote(null);
    if (!input.image && !input.audio && aiKey == null) {
      const r = parseMealText(input.text ?? '', foods);
      setItems(r.items);
      if (r.unmatched.length) setNote(`Couldn’t find: ${r.unmatched.join(', ')}. Add them with Search, or set up the AI key in More for anything (cake, pastry, restaurant food…).`);
      return;
    }
    if (!aiKey) {
      setErr('Photo and voice-note logging need the free Google AI key — set it once in More › AI food logging.');
      return;
    }
    setBusy(input.image ? 'Looking at your plate…' : input.audio ? 'Listening to your note…' : 'Working it out…');
    try {
      const r = await analyseMeal(input, foods, aiKey, aiModel);
      setItems(r.items);
      if (r.transcript && !text) setText(r.transcript);
      setNote(r.note);
      if (!r.items.length) setErr('No food found. Try again or type it.');
    } catch (e) {
      setErr((e as Error).message);
      // still try the offline parser on whatever was typed
      if (input.text) setItems(parseMealText(input.text, foods).items);
    } finally {
      setBusy(null);
    }
  };

  const toggleMic = async () => {
    setErr(null);
    if (listening) {
      await stopRef.current?.();
      return;
    }
    try {
      if (mode === 'native' || mode === 'web') {
        setListening(true);
        const base = text ? text + ', ' : '';
        const l = await startDictation(
          mode,
          (t) => setText(base + t),
          (e) => {
            setListening(false);
            if (e && e !== 'no-speech' && e !== 'aborted') setErr(`Voice: ${e}`);
          },
        );
        stopRef.current = l.stop;
      } else if (mode === 'record') {
        if (!aiKey) return setErr('Voice notes need the Google AI key on this device (More › AI food logging).');
        const rec = await startRecording();
        setListening(true);
        stopRef.current = async () => {
          const blob = await rec.stop();
          setListening(false);
          await analyse({ audio: { mime: blob.type.split(';')[0] || 'audio/webm', base64: await blobToBase64(blob) }, text: text || undefined });
        };
      } else setErr('This phone doesn’t offer voice input here — type it instead.');
    } catch (e) {
      setListening(false);
      setErr((e as Error).message);
    }
  };

  const total = items ? sumNutrients(items.map((i) => i.nutrients)) : null;

  const save = async () => {
    if (!items?.length) return;
    const now = Date.now();
    await db.foodLogs.bulkAdd(
      items.map<FoodLog>((i) => ({
        date,
        meal,
        foodId: i.foodId ?? `ai-${i.key}`,
        name: i.name,
        grams: i.grams,
        amount: i.amount,
        kcal: i.nutrients.kcal,
        protein: i.nutrients.protein,
        carbs: i.nutrients.carbs,
        fat: i.nutrients.fat,
        fibre: i.nutrients.fibre,
        source: i.source,
        sweet: i.sweet,
        at: now,
      })),
    );
    onDone();
  };

  return (
    <div className="space-y-4">
      <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4">
        {slots.map((m) => (
          <button key={m} onClick={() => onMeal(m)} className={`min-h-9 shrink-0 rounded-full px-3 text-sm font-semibold ${m === meal ? 'bg-ink text-bg' : 'bg-surface-2 text-muted'}`}>
            {mealLabel(m)}
          </button>
        ))}
      </div>

      {!items && (
        <>
          <div className="grid grid-cols-2 gap-3">
            <button onClick={() => fileRef.current?.click()} className="hero-glow flex min-h-32 flex-col items-center justify-center gap-2 rounded-3xl">
              <span className="grad flex h-14 w-14 items-center justify-center rounded-full text-white">
                <Icon d={ICONS.camera} size={26} />
              </span>
              <span className="font-bold">Snap your plate</span>
            </button>
            <button onClick={toggleMic} className="hero-glow flex min-h-32 flex-col items-center justify-center gap-2 rounded-3xl">
              <span className={`grad flex h-14 w-14 items-center justify-center rounded-full text-white ${listening ? 'mic-live' : ''}`}>
                <Icon d={ICONS.mic} size={26} />
              </span>
              <span className="font-bold">{listening ? 'Tap to stop' : 'Say it'}</span>
            </button>
          </div>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (!f) return;
              try {
                const p = await photoToBase64(f);
                setPhoto(p);
                await analyse({ image: p, text: text || undefined });
              } catch (er) {
                setErr((er as Error).message);
              }
            }}
          />
          {photo && <img src={photo.preview} alt="Your meal" className="max-h-48 w-full rounded-2xl object-cover" />}
          <div>
            <textarea
              className={`${inputCls} min-h-24 py-3`}
              placeholder="Or type: 2 roti, 1 katori dal, paneer sabzi, chaas"
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
            <p className="mt-1 text-xs text-muted">
              {aiKey
                ? 'AI is on: photos, voice notes and anything you type (restaurant food, cakes, Hinglish) are understood.'
                : 'Works offline for common Indian foods. Add the free Google AI key in More to log any food from a photo or voice note.'}
            </p>
          </div>
          <div className="grid grid-cols-[1fr_auto] gap-2">
            <Button variant="primary" big disabled={!text.trim() || !!busy || listening} onClick={() => analyse({ text, image: photo ?? undefined })}>
              {busy ?? 'Work it out'}
            </Button>
            <Button big onClick={onSearch}>
              Search
            </Button>
          </div>
          {busy && <p className="text-center text-sm text-muted">{busy}</p>}
        </>
      )}

      {err && <Notice tone="warn">{err}</Notice>}

      {items && (
        <>
          {photo && <img src={photo.preview} alt="Your meal" className="max-h-40 w-full rounded-2xl object-cover" />}
          <ul className="space-y-2">
            {items.map((it, i) => (
              <li key={it.key} className="rounded-2xl bg-surface-2 p-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-bold">
                      {it.name} {it.sweet && <span className="ml-1 rounded-full bg-warn/20 px-2 py-0.5 text-[10px] font-bold text-warn">SWEET</span>}
                    </div>
                    <div className="text-xs text-muted">
                      {it.amount} · {fmtInt(it.nutrients.kcal)} kcal · {fmtInt(it.nutrients.protein)} g protein
                    </div>
                    <div className="mt-0.5 text-[10px] text-muted">{it.foodId ? 'Values: Indian food tables (IFCT/INDB)' : 'Values: AI estimate'}</div>
                  </div>
                  <button aria-label={`Remove ${it.name}`} className="min-h-9 min-w-9 text-muted" onClick={() => setItems(items.filter((_, j) => j !== i))}>
                    ✕
                  </button>
                </div>
                <div className="mt-2 flex items-center gap-2">
                  {[0.5, 0.75, 1.25, 1.5, 2].map((f) => (
                    <button
                      key={f}
                      className="min-h-9 flex-1 rounded-full bg-surface text-xs font-semibold"
                      onClick={() =>
                        setItems(
                          items.map((x, j) =>
                            j === i
                              ? {
                                  ...x,
                                  grams: Math.round(x.grams * f),
                                  amount: `${x.amount.replace(/ \(now ~\d+ g\)$/, '')} (now ~${Math.round(x.grams * f)} g)`,
                                  nutrients: scale(x.nutrients, f * 100),
                                }
                              : x,
                          ),
                        )
                      }
                    >
                      ×{f}
                    </button>
                  ))}
                </div>
              </li>
            ))}
          </ul>
          {note && <Notice>{note}</Notice>}
          {total && (
            <div className="flex items-center justify-between rounded-2xl bg-surface-2 p-3">
              <span className="font-semibold">Total</span>
              <span className="num font-bold">
                {fmtInt(total.kcal)} kcal · {fmtInt(total.protein)} g protein
              </span>
            </div>
          )}
          <div className="grid grid-cols-[1fr_auto] gap-2">
            <Button variant="primary" big disabled={!items.length} onClick={save}>
              Add to {mealLabel(meal)}
            </Button>
            <Button
              big
              onClick={() => {
                setItems(null);
                setNote(null);
              }}
            >
              Redo
            </Button>
          </div>
          <Button variant="ghost" className="w-full" onClick={onSearch}>
            Something missing? Search and add it
          </Button>
        </>
      )}
    </div>
  );
}

function SaveMeal({ items, onDone }: { items: FoodLog[]; onDone: () => void }) {
  const [name, setName] = useState('My usual breakfast');
  return (
    <div className="space-y-3">
      <Field label="Name">
        <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <p className="text-sm text-muted">{items.map((i) => i.name).join(', ')}</p>
      <Button
        variant="primary"
        className="w-full"
        onClick={async () => {
          await db.savedMeals.add({ name: name.trim() || 'My meal', items: items.map(({ id: _i, date: _d, at: _a, ...r }) => r) });
          onDone();
        }}
      >
        Save
      </Button>
    </div>
  );
}

function AddFood({ date, meal, onDone }: { date: string; meal: Meal; onDone: () => void }) {
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<Food | null>(null);
  const [mode, setMode] = useState<'search' | 'scan' | 'custom'>('search');
  const [status, setStatus] = useState<string | null>(null);
  const custom = useLiveQuery(() => db.customFoods.toArray(), []);
  const all = useMemo(() => [...(custom ?? []).map(customToFood), ...BUNDLED_FOODS], [custom]);
  const results = useMemo(() => searchFoods(q, all), [q, all]);

  if (picked) return <Amount food={picked} date={date} meal={meal} onBack={() => setPicked(null)} onDone={onDone} />;

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-3 gap-2">
        <Button variant={mode === 'search' ? 'primary' : 'secondary'} onClick={() => setMode('search')}>
          Search
        </Button>
        <Button variant={mode === 'scan' ? 'primary' : 'secondary'} onClick={() => setMode('scan')}>
          Scan
        </Button>
        <Button variant={mode === 'custom' ? 'primary' : 'secondary'} onClick={() => setMode('custom')}>
          Custom
        </Button>
      </div>
      {mode === 'search' && (
        <>
          <input autoFocus className={inputCls} placeholder="Search e.g. dal, roti, paneer" value={q} onChange={(e) => setQ(e.target.value)} />
          <ul className="divide-y divide-line">
            {results.map((f) => (
              <li key={f.id}>
                <button className="flex w-full justify-between gap-2 py-3 text-left" onClick={() => setPicked(f)}>
                  <span>
                    <span className="block text-sm">{f.name}</span>
                    <span className="block text-xs text-muted">{f.category}</span>
                  </span>
                  <span className="num shrink-0 text-xs text-muted">{fmtInt(f.per100.kcal)} kcal/100 g</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {mode === 'scan' && (
        <>
          <BarcodeScanner
            onCode={async (code) => {
              setStatus(`Looking up ${code}…`);
              const existing = await db.customFoods.where('barcode').equals(code.replace(/\D/g, '')).first();
              if (existing) return setPicked(customToFood(existing));
              try {
                const f = await lookupBarcode(code);
                if (!f) {
                  setStatus('Not found on Open Food Facts (or the label has no full nutrition). Add it as a custom food.');
                  setMode('custom');
                  return;
                }
                await db.customFoods.put(f);
                setPicked(customToFood(f));
              } catch (e) {
                setStatus(`Lookup failed: ${(e as Error).message}. Are you offline?`);
              }
            }}
          />
          {status && <p className="text-sm text-muted">{status}</p>}
        </>
      )}
      {mode === 'custom' && (
        <>
          {status && <Notice tone="warn">{status}</Notice>}
          <CustomFoodForm onSaved={(f) => setPicked(customToFood(f))} />
        </>
      )}
    </div>
  );
}

function Amount({ food, date, meal, onBack, onDone }: { food: Food; date: string; meal: Meal; onBack: () => void; onDone: () => void }) {
  const [unit, setUnit] = useState<'serving' | 'grams'>(food.serving ? 'serving' : 'grams');
  const [qty, setQty] = useState<number>(food.serving ? 1 : 100);
  const grams = unit === 'serving' && food.serving ? qty * food.serving.grams : qty;
  const n = scale(food.per100, grams);
  return (
    <div className="space-y-3">
      <button className="text-accent" onClick={onBack}>
        ‹ Back
      </button>
      <h3 className="text-lg font-semibold">{food.name}</h3>
      {food.serving && (
        <Segmented
          name="Unit"
          options={[
            { value: 'serving', label: food.serving.label },
            { value: 'grams', label: 'grams' },
          ]}
          value={unit}
          onChange={(u) => {
            setUnit(u);
            setQty(u === 'serving' ? 1 : food.serving!.grams);
          }}
        />
      )}
      <Field label={unit === 'serving' ? 'Number of servings' : 'Grams'}>
        <input
          className={inputCls}
          type="number"
          inputMode="decimal"
          min={0}
          step={unit === 'serving' ? 0.5 : 5}
          value={qty}
          onChange={(e) => setQty(Number(e.target.value))}
        />
      </Field>
      <div className="grid grid-cols-5 gap-2 text-center text-sm">
        {(
          [
            ['kcal', n.kcal],
            ['protein', n.protein],
            ['carbs', n.carbs],
            ['fat', n.fat],
            ['fibre', n.fibre],
          ] as const
        ).map(([k, v]) => (
          <div key={k} className="rounded-lg bg-surface-2 p-2">
            <div className="num font-semibold">{v == null ? '—' : fmtInt(v)}</div>
            <div className="text-[10px] text-muted">{k === 'kcal' ? 'kcal' : `${k} g`}</div>
          </div>
        ))}
      </div>
      <p className="text-xs text-muted">Source: {food.source}</p>
      <Button
        variant="primary"
        big
        className="w-full"
        disabled={!(grams > 0)}
        onClick={async () => {
          await db.foodLogs.add({
            date,
            meal,
            foodId: food.id,
            name: food.name,
            grams: round1(grams),
            amount: unit === 'serving' && food.serving ? `${qty} × ${food.serving.label}` : `${round1(grams)} g`,
            kcal: n.kcal,
            protein: n.protein,
            carbs: n.carbs,
            fat: n.fat,
            fibre: n.fibre,
            source: food.source,
            sweet: isSweet(food.name, food.category),
            at: Date.now(),
          });
          onDone();
        }}
      >
        Add {fmtInt(n.kcal)} kcal
      </Button>
    </div>
  );
}

function CustomFoodForm({ onSaved }: { onSaved: (f: CustomFood) => void }) {
  const [f, setF] = useState({ name: '', kcal: '', protein: '', carbs: '', fat: '', fibre: '', servingG: '', servingLabel: '', source: 'Nutrition label' });
  const num = (v: string) => (v.trim() === '' ? null : Number(v));
  const valid = f.name.trim() && [f.kcal, f.protein, f.carbs, f.fat].every((v) => v.trim() !== '' && Number(v) >= 0);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <div className="space-y-3">
      <Field label="Name">
        <input className={inputCls} value={f.name} onChange={set('name')} />
      </Field>
      <p className="text-sm text-muted">Values per 100 g (from the label)</p>
      <div className="grid grid-cols-2 gap-2">
        {(['kcal', 'protein', 'carbs', 'fat', 'fibre'] as const).map((k) => (
          <Field key={k} label={k === 'kcal' ? 'kcal' : `${k} (g)`}>
            <input className={inputCls} type="number" inputMode="decimal" min={0} value={f[k]} onChange={set(k)} />
          </Field>
        ))}
        <Field label="Serving (g, optional)">
          <input className={inputCls} type="number" inputMode="decimal" min={0} value={f.servingG} onChange={set('servingG')} />
        </Field>
      </div>
      <Field label="Serving name (optional)">
        <input className={inputCls} placeholder="e.g. 1 scoop" value={f.servingLabel} onChange={set('servingLabel')} />
      </Field>
      <Field label="Where the values came from">
        <input className={inputCls} value={f.source} onChange={set('source')} />
      </Field>
      <Button
        variant="primary"
        className="w-full"
        disabled={!valid}
        onClick={async () => {
          const food: CustomFood = {
            id: `custom-${Date.now()}`,
            name: f.name.trim(),
            per100: { kcal: Number(f.kcal), protein: Number(f.protein), carbs: Number(f.carbs), fat: Number(f.fat), fibre: num(f.fibre) },
            servingG: Number(f.servingG) || 0,
            servingLabel: f.servingLabel.trim() || (Number(f.servingG) ? `${Number(f.servingG)} g` : ''),
            source: `My entry: ${f.source.trim() || 'not stated'}`,
            createdAt: Date.now(),
          };
          await db.customFoods.put(food);
          onSaved(food);
        }}
      >
        Save food
      </Button>
    </div>
  );
}

function BodyTab() {
  const today = todayKey();
  const d = useLiveQuery(async () => ({
    weights: await db.weights.orderBy('date').reverse().limit(14).toArray(),
    waists: await db.waists.orderBy('date').reverse().limit(8).toArray(),
    comp: await db.bodyComp.orderBy('date').reverse().limit(10).toArray(),
    settings: (await db.settings.get('me'))!,
  }));
  const [kg, setKg] = useState('');
  const [cm, setCm] = useState('');
  const [fat, setFat] = useState('');
  const [smm, setSmm] = useState('');
  const [date, setDate] = useState(today);
  if (!d) return null;
  const kgN = Number(kg);
  const cmN = Number(cm);
  const latest = d.weights[0];
  const b = latest ? bmi(latest.kg, d.settings.heightCm) : null;
  const lastComp = d.comp.find((c) => c.bodyFatPct != null);
  return (
    <div className="space-y-4">
      <DateNav date={date} setDate={setDate} />
      <Card className="hero-glow">
        <div className="grid grid-cols-3 gap-3">
          <div>
            <Eyebrow>Weight</Eyebrow>
            <div className="num text-2xl font-extrabold">{latest ? fmtKg(latest.kg) : '—'}</div>
            <div className="text-xs text-muted">{latest ? formatDay(latest.date, 'd MMM') : 'kg'}</div>
          </div>
          <div>
            <Eyebrow>BMI</Eyebrow>
            <div className="num text-2xl font-extrabold">{b ? b.toFixed(1) : '—'}</div>
            <div className="text-xs text-muted">{b ? bmiBand(b) : `height ${d.settings.heightCm} cm`}</div>
          </div>
          <div>
            <Eyebrow>Body fat</Eyebrow>
            <div className="num text-2xl font-extrabold">{lastComp ? `${lastComp.bodyFatPct!.toFixed(1)}%` : '—'}</div>
            <div className="text-xs text-muted">{lastComp ? `${formatDay(lastComp.date, 'd MMM')} · ${lastComp.source === 'healthconnect' ? 'watch' : 'typed'}` : 'from watch'}</div>
          </div>
        </div>
        <p className="mt-3 text-[11px] text-muted">BMI uses the Asian cut-offs (normal 18.5–22.9, overweight 23–24.9). Body fat is the better number to watch.</p>
      </Card>
      <Card>
        <H2>Weigh-in</H2>
        <p className="mb-2 text-xs text-muted">Same time each morning, after the toilet, before food.</p>
        <div className="flex gap-2">
          <input className={inputCls} type="number" inputMode="decimal" step={0.1} min={30} max={300} placeholder="kg" value={kg} onChange={(e) => setKg(e.target.value)} />
          <Button
            variant="primary"
            disabled={!(kgN >= 30 && kgN <= 300)}
            onClick={async () => {
              await db.weights.put({ date, kg: round1(kgN), source: 'manual', at: Date.now() });
              setKg('');
            }}
          >
            Save
          </Button>
        </div>
        <ul className="mt-3 divide-y divide-line text-sm">
          {d.weights.map((w) => (
            <li key={w.date} className="flex justify-between py-2">
              <span>{formatDay(w.date)}</span>
              <span className="num">
                {fmtKg(w.kg)} kg {w.source === 'healthconnect' && <span className="text-xs text-muted">· Health Connect</span>}
                <button aria-label={`Delete weight ${w.date}`} className="ml-2 min-h-8 text-muted" onClick={() => db.weights.delete(w.date)}>
                  ✕
                </button>
              </span>
            </li>
          ))}
        </ul>
      </Card>
      <Card>
        <H2>Galaxy Watch body composition</H2>
        <p className="mb-2 text-xs text-muted">
          {isNative()
            ? 'Synced automatically from Samsung Health (via Health Connect) after each watch body-composition scan. You can also type the numbers here.'
            : 'Type the numbers from the watch’s body-composition scan.'}{' '}
          Best done at the same time each morning.
        </p>
        <div className="grid grid-cols-[1fr_1fr_auto] gap-2">
          <input className={inputCls} type="number" inputMode="decimal" step={0.1} min={3} max={70} placeholder="Body fat %" value={fat} onChange={(e) => setFat(e.target.value)} />
          <input className={inputCls} type="number" inputMode="decimal" step={0.1} min={10} max={80} placeholder="Muscle kg" value={smm} onChange={(e) => setSmm(e.target.value)} />
          <Button
            variant="primary"
            disabled={!(Number(fat) >= 3 && Number(fat) <= 70) && !(Number(smm) >= 10)}
            onClick={async () => {
              const ex = await db.bodyComp.get(date);
              await db.bodyComp.put({
                ...ex,
                date,
                bodyFatPct: Number(fat) ? round1(Number(fat)) : (ex?.bodyFatPct ?? null),
                skeletalMuscleKg: Number(smm) ? round1(Number(smm)) : (ex?.skeletalMuscleKg ?? null),
                source: 'manual',
              });
              setFat('');
              setSmm('');
            }}
          >
            Save
          </Button>
        </div>
        <ul className="mt-3 divide-y divide-line text-sm">
          {d.comp.map((c) => (
            <li key={c.date} className="flex justify-between py-2">
              <span>{formatDay(c.date)}</span>
              <span className="num">
                {c.bodyFatPct != null ? `${c.bodyFatPct.toFixed(1)}% fat` : ''}
                {c.skeletalMuscleKg != null ? ` · ${c.skeletalMuscleKg.toFixed(1)} kg muscle` : ''}
                {c.bmrKcal != null ? ` · BMR ${fmtInt(c.bmrKcal)}` : ''}
                {c.restingHr != null ? ` · RHR ${fmtInt(c.restingHr)}` : ''}
                <span className="text-xs text-muted"> · {c.source === 'healthconnect' ? 'watch' : 'typed'}</span>
              </span>
            </li>
          ))}
        </ul>
      </Card>
      <Card>
        <H2>Waist (weekly)</H2>
        <p className="mb-2 text-xs text-muted">Measure at the belly button, relaxed, after breathing out. Indian men: above 90 cm is a higher-risk zone.</p>
        <div className="flex gap-2">
          <input className={inputCls} type="number" inputMode="decimal" step={0.1} min={40} max={250} placeholder="cm" value={cm} onChange={(e) => setCm(e.target.value)} />
          <Button
            variant="primary"
            disabled={!(cmN >= 40 && cmN <= 250)}
            onClick={async () => {
              await db.waists.put({ date, cm: round1(cmN) });
              setCm('');
            }}
          >
            Save
          </Button>
        </div>
        <ul className="mt-3 divide-y divide-line text-sm">
          {d.waists.map((w) => (
            <li key={w.date} className="flex justify-between py-2">
              <span>{formatDay(w.date)}</span>
              <span className="num">
                {fmtCm(w.cm)} cm
                <button aria-label={`Delete waist ${w.date}`} className="ml-2 min-h-8 text-muted" onClick={() => db.waists.delete(w.date)}>
                  ✕
                </button>
              </span>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}

function StepsTab() {
  const today = todayKey();
  const [date, setDate] = useState(today);
  const [count, setCount] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const steps = useLiveQuery(() => db.steps.where('date').between(addDaysKey(today, -30), today, true, true).reverse().toArray(), [today]);
  if (!steps) return null;
  const target = stepTarget(new Map(steps.map((s) => [s.date, s.count])), today);
  return (
    <div className="space-y-4">
      <Card>
        <H2>Daily target: {fmtInt(target.target)}</H2>
        <p className="text-xs text-muted">
          {target.basisAvg != null
            ? `Last week averaged ${fmtInt(target.basisAvg)} steps/day. Target = average + 1,000 (max 10,000), reset every Monday.`
            : 'Starting target 5,000 until there is a week of step data.'}
        </p>
      </Card>
      {isNative() && (
        <Button
          variant="primary"
          className="w-full"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              const r = await syncHealth();
              setMsg(r.errors.length ? r.errors.join(' ') : `Synced ${r.stepsDays} days from Health Connect.`);
            } catch (e) {
              setMsg(String((e as Error).message ?? e));
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? 'Syncing…' : 'Sync from Health Connect'}
        </Button>
      )}
      <Card>
        <H2>Enter steps</H2>
        <DateNav date={date} setDate={setDate} />
        <div className="mt-2 flex gap-2">
          <input className={inputCls} type="number" inputMode="numeric" min={0} placeholder="steps" value={count} onChange={(e) => setCount(e.target.value)} />
          <Button
            variant="primary"
            disabled={!(Number(count) >= 0 && count !== '')}
            onClick={async () => {
              await db.steps.put({ date, count: Math.round(Number(count)), source: 'manual' });
              setCount('');
            }}
          >
            Save
          </Button>
        </div>
      </Card>
      {!isNative() && (
        <Card>
          <H2>Import from Samsung Health</H2>
          <ol className="mb-2 list-decimal space-y-1 pl-5 text-xs text-muted">
            <li>Samsung Health › ☰ Settings › Download personal data › Download.</li>
            <li>Open the exported folder (Files app › Internal storage › Download › Samsung Health).</li>
            <li>Pick the file named com.samsung.shealth.step_daily_trend.….csv below.</li>
          </ol>
          <input
            type="file"
            accept=".csv,text/csv"
            className="block w-full text-sm file:mr-3 file:min-h-11 file:rounded-xl file:border-0 file:bg-surface-2 file:px-4 file:text-ink"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              try {
                const rows = parseSamsungSteps(await file.text());
                await db.transaction('rw', db.steps, async () => {
                  for (const r of rows) {
                    const ex = await db.steps.get(r.date);
                    if (ex?.source !== 'manual') await db.steps.put({ date: r.date, count: r.count, source: 'samsung-csv' });
                  }
                });
                setMsg(`Imported ${rows.length} days (${rows[0]?.date ?? ''} to ${rows[rows.length - 1]?.date ?? ''}). Days you typed in yourself were kept.`);
              } catch (err) {
                setMsg((err as Error).message);
              }
            }}
          />
        </Card>
      )}
      {msg && <Notice>{msg}</Notice>}
      <Card>
        <H2>Last 30 days</H2>
        <ul className="divide-y divide-line text-sm">
          {steps.map((s) => (
            <li key={s.date} className="flex justify-between py-2">
              <span>{formatDay(s.date)}</span>
              <span className="num">
                {fmtInt(s.count)} <span className="text-xs text-muted">{s.source === 'manual' ? '· typed' : s.source === 'healthconnect' ? '· Health Connect' : '· CSV'}</span>
              </span>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
