import { useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, DEFAULT_CUPS, DEFAULT_REMINDERS, type Cup, type Diet, type Settings as S } from '../db/db';
import { backupDue, exportBackup, importBackup } from '../db/backup';
import { ACTIVITY_LEVELS, ageFrom, calorieTarget, FIBRE_TARGET_G, proteinTarget, type ActivityId } from '../engine/nutrition';
import type { DayType, SlotMinutes } from '../engine/types';
import { dayKey, formatDay, todayKey, WEEKDAYS } from '../lib/date';
import { fmtInt } from '../lib/format';
import { FOOD_SOURCES } from '../food/foods';
import { cupHow, cupNutrients } from '../food/cups';
import { connectHealth, isNative, openHealthSettings } from '../health/health';
import { testKey } from '../ai/gemini';
import { wakeAll } from '../capture/queue';
import { kick } from '../capture/runtime';
import { enableNotifications, rescheduleReminders } from '../notify/reminders';
import { mealLabel } from '../lib/meals';
import { parseSamsungSteps } from '../lib/samsungCsv';
import { saveFile } from '../lib/saveFile';
import { Button, Card, Field, H2, Icon, ICONS, inputCls, Notice, PageHead, Segmented } from '../components/ui';

const upd = (patch: Partial<S>) => db.settings.update('me', patch);
const DIET: Record<Diet, string> = { veg: 'Vegetarian, no eggs', egg: 'Vegetarian with eggs', all: 'Everything' };
const TYPE: Record<DayType, string> = { strength: 'Strength', cardio: 'Cardio', rest: 'Rest' };

export default function Settings() {
  const { page } = useParams();
  const s = useLiveQuery(() => db.settings.get('me'), []);
  if (!s) return null;
  switch (page) {
    case 'reader':
      return <Reader s={s} />;
    case 'food':
      return <FoodPrefs s={s} />;
    case 'you':
      return <You s={s} />;
    case 'training':
      return <Training s={s} />;
    case 'health':
      return <Health s={s} />;
    case 'reminders':
      return <Reminders s={s} />;
    case 'backup':
      return <Backup s={s} />;
    case 'about':
      return <About />;
    default:
      return <Index s={s} />;
  }
}

function Index({ s }: { s: S }) {
  const today = todayKey();
  const target = calorieTarget({ sex: s.sex, weightKg: s.calorieBasisKg ?? s.startWeightKg, heightCm: s.heightCm, age: ageFrom(s.birthYear, today), activity: s.activity });
  const train = s.schedule.dayTypes.filter((t) => t !== 'rest').length;
  const r = s.reminders ?? DEFAULT_REMINDERS;
  return (
    <div className="space-y-4">
      <PageHead title="Settings" />
      <Rows>
        <Row to="reader" icon={ICONS.camera} title="Photo reading" sub={s.aiKey ? 'On' : 'Needs a free Google key'} warn={!s.aiKey} />
        <Row to="food" icon={ICONS.cup} title="Food, chai and coffee" sub={`${DIET[s.diet ?? 'veg']}. Sweets on ${dayName(s.sweetsDay ?? 6)}`} />
      </Rows>
      <Rows>
        <Row to="you" icon={ICONS.user} title="You and your goal" sub={`${s.goalWeightKg} kg goal, ${fmtInt(target)} kcal a day`} />
        <Row to="training" icon={ICONS.run} title="Weekly training" sub={`${train} days a week`} />
        <Row to="health" icon={ICONS.heart} title="Samsung Health" sub={!isNative() ? 'Only in the Android app' : s.healthConnectEnabled ? 'Connected' : 'Not connected'} warn={isNative() && !s.healthConnectEnabled} />
        <Row to="reminders" icon={ICONS.bell} title="Reminders" sub={r.enabled ? 'On' : 'Off'} />
      </Rows>
      <Rows>
        <Row
          to="backup"
          icon={ICONS.save}
          title="Backup"
          sub={s.lastBackupAt ? `Last saved ${formatDay(dayKey(s.lastBackupAt), 'd MMMM')}` : 'Not saved yet'}
          warn={backupDue(s.lastBackupAt)}
        />
        <Row to="about" icon={ICONS.info} title="About and privacy" sub={`Version ${__APP_VERSION__}`} />
      </Rows>
    </div>
  );
}

