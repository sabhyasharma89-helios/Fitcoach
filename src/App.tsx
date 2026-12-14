import { lazy, Suspense, useEffect, useState } from 'react';
import { NavLink, Route, Routes } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from './db/db';
import { boot } from './db/repo';
import { todayKey } from './lib/date';
import { Button } from './components/ui';
import { UpdatePrompt } from './components/UpdatePrompt';
import Today from './pages/Today';
const Workout = lazy(() => import('./pages/Workout'));
const Plan = lazy(() => import('./pages/Plan'));
const Log = lazy(() => import('./pages/Log'));
const Progress = lazy(() => import('./pages/Progress'));
const More = lazy(() => import('./pages/More'));
const ExercisePage = lazy(() => import('./pages/ExercisePage'));
const Library = lazy(() => import('./pages/Library'));
import { autoSyncHealth, isNative } from './health/health';
import { PullToRefresh } from './components/PullToRefresh';
import { Icon, ICONS } from './components/ui';
import { rescheduleReminders } from './notify/reminders';

const NAV = [
  { to: '/', label: 'Today', icon: ICONS.home },
  { to: '/plan', label: 'Plan', icon: ICONS.plan },
  { to: '/log', label: 'Log', icon: ICONS.plus, center: true },
  { to: '/progress', label: 'Progress', icon: ICONS.chart },
  { to: '/more', label: 'More', icon: ICONS.more },
];

export default function App() {
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const settings = useLiveQuery(() => db.settings.get('me'), []);

  useEffect(() => {
    boot(todayKey())
      .then(() => setReady(true))
      .then(() => autoSyncHealth())
      .catch((e) => setError(String(e?.message ?? e)));
  }, []);

  // Re-plan reminders whenever today's logging changes (a logged meal cancels its reminder).
  const today = todayKey();
  const sig = useLiveQuery(async () => {
    const [f, w, ss] = await Promise.all([db.foodLogs.where('date').equals(today).toArray(), db.weights.get(today), db.sessions.where('date').equals(today).count()]);
    return `${[...new Set(f.map((x) => x.meal))].sort().join(',')}|${w ? 1 : 0}|${ss}|${JSON.stringify(settings?.reminders ?? null)}`;
  }, [today, settings?.reminders]);
  useEffect(() => {
    if (ready && sig) rescheduleReminders();
  }, [ready, sig]);

  useEffect(() => {
    // re-sync when the app comes back to the foreground
    const onVis = () => document.visibilityState === 'visible' && autoSyncHealth();
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  if (error) return <div className="p-6 text-bad">Could not open the local database: {error}</div>;
  if (!ready || !settings) return <div className="p-6 text-muted">Loading…</div>;

  return (
    <div className="mx-auto flex min-h-full max-w-lg flex-col">
      <main className="flex-1 px-4 pb-28 pt-[calc(1rem+env(safe-area-inset-top))]">
        <PullToRefresh enabled={isNative() && settings.healthConnectEnabled} onRefresh={autoSyncHealth}>
        <Suspense fallback={<div className="p-6 text-muted">Loading…</div>}>
        <Routes>
          <Route path="/" element={<Today />} />
          <Route path="/workout" element={<Workout />} />
          <Route path="/plan" element={<Plan />} />
          <Route path="/log" element={<Log />} />
          <Route path="/progress" element={<Progress />} />
          <Route path="/more" element={<More />} />
          <Route path="/library" element={<Library />} />
          <Route path="/exercise/:key" element={<ExercisePage />} />
          <Route path="*" element={<Today />} />
        </Routes>
        </Suspense>
        </PullToRefresh>
      </main>
      <nav
        aria-label="Main"
        className="fixed inset-x-0 bottom-0 z-40 bg-bg/90 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl"
      >
        <div className="mx-auto grid max-w-lg grid-cols-5 items-end">
          {NAV.map((n) =>
            n.center ? (
              <NavLink key={n.to} to="/log?add=1" aria-label="Log food" className="flex min-h-16 flex-col items-center justify-center">
                <span className="grad -mt-6 flex h-14 w-14 items-center justify-center rounded-full text-white shadow-[0_10px_30px_-8px_var(--color-accent)] ring-4 ring-bg">
                  <Icon d={n.icon} size={28} />
                </span>
                <span className="mt-0.5 text-[11px] font-semibold text-muted">Log</span>
              </NavLink>
            ) : (
              <NavLink
                key={n.to}
                to={n.to}
                end={n.to === '/'}
                className={({ isActive }) =>
                  `flex min-h-16 flex-col items-center justify-center gap-1 text-[11px] font-semibold ${isActive ? 'text-ink' : 'text-muted'}`
                }
              >
                {({ isActive }) => (
                  <>
                    <Icon d={n.icon} />
                    {n.label}
                    <span className={`h-1 w-1 rounded-full ${isActive ? 'grad' : 'bg-transparent'}`} />
                  </>
                )}
              </NavLink>
            ),
          )}
        </div>
      </nav>
      {!settings.disclaimerAcceptedAt && <Disclaimer />}
      <UpdatePrompt />
    </div>
  );
}

function Disclaimer() {
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 p-4">
      <div role="dialog" aria-modal="true" aria-label="Before you start" className="max-w-md space-y-3 rounded-3xl bg-surface p-5">
        <h2 className="text-xl font-semibold">Before you start</h2>
        <p className="text-sm">
          FitOS gives general fitness and nutrition guidance. It is not medical advice. Please get a check-up from your doctor before
          starting a new exercise or diet programme — especially at a higher body weight, or if you have a heart condition, high blood
          pressure, diabetes, joint problems, or take regular medication.
        </p>
        <p className="text-sm">Stop exercising and seek help if you feel chest pain, dizziness, unusual breathlessness, or sharp joint pain.</p>
        <Button variant="primary" big className="w-full" onClick={() => db.settings.update('me', { disclaimerAcceptedAt: Date.now() })}>
          I understand
        </Button>
      </div>
    </div>
  );
}
