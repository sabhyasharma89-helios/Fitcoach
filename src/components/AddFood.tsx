import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, type CustomFood, type Meal } from '../db/db';
import { fmtInt, round1 } from '../lib/format';
import { BUNDLED_FOODS, customToFood, searchFoods, type Food } from '../food/foods';
import { scale } from '../food/foodMath';
import { lookupBarcode } from '../food/off';
import { isSweet } from '../food/parse';
import { mealLabel } from '../lib/meals';
import { toast } from '../lib/toast';
import { BarcodeScanner } from './BarcodeScanner';
import { Button, Field, Notice, Segmented, inputCls } from './ui';

/** The long way round, for packaged food and for when he wants an exact item. */
export function AddFood({ date, meal, captureId, start = 'search', onDone }: { date: string; meal: Meal; captureId?: number; start?: 'search' | 'scan'; onDone: () => void }) {
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<Food | null>(null);
  const [mode, setMode] = useState<'search' | 'scan' | 'custom'>(start);
  const [status, setStatus] = useState<string | null>(null);
  const custom = useLiveQuery(() => db.customFoods.toArray(), []);
  const all = useMemo(() => [...(custom ?? []).map(customToFood), ...BUNDLED_FOODS], [custom]);
  const results = useMemo(() => searchFoods(q, all), [q, all]);

  if (picked) return <Amount food={picked} date={date} meal={meal} captureId={captureId} onBack={() => setPicked(null)} onDone={onDone} />;

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-3 gap-2">
        <Button variant={mode === 'search' ? 'primary' : 'secondary'} onClick={() => setMode('search')}>
          Search
        </Button>
        <Button variant={mode === 'scan' ? 'primary' : 'secondary'} onClick={() => setMode('scan')}>
          Barcode
        </Button>
        <Button variant={mode === 'custom' ? 'primary' : 'secondary'} onClick={() => setMode('custom')}>
          New food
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
                    <span className="block font-semibold">{f.name}</span>
                    <span className="block text-sm text-muted">{f.category}</span>
                  </span>
                  <span className="num shrink-0 text-sm text-muted">{fmtInt(f.per100.kcal)} kcal/100 g</span>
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

function Amount({ food, date, meal, captureId, onBack, onDone }: { food: Food; date: string; meal: Meal; captureId?: number; onBack: () => void; onDone: () => void }) {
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
          <div key={k} className="rounded-xl bg-surface-2 p-2">
            <div className="num font-semibold">{v == null ? '—' : fmtInt(v)}</div>
            <div className="text-xs text-muted">{k === 'kcal' ? 'kcal' : `${k} g`}</div>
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
            ...(captureId ? { captureId } : {}),
          });
          toast(`${food.name} added to ${mealLabel(meal)}`);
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