const Rows = ({ children }: { children: ReactNode }) => <ul className="card divide-y divide-line overflow-hidden">{children}</ul>;
function Row({ to, icon, title, sub, warn }: { to: string; icon: string; title: string; sub: string; warn?: boolean }) {
  return (
    <li>
      <Link to={`/settings/${to}`} className="flex min-h-18 items-center gap-4 px-4 py-3 active:bg-surface-2">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-accent-wash text-accent">
          <Icon d={icon} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-bold leading-snug">{title}</span>
          <span className={`block text-sm leading-snug ${warn ? 'font-semibold text-warn' : 'text-muted'}`}>{sub}</span>
        </span>
        <Icon d={ICONS.next} size={18} className="text-muted" />
      </Link>
    </li>
  );
}

function dayName(i: number) {
  return ['Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays', 'Sundays'][i];
}

/* ---------- photo reading ---------- */

function Reader({ s }: { s: S }) {
  const [key, setKey] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div className="space-y-4">
      <PageHead title="Photo reading" back="/settings" />
      <Card>
        <p className="text-[15px] leading-relaxed">
          {s.aiKey ? 'Photo reading is on. ' : ''}Your photos and notes go to Google’s Gemini, which works out what is on the plate. Nothing else in FitOS leaves this phone.
        </p>
        <p className="mt-3 text-[15px] leading-relaxed text-muted">
          With a free key, Google may use the photos to improve its products, and people at Google may see some of them. With billing turned on for the key, it doesn’t use them that way. Keep papers, screens and faces out of the picture.
        </p>
      </Card>
      <Card>
        <H2>{s.aiKey ? 'Change the key' : 'Turn it on, once'}</H2>
        <ol className="mb-4 list-decimal space-y-2 pl-5 text-[15px] leading-relaxed">
          <li>
            Open{' '}
            <a className="font-bold text-accent underline" href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer">
              aistudio.google.com/apikey
            </a>{' '}
            and sign in with Google.
          </li>
          <li>Create an API key and copy it.</li>
          <li>Paste it here.</li>
        </ol>
        <form
          className="space-y-2"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setMsg(null);
            try {
              await testKey(key);
              await upd({ aiKey: key });
              await wakeAll(db);
              void kick();
              setKey('');
              setMsg({ ok: true, text: 'The key works. Photo reading is on.' });
            } catch (err) {
              setMsg({ ok: false, text: (err as Error).message });
            } finally {
              setBusy(false);
            }
          }}
        >
          <input aria-label="Google key" type="password" className={inputCls} placeholder="Paste the key" value={key} onChange={(e) => setKey(e.target.value.trim())} autoComplete="off" spellCheck={false} />
          <Button type="submit" variant="primary" big className="w-full" disabled={busy || key.length < 20}>
            {busy ? 'Checking…' : 'Save'}
          </Button>
        </form>
        {msg && (
          <div className="mt-3">
            <Notice tone={msg.ok ? 'good' : 'bad'}>{msg.text}</Notice>
          </div>
        )}
        {s.aiKey && (
          <Button variant="ghost" className="mt-2 w-full" onClick={() => upd({ aiKey: null })}>
            Remove the key from this phone
          </Button>
        )}
      </Card>
      {!!s.corrections?.length && (
        <Card>
          <H2>What it learned from you</H2>
          <ul className="list-disc space-y-1 pl-5 text-[15px]">
            {s.corrections.map((c, i) => (
              <li key={i}>{c}</li>
            ))}
          </ul>
          <Button className="mt-3 w-full" onClick={() => upd({ corrections: [] })}>
            Forget these
          </Button>
        </Card>
      )}
    </div>
  );
}

/* ---------- food ---------- */

