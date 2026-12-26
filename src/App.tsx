import { lazy, Suspense, useEffect, useState } from 'react';
import { Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from './db/db';
import { boot } from './db/repo';
import { startCaptures } from './capture/runtime';
import { autoSyncHealth, isNative } from './health/health';
import { rescheduleReminders } from './notify/reminders';
import { todayKey } from './lib/date';
import { closeLayer, openCamera, openWords, useLayer } from './lib/snap';
import { clearToast, useToast } from './lib/toast';
import { Camera } from './components/Camera';
import { PullToRefresh } from './components/PullToRefresh';
import { Button, Icon, ICONS } from './components/ui';
import { UpdatePrompt } from './components/UpdatePrompt';
import { WordsSheet } from './components/WordsSheet';
import Today from './pages/Today';

const Progress = lazy(() => import('./pages/Progress'));
const Move = lazy(() => import('./pages/Move'));
const Workout = lazy(() => import('./pages/Workout'));
const Plan = lazy(() => import('./pages/Plan'));
const Library = lazy(() => import('./pages/Library'));
const ExercisePage = lazy(() => import('./pages/ExercisePage'));
const Settings = lazy(() => import('./pages/Settings'));

export default function App() {
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const settings = useLiveQuery(() => db.settings.get('me'), []);
  const layer = useLayer();
  const nav = useNavigate();
  const loc = useLocation();

  useEffect(() => {
    boot(todayKey())
      .then(() => setReady(true))
      .then(() => {
        void startCaptures();
        return autoSyncHealth();
      })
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

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [loc.pathname]);

  // A reminder opens the camera straight away. Links from the old version land in the right place too.
  const accepted = !!settings?.disclaimerAcceptedAt;
  useEffect(() => {
    if (!ready || !accepted) return;
    if (new URLSearchParams(loc.search).get('snap') || (loc.pathname === '/log' && /add=1/.test(loc.search))) {
      nav('/', { replace: true });
      setTimeout(openCamera, 80);
    }
  }, [ready, accepted, loc, nav]);

  if (error) return <div className="p-6 pt-[calc(1.5rem+var(--top))] text-bad">FitOS could not open its data on this phone: {error}</div>;
  if (!ready || !settings) return null;

  const tabs = ['/', '/progress'].includes(loc.pathname);
  const sent = () => {
    closeLayer();
    if (loc.pathname !== '/') nav('/');
    window.scrollTo(0, 0);
  };

  return (
    <div className="mx-auto flex min-h-full max-w-lg flex-col">
      <main className={`flex-1 px-4 pt-[calc(1rem+var(--top))] ${tabs ? 'pb-[calc(8.5rem+var(--bottom))]' : 'pb-[calc(2rem+var(--bottom))]'}`}>
        <PullToRefresh enabled={isNative() && settings.healthConnectEnabled && !layer && loc.pathname !== '/workout'} onRefresh={autoSyncHealth}>
          <Suspense fallback={null}>
            <Routes>
              <Route path="/" element={<Today />} />
              <Route path="/progress" element={<Progress />} />
              <Route path="/move" element={<Move />} />
              <Route path="/workout" element={<Workout />} />
              <Route path="/plan" element={<Plan />} />
              <Route path="/library" element={<Library />} />
              <Route path="/exercise/:key" element={<ExercisePage />} />
              <Route path="/settings/:page?" element={<Settings />} />
              <Route path="/more" element={<Navigate to="/settings" replace />} />
              <Route path="/log" element={<Navigate to={/body|steps/.test(loc.search) ? '/progress' : '/'} replace />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </Suspense>
        </PullToRefresh>
      </main>

      {tabs && <BottomBar />}
      <ToastView raised={tabs} />
      {layer?.kind === 'camera' && <Camera onClose={closeLayer} onSent={sent} onWords={openWords} />}
      <WordsSheet open={layer?.kind === 'words'} onClose={closeLayer} onSent={sent} />
      {!settings.disclaimerAcceptedAt && <Disclaimer />}
      <UpdatePrompt />
    </div>
  );
}

/** Two places to look, and one button to press. */
function BottomBar() {
  return (
    <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface pb-[var(--bottom)]">
      <div className="mx-auto grid max-w-lg grid-cols-[1fr_7rem_1fr] items-center">
        <Tab to="/" label="Today" icon={ICONS.home} />
        <div className="relative h-18">
          <button
            aria-label="Take a photo"
            onClick={openCamera}
            className="press absolute -top-7 left-1/2 -ml-11 flex h-22 w-22 items-center justify-center rounded-full bg-accent text-white shadow-[0_10px_24px_-8px_var(--color-accent)] ring-[6px] ring-bg"
          >
            <Icon d={ICONS.camera} size={38} />
          </button>
        </div>
        <Tab to="/progress" label="Progress" icon={ICONS.chart} />
      </div>
    </nav>
  );
}

function Tab({ to, label, icon }: { to: string; label: string; icon: string }) {
  return (
    <NavLink to={to} end className={({ isActive }) => `flex min-h-18 flex-col items-center justify-center gap-1 text-[13px] font-bold ${isActive ? 'text-accent' : 'text-muted'}`}>
      <Icon d={icon} size={24} />
      {label}
    </NavLink>
  );
}

function ToastView({ raised }: { raised: boolean }) {
  const t = useToast();
  return (
    <div aria-live="polite" className={`pointer-events-none fixed inset-x-4 z-[70] mx-auto max-w-md ${raised ? 'bottom-[calc(7.25rem+var(--bottom))]' : 'bottom-[calc(1.25rem+var(--bottom))]'}`}>
      {t && (
        <div key={t.id} className="rise pointer-events-auto flex min-h-14 items-center justify-between gap-3 rounded-2xl bg-ink pl-5 pr-2 text-[15px] font-semibold text-white shadow-xl">
          <span className="py-3">{t.text}</span>
          {t.action && (
            <button
              className="press min-h-12 rounded-xl px-4 font-extrabold text-[#a9dcbf]"
              onClick={() => {
                const run = t.action!.run;
                clearToast();
                void run();
              }}
            >
              {t.action.label}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function Disclaimer() {
  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-ink/60 sm:items-center">
      <div role="dialog" aria-modal="true" aria-label="Before you start" className="max-w-lg space-y-3 rounded-t-[28px] bg-surface px-5 pb-[calc(1.25rem+var(--bottom))] pt-6 sm:rounded-[28px]">
        <h2 className="text-2xl font-extrabold tracking-tight">Before you start</h2>
        <p className="text-[15px] leading-relaxed">
          FitOS gives general fitness and nutrition guidance. It is not medical advice. Please get a check-up from your doctor before starting a new exercise or diet programme, especially at a higher
          body weight, or if you have a heart condition, high blood pressure, diabetes, joint problems, or take regular medication.
        </p>
        <p className="text-[15px] leading-relaxed">Stop exercising and seek help if you feel chest pain, dizziness, unusual breathlessness, or sharp joint pain.</p>
        <Button variant="primary" big className="w-full" onClick={() => db.settings.update('me', { disclaimerAcceptedAt: Date.now() })}>
          I understand
        </Button>
      </div>
    </div>
  );
}