function FoodPrefs({ s }: { s: S }) {
  const cups = s.cups ?? DEFAULT_CUPS;
  return (
    <div className="space-y-4">
      <PageHead title="Food, chai and coffee" back="/settings" />
      <Card>
        <H2>What you eat</H2>
        <Segmented name="What you eat" cols={1} options={(Object.keys(DIET) as Diet[]).map((d) => ({ value: d, label: DIET[d] }))} value={s.diet ?? 'veg'} onChange={(diet) => upd({ diet })} />
        <p className="mt-3 text-sm text-muted">Photos are read with this in mind, so paneer is never taken for chicken.</p>
      </Card>
      {(['chai', 'coffee'] as const).map((k) => {
        const set = (c: Partial<Cup>) => upd({ cups: { ...cups, [k]: { ...cups[k], ...c } } });
        return (
          <Card key={k}>
            <H2 right={<span className="num text-sm font-semibold text-muted">{fmtInt(cupNutrients(cups[k]).kcal)} kcal</span>}>{k === 'chai' ? 'One chai' : 'One coffee'}</H2>
            <div className="space-y-3">
              <Segmented
                name={`${k} milk`}
                options={[
                  { value: 0, label: 'No milk' },
                  { value: 30, label: 'A little' },
                  { value: 75, label: 'Half milk' },
                  { value: 130, label: 'Mostly milk' },
                ]}
                cols={2}
                value={cups[k].milkMl}
                onChange={(milkMl) => set({ milkMl })}
              />
              <Segmented name={`${k} sugar`} options={[0, 1, 2, 3].map((n) => ({ value: n, label: n ? `${n} sugar` : 'No sugar' }))} value={cups[k].sugarTsp} onChange={(sugarTsp) => set({ sugarTsp })} />
            </div>
            <p className="mt-3 text-sm text-muted">One tap on the home page adds this: {cupHow(cups[k])}.</p>
          </Card>
        );
      })}
      <Card>
        <H2>Sweets day</H2>
        <Segmented name="Sweets day" options={WEEKDAYS.map((d, i) => ({ value: i, label: d }))} value={s.sweetsDay ?? 6} onChange={(v) => upd({ sweetsDay: v })} cols={4} />
        <div className="mt-3">
          <Segmented name="Servings allowed" options={[1, 2, 3, 4].map((n) => ({ value: n, label: `${n}` }))} value={s.sweetsCap ?? 2} onChange={(v) => upd({ sweetsCap: v })} />
        </div>
        <p className="mt-3 text-sm text-muted">
          Up to {s.sweetsCap ?? 2} serving{(s.sweetsCap ?? 2) > 1 ? 's' : ''} on {dayName(s.sweetsDay ?? 6)}. You get a gentle note on other days.
        </p>
      </Card>
    </div>
  );
}

/* ---------- profile, targets ---------- */

function NumField({ label, value, onSave, step = 1, min = 1, max = 100000 }: { label: string; value: number; onSave: (v: number) => void; step?: number; min?: number; max?: number }) {
  const [v, setV] = useState(String(value));
  return (
    <Field label={label}>
      <input
        className={`${inputCls} num`}
        type="number"
        inputMode="decimal"
        step={step}
        value={v}
        onChange={(e) => setV(e.target.value)}
        onBlur={() => {
          const n = Number(v);
          if (Number.isFinite(n) && n >= min && n <= max) {
            if (n !== value) onSave(n);
          } else setV(String(value));
        }}
      />
    </Field>
  );
}

function You({ s }: { s: S }) {
  const today = todayKey();
  const basis = s.calorieBasisKg ?? s.startWeightKg;
  const target = calorieTarget({ sex: s.sex, weightKg: basis, heightCm: s.heightCm, age: ageFrom(s.birthYear, today), activity: s.activity });
  return (
    <div className="space-y-4">
      <PageHead title="You and your goal" back="/settings" />
      <Card>
        <div className="grid grid-cols-2 gap-3">
          <NumField label="Goal weight, kg" value={s.goalWeightKg} step={0.1} min={35} max={250} onSave={(v) => upd({ goalWeightKg: v })} />
          <NumField label="Start weight, kg" value={s.startWeightKg} step={0.1} min={35} max={300} onSave={(v) => upd({ startWeightKg: v })} />
          <NumField label="Height, cm" value={s.heightCm} min={120} max={230} onSave={(v) => upd({ heightCm: v })} />
          <NumField label="Birth year" value={s.birthYear} min={1920} max={2015} onSave={(v) => upd({ birthYear: Math.round(v) })} />
          <Field label="Sex, for the formula">
            <select className={inputCls} value={s.sex} onChange={(e) => upd({ sex: e.target.value as S['sex'] })}>
              <option value="male">Male</option>
              <option value="female">Female</option>
            </select>
          </Field>
          <NumField label="Water a day, ml" value={s.waterTargetMl} step={250} min={500} max={8000} onSave={(v) => upd({ waterTargetMl: v })} />
        </div>
        <div className="mt-3">
          <Field label="Your usual day">
            <select className={inputCls} value={s.activity} onChange={(e) => upd({ activity: e.target.value as ActivityId })}>
              {ACTIVITY_LEVELS.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label}
                </option>
              ))}
            </select>
          </Field>
        </div>
      </Card>
      <Card>
        <H2>Your daily targets</H2>
        <dl className="grid grid-cols-3 gap-2 text-center">
          {[
            [fmtInt(target), 'kcal'],
            [`${proteinTarget(s.goalWeightKg)} g`, 'protein'],
            [`${FIBRE_TARGET_G} g`, 'fibre'],
          ].map(([v, l]) => (
            <div key={l} className="rounded-2xl bg-surface-2 py-3">
              <dd className="num text-xl font-extrabold">{v}</dd>
              <dt className="text-sm text-muted">{l}</dt>
            </div>
          ))}
        </dl>
        <p className="mt-3 text-sm text-muted">
          Worked out from {basis.toFixed(1)} kg, 500 kcal below what you burn. It changes by itself each time your weight moves 2 kg, and never goes under 1,500.
        </p>
      </Card>
    </div>
  );
}

/* ---------- training ---------- */

function Training({ s }: { s: S }) {
  const sch = s.schedule;
  const set = (patch: Partial<S['schedule']>) => upd({ schedule: { ...sch, ...patch } });
  return (
    <div className="space-y-4">
      <PageHead title="Weekly training" back="/settings" />
      <Card>
        <div className="space-y-2">
          {WEEKDAYS.map((w, i) => (
            <div key={w} className="grid grid-cols-[2.5rem_1.25fr_1fr] items-center gap-2">
              <span className="font-semibold">{w}</span>
              <select aria-label={`${w}, kind of day`} className={`${inputCls} pl-3 pr-1`} value={sch.dayTypes[i]} onChange={(e) => set({ dayTypes: sch.dayTypes.map((t, j) => (j === i ? (e.target.value as DayType) : t)) })}>
                {(Object.keys(TYPE) as DayType[]).map((t) => (
                  <option key={t} value={t}>
                    {TYPE[t]}
                  </option>
                ))}
              </select>
              {sch.dayTypes[i] !== 'rest' && (
                <select
                  aria-label={`${w}, place`}
                  className={`${inputCls} pl-3 pr-1`}
                  value={sch.defaultLocation[i]}
                  onChange={(e) => set({ defaultLocation: sch.defaultLocation.map((t, j) => (j === i ? (e.target.value as 'gym' | 'home') : t)) })}
                >
                  <option value="home">Home</option>
                  <option value="gym">Gym</option>
                </select>
              )}
            </div>
          ))}
        </div>
      </Card>
      <Card>
        <H2>Minutes you usually have</H2>
        <Segmented name="Minutes" options={([20, 30, 45, 60] as SlotMinutes[]).map((m) => ({ value: m, label: m === 60 ? '60+' : `${m}` }))} value={sch.defaultMinutes as SlotMinutes} onChange={(m) => set({ defaultMinutes: m })} />
        <div className="mt-3">
          <Field label="Programme started" hint="Every sixth week is a lighter one, counted from here.">
            <input className={inputCls} type="date" value={s.programStart} onChange={(e) => e.target.value && upd({ programStart: e.target.value })} />
          </Field>
        </div>
      </Card>
    </div>
  );
}

/* ---------- Samsung Health ---------- */

function Health({ s }: { s: S }) {
  const [msg, setMsg] = useState<string | null>(null);
  const [step, setStep] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<string>) => {
    setBusy(true);
    setMsg(null);
    try {
      setMsg(await fn());
    } catch (e) {
      setMsg(`${String((e as Error)?.message ?? e)} Try “Open permissions” below.`);
    } finally {
      setBusy(false);
      setStep(null);
    }
  };
  return (
    <div className="space-y-4">
      <PageHead title="Samsung Health" back="/settings" />
      <Card>
        <p className="text-[15px] leading-relaxed">Steps, weight, body fat, resting pulse and workouts from your watch and Samsung Health come in by themselves. FitOS only reads them, and never writes.</p>
        {isNative() ? (
          <>
            {s.lastHealthSyncAt && (
              <p className="mt-2 text-sm text-muted">
                Last update {new Date(s.lastHealthSyncAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}. Pull down on the home page to update.
              </p>
            )}
            <div className="mt-4 grid gap-2">
              <Button variant="primary" big disabled={busy} onClick={() => run(() => connectHealth(setStep))}>
                {busy ? (step ?? 'Working…') : s.healthConnectEnabled ? 'Update now' : 'Connect'}
              </Button>
              <Button onClick={() => run(async () => (await openHealthSettings(), 'In Health Connect, open App permissions, then FitOS, and allow everything.'))}>Open permissions</Button>
            </div>
            <p className="mt-3 text-sm text-muted">Nothing coming in? In Samsung Health, open Settings, then Health Connect, and let it share these.</p>
          </>
        ) : (
          <WebSteps onDone={setMsg} />
        )}
        {msg && (
          <div className="mt-3">
            <Notice>{msg}</Notice>
          </div>
        )}
      </Card>
    </div>
  );
}

function WebSteps({ onDone }: { onDone: (m: string) => void }) {
  return (
    <div className="mt-3 space-y-3">
      <Notice>A website can’t read Samsung Health. The Android app does it by itself. Here you can bring in a steps file.</Notice>
      <label className="press flex min-h-12 cursor-pointer items-center justify-center rounded-2xl bg-surface-2 px-4 font-semibold">
        Choose the steps file
        <input
          type="file"
          accept=".csv,text/csv"
          className="sr-only"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (!file) return;
            try {
              const rows = parseSamsungSteps(await file.text());
              await db.transaction('rw', db.steps, async () => {
                for (const r of rows) {
                  const ex = await db.steps.get(r.date);
                  if (ex?.source !== 'manual') await db.steps.put({ date: r.date, count: r.count, source: 'samsung-csv' });
                }
              });
              onDone(`${rows.length} days of steps brought in. Days you typed yourself were kept.`);
            } catch (err) {
              onDone((err as Error).message);
            }
          }}
        />
      </label>
      <p className="text-sm text-muted">In Samsung Health: Settings, then Download personal data. The file is called com.samsung.shealth.step_daily_trend.</p>
    </div>
  );
}

/* ---------- reminders ---------- */

function Reminders({ s }: { s: S }) {
  const r = s.reminders ?? DEFAULT_REMINDERS;
  const [blocked, setBlocked] = useState(false);
  const save = async (patch: Partial<typeof r>) => {
    await upd({ reminders: { ...r, ...patch } });
    await rescheduleReminders();
  };
  const time = (label: string, value: string | null, onChange: (v: string | null) => void) => (
    <li key={label} className="flex min-h-16 items-center justify-between gap-3">
      <span className="font-semibold">{label}</span>
      <span className="flex items-center">
        <input aria-label={`${label} time`} type="time" className="num min-h-12 rounded-2xl bg-surface-2 px-3 font-semibold" value={value ?? ''} onChange={(e) => onChange(e.target.value || null)} />
        <button aria-label={`Turn off ${label}`} className={`press flex h-12 w-12 items-center justify-center text-muted ${value ? '' : 'invisible'}`} onClick={() => onChange(null)}>
          <Icon d={ICONS.close} size={18} />
        </button>
      </span>
    </li>
  );
  return (
    <div className="space-y-4">
      <PageHead title="Reminders" back="/settings" />
      <Card>
        <Segmented
          name="Reminders"
          options={[
            { value: 'on', label: 'On' },
            { value: 'off', label: 'Off' },
          ]}
          value={r.enabled ? 'on' : 'off'}
          onChange={async (v) => {
            if (v === 'on') setBlocked(!(await enableNotifications()));
            await save({ enabled: v === 'on' });
          }}
        />
        <p className="mt-3 text-sm text-muted">
          A reminder opens the camera. It stays quiet once that meal is in.{!isNative() && ' On the website it can come late; the Android app is on time.'}
        </p>
        {blocked && (
          <div className="mt-3">
            <Notice tone="bad">Notifications are blocked. Allow them in the phone’s Settings, under Apps, FitOS, Notifications.</Notice>
          </div>
        )}
      </Card>
      {r.enabled && (
        <Card className="py-1">
          <ul className="divide-y divide-line">
            {time('Weigh-in', r.weighIn, (v) => save({ weighIn: v }))}
            {Object.entries(r.meals).map(([slot, t]) => time(mealLabel(slot), t || null, (v) => save({ meals: { ...r.meals, [slot]: v ?? '' } })))}
            {time('Workout', r.workout, (v) => save({ workout: v }))}
          </ul>
        </Card>
      )}
    </div>
  );
}

/* ---------- backup ---------- */

function Backup({ s }: { s: S }) {
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  return (
    <div className="space-y-4">
      <PageHead title="Backup" back="/settings" />
      <Card>
        <p className="text-[15px] leading-relaxed">Your data lives only on this phone. A backup is one small file. Keep it in Google Drive. It leaves out the photos and the Google key.</p>
        <Button
          variant="primary"
          big
          className="mt-4 w-full"
          onClick={async () => {
            try {
              if (!(await saveFile(`fitos-backup-${todayKey()}.json`, JSON.stringify(await exportBackup(db))))) return;
              await upd({ lastBackupAt: Date.now() });
              setMsg({ ok: true, text: 'Backup made.' });
            } catch (e) {
              setMsg({ ok: false, text: `The backup did not work. ${(e as Error).message}` });
            }
          }}
        >
          Save a backup
        </Button>
        <label className="press mt-2 flex min-h-12 cursor-pointer items-center justify-center rounded-2xl bg-surface-2 px-4 text-[15px] font-semibold">
          Bring back a backup
          <input
            type="file"
            accept="application/json,.json"
            className="sr-only"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (!f || !confirm('This replaces everything in FitOS with the backup. Go ahead?')) return;
              try {
                await importBackup(db, JSON.parse(await f.text()));
                setMsg({ ok: true, text: 'Your backup is back.' });
              } catch (err) {
                setMsg({ ok: false, text: `Nothing was changed. ${(err as Error).message}` });
              }
            }}
          />
        </label>
        {msg && (
          <div className="mt-3">
            <Notice tone={msg.ok ? 'good' : 'bad'}>{msg.text}</Notice>
          </div>
        )}
      </Card>
      <Button
        variant="danger"
        className="w-full"
        onClick={async () => {
          if (!confirm('Delete everything in FitOS on this phone? This can’t be undone.')) return;
          if (!s.lastBackupAt && !confirm('There is no backup yet. Delete anyway?')) return;
          await db.delete();
          location.reload();
        }}
      >
        Delete everything in FitOS
      </Button>
    </div>
  );
}

/* ---------- about ---------- */

function About() {
  const a = 'font-semibold text-accent underline';
  return (
    <div className="space-y-4">
      <PageHead title="About and privacy" back="/settings" />
      <Card>
        <div className="space-y-3 text-[15px] leading-relaxed">
          <p>FitOS is general guidance, not medical advice. Check with your doctor before starting.</p>
          <p>
            Calories from a photo are an estimate. Big portions, oil and ghee are the hardest to see, so fix anything that looks wrong.{' '}
            <a className={a} href={`${import.meta.env.BASE_URL}privacy.html`}>
              Privacy policy
            </a>
          </p>
          <p className="text-muted">
            Food values: {FOOD_SOURCES.join(', ')}. Packaged foods:{' '}
            <a className={a} href="https://world.openfoodfacts.org" target="_blank" rel="noreferrer">
              Open Food Facts
            </a>{' '}
            (ODbL).
          </p>
          <p className="text-muted">
            Exercise pictures:{' '}
            <a className={a} href="https://github.com/yuhonas/free-exercise-db" target="_blank" rel="noreferrer">
              free-exercise-db
            </a>{' '}
            by yuhonas (Unlicense).
          </p>
          <p className="text-muted">Calorie target: Mifflin-St Jeor equation. Waist of 90 cm for Indian men and the Asian BMI cut-offs: Misra et al., JAPI 2009.</p>
        </div>
      </Card>
    </div>
  );
}

